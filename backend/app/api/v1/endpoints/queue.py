"""Queue session lifecycle endpoints with RBAC, facility tenancy, counters, and idempotency."""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_operator, get_current_user
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_operator_queue_mutation,
    rate_limit_operator_read,
    rate_limit_poll_session,
    rate_limit_poll_session_ip,
    rate_limit_queue_checkin,
    rate_limit_queue_checkin_ip,
)
from app.db.session import get_db
from app.domain.enums import FacilityRole, QueueSessionStatus, UserRole
from app.domain.models import QueueSession, User
from app.schemas.queue import (
    CallNextRequest,
    CallSessionRequest,
    CancelQueueRequest,
    CheckInRequest,
    CompleteServiceRequest,
    MyActiveQueueSessionsResponse,
    MyQueueSessionItem,
    NoShowRequest,
    OperatorDeskResponse,
    QueueSessionResponse,
    RecallSessionRequest,
    StartServiceRequest,
    UserQueueStatusResponse,
)
from app.schemas.service import ServiceResponse
from app.services.access_scope_service import AccessContext, AccessScopeService
from app.services.catalog_service import CatalogService
from app.services.estimation_service import EstimationService
from app.services.provenance import is_fully_simulated_fixture
from app.services.queue_service import QueueService

router = APIRouter(prefix="/queue", tags=["Queue"])


def _response_from_result(
    session_obj: QueueSession, replay_holder: dict[str, Any]
) -> QueueSessionResponse:
    if "snapshot" in replay_holder:
        return QueueSessionResponse.model_validate(replay_holder["snapshot"])
    return QueueSessionResponse.model_validate(session_obj)


async def _build_desk_response(
    *,
    db: AsyncSession,
    service_id: uuid.UUID,
    access_ctx: AccessContext | None = None,
) -> OperatorDeskResponse:
    catalog = CatalogService(db)
    svc = await catalog.get_service(service_id)
    location = await catalog.get_location(svc.location_id)
    is_sim_fixture = is_fully_simulated_fixture(location, svc)

    queue_svc = QueueService(db)
    waiting = await queue_svc.get_waiting_sessions(service_id)
    active_rows = await queue_svc.get_active_sessions(service_id)

    waiting_responses: list[QueueSessionResponse] = []
    for idx, s in enumerate(waiting):
        resp = QueueSessionResponse.model_validate(s)
        resp.position = idx + 1
        waiting_responses.append(resp)

    active_responses: list[QueueSessionResponse] = []
    called_count = 0
    in_service_count = 0
    for s, counter_name in active_rows:
        resp = QueueSessionResponse.model_validate(s)
        resp.counter_name = counter_name
        active_responses.append(resp)
        if s.status == QueueSessionStatus.CALLED:
            called_count += 1
        elif s.status == QueueSessionStatus.IN_SERVICE:
            in_service_count += 1

    # Identify caller's own counter session when scoped operator has an active counter.
    my_counter_id = (
        access_ctx.active_counter_assignment.counter_id
        if access_ctx and access_ctx.active_counter_assignment
        else None
    )
    my_active_session = (
        next((r for r in active_responses if r.active_counter_id == my_counter_id), None)
        if my_counter_id
        else None
    )

    # Backward-compatible active_session: never mislead when multiple counters are active.
    if my_active_session is not None:
        legacy_active: QueueSessionResponse | None = my_active_session
    elif len(active_responses) == 1:
        legacy_active = active_responses[0]
    else:
        legacy_active = None

    return OperatorDeskResponse(
        service=ServiceResponse.model_validate(svc),
        active_session=legacy_active,
        my_active_session=my_active_session,
        active_sessions=active_responses,
        waiting_sessions=waiting_responses,
        waiting_count=len(waiting_responses),
        called_count=called_count,
        in_service_count=in_service_count,
        data_fetched_at=datetime.now(UTC),
        location_id=location.id,
        partnership_status=location.partnership_status,
        is_simulated_fixture=is_sim_fixture,
    )


def _sanitize_participant_label(raw: str | None, fallback: str) -> str:
    """Strips control characters and bounds displayable participant labels (L-05)."""
    if not raw:
        return fallback
    cleaned = "".join(ch for ch in raw if ord(ch) >= 0x20 and ord(ch) != 0x7F).strip()
    return cleaned[:100] if cleaned else fallback


