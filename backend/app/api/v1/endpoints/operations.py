"""Facility-scoped counter lifecycle, availability, operational settings & handoff endpoints."""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_operator
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_operations_mutation,
    rate_limit_operator_read,
)
from app.db.session import get_db
from app.domain.models import User
from app.schemas.counter import CounterResponse
from app.schemas.operations import (
    CounterStatusUpdateRequest,
    CounterUpdateRequest,
    FacilityCounterSummaryItem,
    FacilityOperationalSettingsResponse,
    FacilityOperationalSettingsUpdate,
    FacilityOperationalSummaryResponse,
    FacilityServiceSummaryItem,
    HandoffSessionRequest,
    OperatorScopeResponse,
    ServiceAvailabilityResponse,
    ServiceAvailabilityUpdateRequest,
    ServiceOperationalSettingsUpdate,
)
from app.schemas.partnerships import PartnershipReadinessResponse
from app.schemas.queue import QueueSessionResponse
from app.services.access_scope_service import AccessScopeService
from app.services.operations_service import OperationsService
from app.services.queue_service import QueueService

router = APIRouter(tags=["Partner Operations"])


@router.get("/operations/me/scope", response_model=OperatorScopeResponse)
async def get_my_operational_scope(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> OperatorScopeResponse:
    """Return authenticated staff member's authoritative facility memberships and role scope."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = OperationsService(db)
    return await svc.get_operator_scope(actor=current_user)


@router.get(
    "/operations/facilities/{facility_id}/summary",
    response_model=FacilityOperationalSummaryResponse,
)
async def get_facility_operational_summary(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> FacilityOperationalSummaryResponse:
    """Return verified backend-derived facility summary scoped to caller permissions."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = OperationsService(db)
    return await svc.get_facility_summary(facility_id=facility_id, actor=current_user)


@router.get(
    "/operations/facilities/{facility_id}/services",
    response_model=list[FacilityServiceSummaryItem],
)
async def list_facility_operational_services(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> list[FacilityServiceSummaryItem]:
    """List authorized facility services with verified operational counts."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = OperationsService(db)
    return await svc.list_facility_services(facility_id=facility_id, actor=current_user)


@router.get(
    "/operations/facilities/{facility_id}/counters",
    response_model=list[FacilityCounterSummaryItem],
)
async def list_facility_operational_counters(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> list[FacilityCounterSummaryItem]:
    """List authorized counters with operator assignment and active session occupancy."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = OperationsService(db)
    return await svc.list_facility_counters(facility_id=facility_id, actor=current_user)


@router.get(
    "/operations/facilities/{facility_id}/readiness",
    response_model=PartnershipReadinessResponse,
)
async def get_facility_operational_readiness_scoped(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> PartnershipReadinessResponse:
    """Return operational readiness checklist scoped to ADMIN or FACILITY_MANAGER."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = OperationsService(db)
    return await svc.get_facility_readiness_summary(facility_id=facility_id, actor=current_user)


@router.patch("/counters/{counter_id}/status", response_model=CounterResponse)
async def update_counter_status(
    counter_id: uuid.UUID,
    data: CounterStatusUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> CounterResponse:
    """Update counter operational status (ADMIN or FACILITY_MANAGER of owning facility)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = OperationsService(db)
    counter = await svc.update_counter_status(counter_id=counter_id, data=data, actor=current_user)
    return CounterResponse.model_validate(counter)


@router.patch("/counters/{counter_id}", response_model=CounterResponse)
async def update_counter(
    counter_id: uuid.UUID,
    data: CounterUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> CounterResponse:
    """Update counter name or move unoccupied counter to a same-facility service."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = OperationsService(db)
    counter = await svc.update_counter(counter_id=counter_id, data=data, actor=current_user)
    return CounterResponse.model_validate(counter)


@router.patch(
    "/operations/services/{service_id}/availability",
    response_model=ServiceAvailabilityResponse,
)
async def update_service_availability(
    service_id: uuid.UUID,
    data: ServiceAvailabilityUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> ServiceAvailabilityResponse:
    """Update service operational availability independently of directory governance."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = OperationsService(db)
    service = await svc.update_service_availability(
        service_id=service_id, data=data, actor=current_user
    )
    return ServiceAvailabilityResponse.model_validate(service)


@router.get(
    "/operations/facilities/{facility_id}/settings",
    response_model=FacilityOperationalSettingsResponse,
)
async def get_facility_operational_settings(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> FacilityOperationalSettingsResponse:
    """Read facility operational settings (ADMIN or FACILITY_MANAGER)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = OperationsService(db)
    return await svc.get_facility_settings(facility_id=facility_id, actor=current_user)


@router.patch(
    "/operations/facilities/{facility_id}/settings",
    response_model=FacilityOperationalSettingsResponse,
)
async def update_facility_operational_settings(
    facility_id: uuid.UUID,
    data: FacilityOperationalSettingsUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> FacilityOperationalSettingsResponse:
    """Update facility operational settings (timezone applies strictly to future tokens)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = OperationsService(db)
    return await svc.update_facility_settings(
        facility_id=facility_id, data=data, actor=current_user
    )


@router.patch(
    "/operations/services/{service_id}/settings",
    response_model=ServiceAvailabilityResponse,
)
async def update_service_operational_settings(
    service_id: uuid.UUID,
    data: ServiceOperationalSettingsUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> ServiceAvailabilityResponse:
    """Update service token prefix (applies strictly to future issued tokens)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = OperationsService(db)
    service = await svc.update_service_settings(
        service_id=service_id, data=data, actor=current_user
    )
    return ServiceAvailabilityResponse.model_validate(service)


@router.post("/queue/{session_id}/handoff", response_model=QueueSessionResponse)
async def handoff_queue_session(
    session_id: uuid.UUID,
    data: HandoffSessionRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> QueueSessionResponse:
    """Hand off an interrupted CALLED/IN_SERVICE session to an active same-service counter.

    Strictly restricted to platform ADMIN or active FACILITY_MANAGER.
    """
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    queue_svc = QueueService(db)
    queue_session = await queue_svc.get_queue_session(session_id)

    access = AccessScopeService(db)
    await access.require_service_access(
        current_user,
        queue_session.service_id,
        require_manager=True,
        lock_for_mutation=True,
    )

    replay_holder: dict[str, Any] = {}
    updated = await queue_svc.handoff_session(
        session_id=session_id,
        destination_counter_id=data.destination_counter_id,
        reason=data.reason,
        reason_code=data.reason_code,
        actor_user_id=current_user.id,
        idempotency_key=data.idempotency_key,
        replay_holder=replay_holder,
    )
    if "snapshot" in replay_holder:
        return QueueSessionResponse.model_validate(replay_holder["snapshot"])
    return QueueSessionResponse.model_validate(updated)