@router.post(
    "/check-in",
    response_model=QueueSessionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_queue_checkin_ip)],
)
async def check_in(
    data: CheckInRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> QueueSessionResponse:
    """Check a participant into a service queue bound to the authenticated user identity."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_queue_checkin)
    if current_user.role == UserRole.CITIZEN:
        bound_user_uuid: uuid.UUID | None = current_user.id
        if data.user_id and data.user_id.strip():
            provided = data.user_id.strip()
            if "@" in provided and provided.lower() != current_user.email.lower():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Forbidden: Citizens cannot specify another user's identity",
                )
        # Always derive citizen display identity from authenticated server-side profile (L-05).
        bound_user_id = _sanitize_participant_label(current_user.full_name, "Citizen Participant")
    elif current_user.role == UserRole.OPERATOR:
        access = AccessScopeService(db)
        await access.require_service_access(current_user, data.service_id)
        bound_user_id = _sanitize_participant_label(data.user_id, "Walk-in Participant")
        bound_user_uuid = None
    else:  # Admin
        if data.user_id and data.user_id.strip():
            bound_user_id = _sanitize_participant_label(data.user_id, "Walk-in Participant")
            bound_user_uuid = None
        else:
            bound_user_id = _sanitize_participant_label(
                current_user.full_name, "Walk-in Participant"
            )
            bound_user_uuid = current_user.id

    replay_holder: dict[str, Any] = {}
    service = QueueService(db)
    queue_session = await service.check_in(
        service_id=data.service_id,
        user_id=bound_user_id,
        user_uuid=bound_user_uuid,
        idempotency_key=data.idempotency_key,
        actor_user_id=current_user.id,
        replay_holder=replay_holder,
    )
    return _response_from_result(queue_session, replay_holder)


@router.get("/services/{service_id}/waiting", response_model=list[QueueSessionResponse])
async def list_waiting_sessions(
    service_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> list[QueueSessionResponse]:
    """List all waiting queue sessions for a service in FIFO order (Authorized staff/Admin)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    catalog = CatalogService(db)
    await catalog.get_service(service_id)

    access = AccessScopeService(db)
    await access.require_service_access(current_user, service_id)

    service = QueueService(db)
    waiting = await service.get_waiting_sessions(service_id)
    responses = []
    for idx, s in enumerate(waiting):
        resp = QueueSessionResponse.model_validate(s)
        resp.position = idx + 1
        responses.append(resp)
    return responses


@router.get("/services/{service_id}/desk", response_model=OperatorDeskResponse)
async def get_operator_desk(
    service_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> OperatorDeskResponse:
    """Retrieve multi-counter operational desk status including waiting and active sessions."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    catalog = CatalogService(db)
    await catalog.get_service(service_id)

    access = AccessScopeService(db)
    ctx = await access.require_service_access(current_user, service_id)
    return await _build_desk_response(db=db, service_id=service_id, access_ctx=ctx)


@router.get("/operator/desk", response_model=OperatorDeskResponse)
async def get_my_operator_desk(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    service_id: Annotated[uuid.UUID | None, Query(description="Service identifier")] = None,
) -> OperatorDeskResponse:
    """Retrieve operator desk state for current operator's authorized service."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    access = AccessScopeService(db)
    ctx: AccessContext | None = None
    if current_user.role == UserRole.OPERATOR:
        if service_id is not None:
            ctx = await access.require_service_access(current_user, service_id)
            target_service_id = service_id
        else:
            target_service_id = await access.resolve_operator_default_service_id(current_user)
            ctx = await access.require_service_access(current_user, target_service_id)
    else:  # Admin
        target_service_id = service_id or current_user.assigned_service_id
        if not target_service_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="service_id must be specified when operator has no assigned service",
            )
    return await _build_desk_response(db=db, service_id=target_service_id, access_ctx=ctx)


@router.post(
    "/services/{service_id}/call-next",
    response_model=QueueSessionResponse | None,
)
async def call_next_participant(
    service_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: CallNextRequest | None = None,
) -> QueueSessionResponse | None:
    """Atomically call the next FIFO waiting participant to the authorized counter."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    counter_id = data.counter_id if data else None
    idempotency_key = data.idempotency_key if data else None

    access = AccessScopeService(db)
    ctx = await access.require_service_access(
        current_user,
        service_id,
        counter_id=counter_id,
        require_counter=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    service = QueueService(db)
    called_session = await service.call_next(
        service_id,
        counter_id=ctx.resolved_counter_id,
        actor_user_id=current_user.id,
        idempotency_key=idempotency_key,
        replay_holder=replay_holder,
    )
    if called_session is None:
        return None
    return _response_from_result(called_session, replay_holder)


@router.get(
    "/me/sessions",
    response_model=MyActiveQueueSessionsResponse,
    dependencies=[Depends(rate_limit_poll_session_ip)],
)
async def list_my_queue_sessions(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    include_recent_terminal: bool = False,
    limit: Annotated[int, Query(ge=1, le=20)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> MyActiveQueueSessionsResponse:
    """List queue sessions strictly owned by the authenticated caller (bounded, no-store)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_poll_session)
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"

    service = QueueService(db)
    raw_items, total = await service.list_user_sessions(
        user_uuid=current_user.id,
        limit=limit,
        offset=offset,
        include_recent_terminal=include_recent_terminal,
    )
    items: list[MyQueueSessionItem] = []
    for raw in raw_items:
        sess_resp = QueueSessionResponse.model_validate(raw["session"])
        sess_resp.counter_name = raw["counter_name"]
        sess_resp.position = raw["position"]
        items.append(
            MyQueueSessionItem(
                session=sess_resp,
                service_id=raw["service_id"],
                service_name=raw["service_name"],
                facility_id=raw["facility_id"],
                facility_name=raw["facility_name"],
                facility_slug=raw["facility_slug"],
                facility_city=raw["facility_city"],
                position=raw["position"],
                people_ahead=raw["people_ahead"],
                active_counters=raw["active_counters"],
                is_simulated=raw["is_simulated"],
                last_updated_at=raw["last_updated_at"],
            )
        )
    return MyActiveQueueSessionsResponse(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
        has_more=(offset + len(items)) < total,
        data_fetched_at=datetime.now(UTC),
    )


@router.get("/{session_id}", response_model=QueueSessionResponse)
async def get_queue_session(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> QueueSessionResponse:
    """Retrieve details of an individual queue session with resource ownership check."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_poll_session)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)
    access = AccessScopeService(db)
    await access.require_queue_session_access(current_user, queue_session, action="view")
    return QueueSessionResponse.model_validate(queue_session)


@router.get(
    "/{session_id}/status",
    response_model=UserQueueStatusResponse,
    dependencies=[Depends(rate_limit_poll_session_ip)],
)
async def get_user_queue_status(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
) -> UserQueueStatusResponse:
    """Retrieve user-centric queue status with resource ownership check."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_poll_session)
    queue_svc = QueueService(db)
    queue_session = await queue_svc.get_queue_session(session_id)
    access = AccessScopeService(db)
    await access.require_queue_session_access(current_user, queue_session, action="view")

    estimation_svc = EstimationService(db)
    return await estimation_svc.get_user_queue_status(session_id)


@router.post("/{session_id}/call", response_model=QueueSessionResponse)
async def call_queue_session(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: CallSessionRequest | None = None,
) -> QueueSessionResponse:
    """Reserve a specific WAITING participant at the operator's authorized counter (CALLED)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)
    counter_id = data.counter_id if data else None
    idempotency_key = data.idempotency_key if data else None

    access = AccessScopeService(db)
    ctx = await access.require_queue_session_access(
        current_user,
        queue_session,
        action="operate",
        counter_id=counter_id,
        require_counter=True,
        lock_for_mutation=True,
    )

    allow_out_of_order = bool(
        ctx.is_admin
        or (ctx.membership and ctx.membership.facility_role == FacilityRole.FACILITY_MANAGER)
    )
    replay_holder: dict[str, Any] = {}
    updated_session = await service.call_session(
        session_id=session_id,
        counter_id=ctx.resolved_counter_id,
        actor_user_id=current_user.id,
        idempotency_key=idempotency_key,
        allow_out_of_order=allow_out_of_order,
        replay_holder=replay_holder,
    )
    return _response_from_result(updated_session, replay_holder)


@router.post("/{session_id}/recall", response_model=QueueSessionResponse)
async def recall_queue_session(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: RecallSessionRequest | None = None,
) -> QueueSessionResponse:
    """Return a CALLED participant back to WAITING under audited recall policy."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)

    access = AccessScopeService(db)
    await access.require_queue_session_access(
        current_user,
        queue_session,
        action="operate",
        require_counter=True,
        verify_active_service_session_counter=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    updated_session = await service.recall_to_waiting(
        session_id=session_id,
        reason=data.reason if data else None,
        reason_code=data.reason_code if data else "operator_recall",
        actor_user_id=current_user.id,
        idempotency_key=data.idempotency_key if data else None,
        replay_holder=replay_holder,
    )
    return _response_from_result(updated_session, replay_holder)


@router.post("/{session_id}/start", response_model=QueueSessionResponse)
async def start_service(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: StartServiceRequest | None = None,
) -> QueueSessionResponse:
    """Advance CALLED -> IN_SERVICE (WAITING -> IN_SERVICE restricted to dev/test sim)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)
    counter_id = data.counter_id if data else None
    idempotency_key = data.idempotency_key if data else None

    access = AccessScopeService(db)
    ctx = await access.require_queue_session_access(
        current_user,
        queue_session,
        action="operate",
        counter_id=counter_id,
        require_counter=True,
        verify_active_service_session_counter=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    updated_session = await service.start_service(
        session_id=session_id,
        counter_id=ctx.resolved_counter_id,
        idempotency_key=idempotency_key,
        actor_user_id=current_user.id,
        allow_legacy_waiting_start=True,
        replay_holder=replay_holder,
    )
    return _response_from_result(updated_session, replay_holder)


@router.post("/{session_id}/complete", response_model=QueueSessionResponse)
async def complete_service(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: CompleteServiceRequest | None = None,
) -> QueueSessionResponse:
    """Advance an active participant to COMPLETED (Authorized staff / Admin only)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)
    access = AccessScopeService(db)
    await access.require_queue_session_access(
        current_user,
        queue_session,
        action="operate",
        require_counter=True,
        verify_active_service_session_counter=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    idempotency_key = data.idempotency_key if data else None
    updated_session = await service.complete_service(
        session_id=session_id,
        idempotency_key=idempotency_key,
        actor_user_id=current_user.id,
        replay_holder=replay_holder,
    )
    return _response_from_result(updated_session, replay_holder)


@router.post("/{session_id}/no-show", response_model=QueueSessionResponse)
async def mark_session_no_show(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: NoShowRequest | None = None,
) -> QueueSessionResponse:
    """Explicit operator-confirmed CALLED -> NO_SHOW transition (never auto-timer)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)
    access = AccessScopeService(db)
    await access.require_queue_session_access(
        current_user,
        queue_session,
        action="operate",
        require_counter=True,
        verify_active_service_session_counter=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    updated_session = await service.mark_no_show(
        session_id=session_id,
        reason=data.reason if data else None,
        reason_code=data.reason_code if data else "participant_absent",
        actor_user_id=current_user.id,
        idempotency_key=data.idempotency_key if data else None,
        replay_holder=replay_holder,
    )
    return _response_from_result(updated_session, replay_holder)


@router.post("/{session_id}/cancel", response_model=QueueSessionResponse)
async def cancel_queue_session(
    session_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_user)],
    data: CancelQueueRequest | None = None,
) -> QueueSessionResponse:
    """Cancel a WAITING or CALLED queue session (Owner Citizen / Authorized staff / Admin)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_queue_mutation)
    service = QueueService(db)
    queue_session = await service.get_queue_session(session_id)
    access = AccessScopeService(db)
    await access.require_queue_session_access(
        current_user,
        queue_session,
        action="cancel",
        verify_active_service_session_counter=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    updated_session = await service.cancel_queue_session(
        session_id=session_id,
        reason=data.reason if data else None,
        reason_code=data.reason_code if data else None,
        idempotency_key=data.idempotency_key if data else None,
        actor_user_id=current_user.id,
        replay_holder=replay_holder,
    )
    return _response_from_result(updated_session, replay_holder)
