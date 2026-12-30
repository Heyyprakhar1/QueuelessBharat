"""Queue lifecycle service: stable tokens, state machine, reservations, locks & idempotency."""

import hashlib
import json
import re
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import case, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import (
    CounterStatus,
    LocationStatus,
    PartnershipStatus,
    QueueEventType,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
)
from app.domain.exceptions import (
    ConflictError,
    DomainError,
    DuplicateIdempotencyKeyError,
    InvalidStateTransitionError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)
from app.domain.models import (
    Counter,
    CounterAssignment,
    Location,
    QueueEvent,
    QueueIdempotencyKey,
    QueueSession,
    Service,
    ServiceSession,
)
from app.schemas.queue import QueueSessionResponse
from app.services.directory_service import (
    is_live_queue_eligible,
    is_publicly_visible_in_restricted_env,
)
from app.services.provenance import (
    is_fully_simulated_fixture,
    is_simulated_environment,
    is_simulation_bypass_allowed,
)

# Canonical lifecycle transition table (terminal states COMPLETED, CANCELLED, NO_SHOW immutable).
ALLOWED_TRANSITIONS: dict[QueueSessionStatus, frozenset[QueueSessionStatus]] = {
    QueueSessionStatus.WAITING: frozenset(
        {QueueSessionStatus.CALLED, QueueSessionStatus.CANCELLED}
    ),
    QueueSessionStatus.CALLED: frozenset(
        {
            QueueSessionStatus.IN_SERVICE,
            QueueSessionStatus.WAITING,
            QueueSessionStatus.CANCELLED,
            QueueSessionStatus.NO_SHOW,
        }
    ),
    QueueSessionStatus.IN_SERVICE: frozenset({QueueSessionStatus.COMPLETED}),
    QueueSessionStatus.COMPLETED: frozenset(),
    QueueSessionStatus.CANCELLED: frozenset(),
    QueueSessionStatus.NO_SHOW: frozenset(),
}

_STOP_WORDS = frozenset({"and", "of", "the", "for", "to", "in", "at", "by", "on", "&", "-"})


def _derive_token_prefix(service: Service) -> str:
    """Derives a non-PII uppercase alphanumeric token prefix for newly issued tokens."""
    if service.token_prefix:
        cleaned = re.sub(r"[^A-Za-z0-9]", "", service.token_prefix).upper()[:8]
        if cleaned:
            return cleaned
    words = [
        re.sub(r"[^A-Za-z0-9]", "", w).upper()
        for w in (service.name or "").split()
        if w.lower() not in _STOP_WORDS
    ]
    words = [w for w in words if w]
    if not words:
        return "TKN"
    if len(words) == 1:
        return words[0][:3] if len(words[0]) >= 3 else words[0]
    initials = "".join(w[0] for w in words[:4])
    return initials if len(initials) >= 2 else words[0][:3]


def _resolve_facility_local_date(location: Location, now: datetime) -> date:
    """Computes facility-local calendar date using `location.timezone`."""
    tz_name = (location.timezone or "Asia/Kolkata").strip() or "Asia/Kolkata"
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError):
        tz = ZoneInfo("UTC")
    return now.astimezone(tz).date()


def _compute_scope_key(
    actor_user_id: uuid.UUID,
    operation: str,
    resource_id: uuid.UUID,
    idempotency_key: str,
) -> str:
    raw = f"{actor_user_id}|{operation}|{resource_id}|{idempotency_key}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _compute_request_fingerprint(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _session_snapshot(session_obj: QueueSession) -> dict[str, Any]:
    """Serializes authoritative QueueSessionResponse snapshot for atomic idempotent replay."""
    return QueueSessionResponse.model_validate(session_obj).model_dump(mode="json")


class QueueService:
    """Orchestrates transactional queue operations, stable tokens, locks, and audit events."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ------------------------------------------------------------------
    # Internal helpers (provenance, idempotency, token allocation, locks)
    # ------------------------------------------------------------------
    async def _load_service_and_location(
        self, service_id: uuid.UUID, *, lock_location_for_share: bool = False
    ) -> tuple[Service, Location]:
        stmt = (
            select(Service, Location)
            .join(Location, Service.location_id == Location.id)
            .where(Service.id == service_id)
        )
        row = (await self.session.execute(stmt)).one_or_none()
        if not row:
            raise ResourceNotFoundError("Service", str(service_id))
        service, location = row[0], row[1]
        if lock_location_for_share:
            locked_loc = (
                await self.session.execute(
                    select(Location)
                    .where(Location.id == location.id)
                    .with_for_update(read=True)
                    .execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if not locked_loc:
                raise ResourceNotFoundError("Location", str(location.id))
            location = locked_loc
            # Re-read service state cleanly after acquiring Location FOR SHARE lock.
            service = (
                await self.session.execute(
                    select(Service)
                    .where(Service.id == service_id)
                    .execution_options(populate_existing=True)
                )
            ).scalar_one()
        return service, location

    def _check_admission_eligibility(self, location: Location, service: Service) -> None:
        """Strictly enforces real operational eligibility vs allowlisted dual-simulated fixtures.

        Mixed-provenance records (only one of facility/service marked simulated) NEVER bypass
        operational eligibility checks.
        """
        if service.status != ServiceStatus.ACTIVE or service.is_archived:
            raise DomainError(f"Service '{service.id}' is inactive and cannot accept check-ins")
        if location.status != LocationStatus.ACTIVE or location.is_archived:
            raise DomainError(f"Facility '{location.id}' is inactive and cannot accept check-ins")

        if not is_simulated_environment():
            if not is_publicly_visible_in_restricted_env(location, service):
                raise ResourceNotFoundError("Service", str(service.id))
            if not is_live_queue_eligible(location, service):
                raise OperationNotPermittedError(
                    "Unpartnered, suspended, inactive, or paused/unavailable facilities cannot "
                    "accept live queue check-ins."
                )
            return

        # Allowlisted dev/test: simulation bypass ONLY when BOTH location & service are simulated.
        if not is_fully_simulated_fixture(location, service):
            if service.availability_status in (
                ServiceAvailabilityStatus.DISCONTINUED,
                ServiceAvailabilityStatus.TEMPORARILY_UNAVAILABLE,
                ServiceAvailabilityStatus.PAUSED,
            ):
                raise OperationNotPermittedError(
                    "Paused, unavailable, or discontinued services cannot accept live queue "
                    "check-ins."
                )
            if location.partnership_status != PartnershipStatus.ACTIVE_PARTNER:
                raise OperationNotPermittedError(
                    "Unpartnered or suspended facilities cannot accept live queue check-ins."
                )

    def _check_call_eligibility(self, location: Location, service: Service) -> None:
        """Blocks new call reservations on suspended/unpartnered real facilities.

        Existing WAITING sessions on a PAUSED or TEMPORARILY_UNAVAILABLE service may still
        be safely drained while the facility partnership remains ACTIVE_PARTNER.
        """
        if not is_simulated_environment():
            if not is_publicly_visible_in_restricted_env(location, service):
                raise ResourceNotFoundError("Service", str(service.id))
            if location.partnership_status != PartnershipStatus.ACTIVE_PARTNER:
                raise OperationNotPermittedError(
                    "New calls are not permitted while the facility partnership is suspended or "
                    "inactive."
                )
            if location.status != LocationStatus.ACTIVE or service.status != ServiceStatus.ACTIVE:
                raise OperationNotPermittedError(
                    "New calls are not permitted for inactive facilities or services."
                )
            return

        if (
            not is_fully_simulated_fixture(location, service)
            and location.partnership_status == PartnershipStatus.SUSPENDED
        ):
            raise OperationNotPermittedError(
                "New calls are not permitted while the facility partnership is suspended."
            )

    def _check_restricted_env_visibility(
        self, location: Location, service: Service, *, allow_drain: bool = False
    ) -> None:
        """Ensures non-dev/test environments never expose simulated or ineligible transitions.

        When `allow_drain=True`, already-issued sessions on a SUSPENDED facility or
        PAUSED/TEMPORARILY_UNAVAILABLE service may still be resolved safely (cancel, recall,
        start from CALLED, complete from IN_SERVICE, no-show, handoff).
        """
        if not is_simulated_environment():
            if not is_publicly_visible_in_restricted_env(location, service):
                raise ResourceNotFoundError("Service", str(service.id))
            if not allow_drain and not is_live_queue_eligible(location, service):
                raise OperationNotPermittedError(
                    "Queue transitions are not permitted for ineligible facilities."
                )

    async def _check_scoped_idempotency(
        self,
        *,
        actor_user_id: uuid.UUID | None,
        operation: str,
        resource_id: uuid.UUID,
        idempotency_key: str | None,
        fingerprint: str,
    ) -> dict[str, Any] | None:
        if not idempotency_key or actor_user_id is None:
            return None
        scope_key = _compute_scope_key(actor_user_id, operation, resource_id, idempotency_key)
        existing = (
            await self.session.execute(
                select(QueueIdempotencyKey).where(QueueIdempotencyKey.scope_key == scope_key)
            )
        ).scalar_one_or_none()
        if existing is None:
            return None
        if existing.request_fingerprint != fingerprint:
            raise DuplicateIdempotencyKeyError(idempotency_key)
        return existing.response_snapshot

    async def _store_scoped_idempotency(
        self,
        *,
        actor_user_id: uuid.UUID | None,
        operation: str,
        resource_id: uuid.UUID,
        idempotency_key: str | None,
        fingerprint: str,
        queue_session: QueueSession,
    ) -> None:
        if not idempotency_key or actor_user_id is None:
            return
        scope_key = _compute_scope_key(actor_user_id, operation, resource_id, idempotency_key)
        self.session.add(
            QueueIdempotencyKey(
                scope_key=scope_key,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=resource_id,
                idempotency_key=idempotency_key,
                request_fingerprint=fingerprint,
                queue_session_id=queue_session.id,
                response_snapshot=_session_snapshot(queue_session),
            )
        )

    async def _allocate_daily_token(
        self, service: Service, location: Location, now: datetime
    ) -> tuple[str, int, date]:
        """Atomically allocates the next immutable per-service, facility-local-date token."""
        service_date = _resolve_facility_local_date(location, now)
        res = await self.session.execute(
            text(
                """
                INSERT INTO daily_token_sequences (service_id, service_date, last_sequence,
                    updated_at)
                VALUES (:service_id, :service_date, 1, now())
                ON CONFLICT (service_id, service_date)
                DO UPDATE SET last_sequence = daily_token_sequences.last_sequence + 1,
                    updated_at = now()
                RETURNING last_sequence
                """
            ),
            {"service_id": service.id, "service_date": service_date},
        )
        seq = int(res.scalar_one())
        prefix = _derive_token_prefix(service)
        token_code = f"{prefix}-{seq:03d}"
        return token_code, seq, service_date

    async def _lock_and_validate_counter(
        self,
        counter_id: uuid.UUID,
        service_id: uuid.UUID,
        *,
        exclude_session_id: uuid.UUID | None = None,
    ) -> Counter:
        """Locks counter row (canonical lock order: before QueueSession) and checks occupancy."""
        counter = (
            await self.session.execute(
                select(Counter)
                .where(Counter.id == counter_id)
                .with_for_update(key_share=True)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not counter:
            raise ResourceNotFoundError("Counter", str(counter_id))
        if counter.service_id != service_id:
            raise DomainError(f"Counter {counter_id} does not belong to service {service_id}")
        if counter.status != CounterStatus.ACTIVE:
            raise DomainError(
                f"Counter {counter_id} is not active (current status: {counter.status})"
            )

        occ_stmt = select(QueueSession.id).where(
            QueueSession.active_counter_id == counter_id,
            QueueSession.status.in_((QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)),
        )
        if exclude_session_id is not None:
            occ_stmt = occ_stmt.where(QueueSession.id != exclude_session_id)
        occupant_id = (await self.session.execute(occ_stmt.limit(1))).scalar_one_or_none()
        if occupant_id is not None:
            raise ConflictError(
                f"Counter '{counter.name}' is currently occupied by another active or called "
                "session."
            )
        return counter

    def _record_event(
        self,
        *,
        queue_session: QueueSession,
        location_id: uuid.UUID,
        event_type: QueueEventType,
        event_time: datetime,
        previous_status: str | None,
        new_status: str,
        actor_user_id: uuid.UUID | None = None,
        counter_id: uuid.UUID | None = None,
        reason_code: str | None = None,
        idempotency_key: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> QueueEvent:
        event = QueueEvent(
            queue_session_id=queue_session.id,
            actor_user_id=actor_user_id,
            facility_id=location_id,
            service_id=queue_session.service_id,
            counter_id=counter_id,
            previous_status=previous_status,
            new_status=new_status,
            reason_code=reason_code,
            event_type=event_type.value,
            event_time=event_time,
            idempotency_key=idempotency_key,
            event_metadata=metadata or {},
        )
        self.session.add(event)
        return event

    async def _handle_commit_integrity_error(
        self,
        exc: IntegrityError,
        *,
        actor_user_id: uuid.UUID | None,
        operation: str,
        resource_id: uuid.UUID,
        idempotency_key: str | None,
        fingerprint: str,
    ) -> dict[str, Any] | None:
        await self.session.rollback()
        err_text = str(exc)
        if "uq_queue_idempotency_scope_key" in err_text or "scope_key" in err_text:
            replay = await self._check_scoped_idempotency(
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=resource_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                return replay
            if idempotency_key:
                raise DuplicateIdempotencyKeyError(idempotency_key) from exc
        if "uq_queue_sessions_active_counter" in err_text:
            raise ConflictError(
                "Counter is currently occupied by another active or called session."
            ) from exc
        if "uq_queue_sessions_active_user_service" in err_text:
            # A concurrent identical idempotent retry may hit the active-user-service
            # index before the idempotency row is flushed; re-check replay first so
            # identical retries stay idempotent (201) while distinct requests return 409.
            if idempotency_key and actor_user_id is not None:
                replay = await self._check_scoped_idempotency(
                    actor_user_id=actor_user_id,
                    operation=operation,
                    resource_id=resource_id,
                    idempotency_key=idempotency_key,
                    fingerprint=fingerprint,
                )
                if replay is not None:
                    return replay
            raise ConflictError(
                "You already have an active queue session for this service. "
                "Complete or cancel it before checking in again."
            ) from exc
        if "idempotency_key" in err_text and idempotency_key:
            raise DuplicateIdempotencyKeyError(idempotency_key) from exc
        raise exc

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------
    async def get_queue_session(
        self, session_id: uuid.UUID, for_update: bool = False
    ) -> QueueSession:
        """Retrieves a queue session by identifier, optionally acquiring a row-level lock."""
        stmt = select(QueueSession).where(QueueSession.id == session_id)
        if for_update:
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        session_obj = (await self.session.execute(stmt)).scalar_one_or_none()
        if not session_obj:
            raise ResourceNotFoundError("QueueSession", str(session_id))
        return session_obj

    async def get_waiting_sessions(self, service_id: uuid.UUID) -> list[QueueSession]:
        """Retrieves all WAITING sessions for a service in deterministic FIFO arrival order."""
        stmt = (
            select(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status == QueueSessionStatus.WAITING,
            )
            .order_by(QueueSession.checked_in_at.asc(), QueueSession.id.asc())
        )
        return list((await self.session.execute(stmt)).scalars().all())

    async def get_active_sessions(
        self, service_id: uuid.UUID
    ) -> list[tuple[QueueSession, str | None]]:
        """Retrieves all CALLED and IN_SERVICE sessions for a service with counter names."""
        stmt = (
            select(QueueSession, Counter.name)
            .outerjoin(Counter, QueueSession.active_counter_id == Counter.id)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status.in_((QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)),
            )
            .order_by(
                QueueSession.status.desc(),  # IN_SERVICE before CALLED
                QueueSession.service_started_at.desc().nullslast(),
                QueueSession.called_at.desc().nullslast(),
                QueueSession.id.asc(),
            )
        )
        return [(row[0], row[1]) for row in (await self.session.execute(stmt)).all()]

    async def get_active_session(self, service_id: uuid.UUID) -> QueueSession | None:
        """Legacy helper returning the most recent IN_SERVICE session (if any)."""
        stmt = (
            select(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status == QueueSessionStatus.IN_SERVICE,
            )
            .order_by(QueueSession.service_started_at.desc(), QueueSession.id.asc())
            .limit(1)
        )
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def list_user_sessions(
        self,
        *,
        user_uuid: uuid.UUID,
        limit: int = 20,
        offset: int = 0,
        include_recent_terminal: bool = False,
    ) -> tuple[list[dict[str, Any]], int]:
        """Lists queue sessions strictly owned by `user_uuid` without N+1 queries.

        Returns `(items, total_count)` where each item holds the session, public
        service/facility metadata, authoritative queue position (if WAITING), and
        verified active-counter count.
        """
        from app.services.provenance import is_fully_simulated_fixture

        now = datetime.now(UTC)
        active_statuses = (
            QueueSessionStatus.WAITING,
            QueueSessionStatus.CALLED,
            QueueSessionStatus.IN_SERVICE,
        )
        if include_recent_terminal:
            recent_cutoff = now - timedelta(hours=24)
            visibility_filter = (QueueSession.status.in_(active_statuses)) | (
                QueueSession.updated_at >= recent_cutoff
            )
        else:
            visibility_filter = QueueSession.status.in_(active_statuses)

        base_filter = (QueueSession.user_uuid == user_uuid) & visibility_filter

        total = int(
            (
                await self.session.execute(
                    select(func.count()).select_from(QueueSession).where(base_filter)
                )
            ).scalar_one()
        )
        if total == 0:
            return [], 0

        status_rank = case(
            (QueueSession.status == QueueSessionStatus.IN_SERVICE, 0),
            (QueueSession.status == QueueSessionStatus.CALLED, 1),
            (QueueSession.status == QueueSessionStatus.WAITING, 2),
            else_=3,
        )
        rows = (
            await self.session.execute(
                select(QueueSession, Service, Location, Counter.name)
                .join(Service, QueueSession.service_id == Service.id)
                .join(Location, Service.location_id == Location.id)
                .outerjoin(Counter, QueueSession.active_counter_id == Counter.id)
                .where(base_filter)
                .order_by(
                    status_rank.asc(),
                    QueueSession.checked_in_at.asc(),
                    QueueSession.id.asc(),
                )
                .limit(limit)
                .offset(offset)
            )
        ).all()

        if not rows:
            return [], total

        service_ids = list({row[1].id for row in rows})

        # Single batched query for authoritative active counters per service
        counter_rows = (
            await self.session.execute(
                select(Counter.service_id, func.count(Counter.id))
                .where(
                    Counter.service_id.in_(service_ids),
                    Counter.status == CounterStatus.ACTIVE,
                )
                .group_by(Counter.service_id)
            )
        ).all()
        active_counters_by_service: dict[uuid.UUID, int] = {
            row[0]: int(row[1]) for row in counter_rows
        }

        # Single batched FIFO position lookup across all WAITING services in this page
        waiting_service_ids = list(
            {row[1].id for row in rows if row[0].status == QueueSessionStatus.WAITING}
        )
        position_by_session: dict[uuid.UUID, int] = {}
        if waiting_service_ids:
            waiting_rows = (
                await self.session.execute(
                    select(QueueSession.service_id, QueueSession.id)
                    .where(
                        QueueSession.service_id.in_(waiting_service_ids),
                        QueueSession.status == QueueSessionStatus.WAITING,
                    )
                    .order_by(
                        QueueSession.service_id.asc(),
                        QueueSession.checked_in_at.asc(),
                        QueueSession.id.asc(),
                    )
                )
            ).all()
            rank_counter: dict[uuid.UUID, int] = {}
            for w_service_id, w_session_id in waiting_rows:
                next_pos = rank_counter.get(w_service_id, 0) + 1
                rank_counter[w_service_id] = next_pos
                position_by_session[w_session_id] = next_pos

        items: list[dict[str, Any]] = []
        for qs, svc, loc, counter_name in rows:
            pos = (
                position_by_session.get(qs.id) if qs.status == QueueSessionStatus.WAITING else None
            )
            items.append(
                {
                    "session": qs,
                    "counter_name": counter_name,
                    "service_id": svc.id,
                    "service_name": svc.name,
                    "facility_id": loc.id,
                    "facility_name": loc.name,
                    "facility_slug": loc.slug,
                    "facility_city": loc.city,
                    "position": pos,
                    "people_ahead": max(0, pos - 1) if pos is not None else 0,
                    "active_counters": active_counters_by_service.get(svc.id, 0),
                    "is_simulated": is_fully_simulated_fixture(loc, svc),
                    "last_updated_at": now,
                }
            )
        return items, total

    # ------------------------------------------------------------------
    # Mutations (canonical lock order: Counter -> QueueSession -> ServiceSession)
    # ------------------------------------------------------------------
    async def check_in(
        self,
        service_id: uuid.UUID,
        user_id: str | None = None,
        user_uuid: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        actor_user_id: uuid.UUID | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Atomically checks in a participant with an immutable facility-local daily token."""
        operation = "check_in"
        fingerprint = _compute_request_fingerprint(
            {"service_id": str(service_id), "user_id": user_id, "user_uuid": str(user_uuid)}
        )

        # 1. Scoped idempotency replay (only when actor_user_id known)
        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=service_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        # Legacy unattributed unit-test path (direct service call without actor_user_id)
        if idempotency_key and actor_user_id is None:
            existing_event = (
                await self.session.execute(
                    select(QueueEvent).where(QueueEvent.idempotency_key == idempotency_key)
                )
            ).scalar_one_or_none()
            if existing_event:
                if existing_event.event_type == QueueEventType.CHECKED_IN:
                    return await self.get_queue_session(existing_event.queue_session_id)
                raise DuplicateIdempotencyKeyError(idempotency_key)

        # 2. Acquire Location FOR SHARE (serializes against partnership suspension) & check rules
        service, location = await self._load_service_and_location(
            service_id, lock_location_for_share=True
        )
        self._check_admission_eligibility(location, service)

        # 2b. M-01: Prevent duplicate active citizen-owned sessions before allocating a token
        #     sequence number. Partial unique index `uq_queue_sessions_active_user_service`
        #     authoritatively closes any concurrent check-in race at commit time.
        if user_uuid is not None:
            existing_active_id = (
                await self.session.execute(
                    select(QueueSession.id)
                    .where(
                        QueueSession.service_id == service_id,
                        QueueSession.user_uuid == user_uuid,
                        QueueSession.status.in_(
                            (
                                QueueSessionStatus.WAITING,
                                QueueSessionStatus.CALLED,
                                QueueSessionStatus.IN_SERVICE,
                            )
                        ),
                    )
                    .limit(1)
                )
            ).scalar_one_or_none()
            if existing_active_id is not None:
                raise ConflictError(
                    "You already have an active queue session for this service. "
                    "Complete or cancel it before checking in again."
                )

        now = datetime.now(UTC)
        token_code, token_seq, issued_date = await self._allocate_daily_token(
            service, location, now
        )

        queue_session = QueueSession(
            service_id=service_id,
            user_id=user_id,
            user_uuid=user_uuid,
            token_code=token_code,
            token_sequence=token_seq,
            issued_date=issued_date,
            token_is_legacy=False,
            status=QueueSessionStatus.WAITING,
            checked_in_at=now,
        )
        try:
            self.session.add(queue_session)
            await self.session.flush()

            self._record_event(
                queue_session=queue_session,
                location_id=location.id,
                event_type=QueueEventType.CHECKED_IN,
                event_time=now,
                previous_status=None,
                new_status=QueueSessionStatus.WAITING.value,
                actor_user_id=actor_user_id,
                idempotency_key=idempotency_key,
                metadata={
                    "service_id": str(service_id),
                    "token_code": token_code,
                    "issued_date": issued_date.isoformat(),
                },
            )
            await self._store_scoped_idempotency(
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=service_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
                queue_session=queue_session,
            )

            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=service_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def call_next(
        self,
        service_id: uuid.UUID,
        *,
        counter_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession | None:
        """Atomically claims the next FIFO WAITING participant (FOR UPDATE SKIP LOCKED)."""
        operation = "call_next"
        fingerprint = _compute_request_fingerprint(
            {"service_id": str(service_id), "counter_id": str(counter_id)}
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=service_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        service, location = await self._load_service_and_location(
            service_id, lock_location_for_share=True
        )
        self._check_call_eligibility(location, service)

        if counter_id is None:
            if not is_simulation_bypass_allowed(location, service):
                raise OperationNotPermittedError(
                    "Active counter assignment is required to call the next participant."
                )
        else:
            await self._lock_and_validate_counter(counter_id, service_id)

        # Deterministic FIFO order; SKIP LOCKED lets distinct counters claim #1 and #2 safely.
        candidate_stmt = (
            select(QueueSession)
            .where(
                QueueSession.service_id == service_id,
                QueueSession.status == QueueSessionStatus.WAITING,
            )
            .order_by(QueueSession.checked_in_at.asc(), QueueSession.id.asc())
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        queue_session = (await self.session.execute(candidate_stmt)).scalar_one_or_none()
        if queue_session is None:
            return None

        now = datetime.now(UTC)
        queue_session.status = QueueSessionStatus.CALLED
        queue_session.called_at = now
        queue_session.active_counter_id = counter_id

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.CALLED,
            event_time=now,
            previous_status=QueueSessionStatus.WAITING.value,
            new_status=QueueSessionStatus.CALLED.value,
            actor_user_id=actor_user_id,
            counter_id=counter_id,
            idempotency_key=idempotency_key,
            metadata={"token_code": queue_session.token_code, "via": "call_next"},
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=service_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=service_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def call_session(
        self,
        session_id: uuid.UUID,
        *,
        counter_id: uuid.UUID | None = None,
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        allow_out_of_order: bool = False,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Calls a specific WAITING participant to a counter, reserving the counter atomically."""
        operation = "call_session"
        fingerprint = _compute_request_fingerprint(
            {"session_id": str(session_id), "counter_id": str(counter_id)}
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        # Non-locking peek for service_id so Counter lock precedes QueueSession lock.
        peek = (
            await self.session.execute(
                select(QueueSession.service_id).where(QueueSession.id == session_id)
            )
        ).scalar_one_or_none()
        if peek is None:
            raise ResourceNotFoundError("QueueSession", str(session_id))

        service, location = await self._load_service_and_location(
            peek, lock_location_for_share=True
        )
        self._check_call_eligibility(location, service)

        if counter_id is None:
            if not is_simulation_bypass_allowed(location, service):
                raise OperationNotPermittedError(
                    "Active counter assignment is required to call a participant."
                )
        else:
            await self._lock_and_validate_counter(
                counter_id, service.id, exclude_session_id=session_id
            )

        queue_session = await self.get_queue_session(session_id, for_update=True)
        if queue_session.status != QueueSessionStatus.WAITING:
            raise InvalidStateTransitionError(queue_session.status, QueueSessionStatus.CALLED)

        # Enforce FIFO ordering for explicit call: scoped operators cannot jump the queue.
        earlier_waiting_id = (
            await self.session.execute(
                select(QueueSession.id)
                .where(
                    QueueSession.service_id == service.id,
                    QueueSession.status == QueueSessionStatus.WAITING,
                    (QueueSession.checked_in_at < queue_session.checked_in_at)
                    | (
                        (QueueSession.checked_in_at == queue_session.checked_in_at)
                        & (QueueSession.id < queue_session.id)
                    ),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        is_out_of_order = earlier_waiting_id is not None
        if (
            is_out_of_order
            and not allow_out_of_order
            and not is_simulation_bypass_allowed(location, service)
        ):
            raise OperationNotPermittedError(
                "Forbidden: Only facility managers or administrators may call participants "
                "out of FIFO order."
            )

        now = datetime.now(UTC)
        queue_session.status = QueueSessionStatus.CALLED
        queue_session.called_at = now
        queue_session.active_counter_id = counter_id

        event_meta: dict[str, Any] = {
            "token_code": queue_session.token_code,
            "via": "call_session",
        }
        reason_code: str | None = None
        if is_out_of_order:
            event_meta["out_of_order_override"] = True
            reason_code = "manager_out_of_order_call"

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.CALLED,
            event_time=now,
            previous_status=QueueSessionStatus.WAITING.value,
            new_status=QueueSessionStatus.CALLED.value,
            actor_user_id=actor_user_id,
            counter_id=counter_id,
            reason_code=reason_code,
            idempotency_key=idempotency_key,
            metadata=event_meta,
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def recall_to_waiting(
        self,
        session_id: uuid.UUID,
        *,
        reason: str | None = None,
        reason_code: str | None = "operator_recall",
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Returns a CALLED participant to WAITING under audited recall policy."""
        operation = "recall_to_waiting"
        fingerprint = _compute_request_fingerprint(
            {"session_id": str(session_id), "reason_code": reason_code, "reason": reason}
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        queue_session = await self.get_queue_session(session_id, for_update=True)
        service, location = await self._load_service_and_location(queue_session.service_id)
        self._check_restricted_env_visibility(location, service, allow_drain=True)

        if queue_session.status != QueueSessionStatus.CALLED:
            raise InvalidStateTransitionError(queue_session.status, QueueSessionStatus.WAITING)

        prev_counter_id = queue_session.active_counter_id
        now = datetime.now(UTC)
        queue_session.status = QueueSessionStatus.WAITING
        queue_session.active_counter_id = None

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.RECALLED_TO_WAITING,
            event_time=now,
            previous_status=QueueSessionStatus.CALLED.value,
            new_status=QueueSessionStatus.WAITING.value,
            actor_user_id=actor_user_id,
            counter_id=prev_counter_id,
            reason_code=reason_code,
            idempotency_key=idempotency_key,
            metadata={"reason": reason} if reason else {},
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def start_service(
        self,
        session_id: uuid.UUID,
        counter_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        actor_user_id: uuid.UUID | None = None,
        allow_legacy_waiting_start: bool = False,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Transitions CALLED -> IN_SERVICE (or WAITING -> IN_SERVICE strictly in dev/test sim)."""
        operation = "start_service"
        fingerprint = _compute_request_fingerprint(
            {"session_id": str(session_id), "counter_id": str(counter_id)}
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        # Non-locking peek so Counter lock precedes QueueSession lock (deadlock-free DAG).
        peek_row = (
            await self.session.execute(
                select(QueueSession.service_id, QueueSession.active_counter_id).where(
                    QueueSession.id == session_id
                )
            )
        ).one_or_none()
        if peek_row is None:
            raise ResourceNotFoundError("QueueSession", str(session_id))
        peek_service_id, peek_reserved_counter = peek_row

        service, location = await self._load_service_and_location(peek_service_id)
        self._check_restricted_env_visibility(location, service, allow_drain=True)

        effective_counter_id = counter_id if counter_id is not None else peek_reserved_counter
        is_sim_fixture = is_simulation_bypass_allowed(location, service)
        if effective_counter_id is not None:
            await self._lock_and_validate_counter(
                effective_counter_id, peek_service_id, exclude_session_id=session_id
            )
        elif not is_sim_fixture:
            raise OperationNotPermittedError(
                "A valid counter assignment is required to start live service."
            )

        queue_session = await self.get_queue_session(session_id, for_update=True)

        # Legacy unattributed unit-test idempotency fallback
        if idempotency_key and actor_user_id is None:
            existing_event = (
                await self.session.execute(
                    select(QueueEvent).where(QueueEvent.idempotency_key == idempotency_key)
                )
            ).scalar_one_or_none()
            if existing_event:
                if (
                    existing_event.event_type == QueueEventType.SERVICE_STARTED
                    and existing_event.queue_session_id == session_id
                ):
                    return queue_session
                raise DuplicateIdempotencyKeyError(idempotency_key)

        prev_status = queue_session.status
        if prev_status == QueueSessionStatus.CALLED:
            # Must honor reserved counter when present
            if (
                queue_session.active_counter_id is not None
                and effective_counter_id is not None
                and queue_session.active_counter_id != effective_counter_id
            ):
                raise OperationNotPermittedError(
                    "Forbidden: Session is reserved at a different counter."
                )
            effective_counter_id = queue_session.active_counter_id or effective_counter_id
        elif prev_status == QueueSessionStatus.WAITING:
            # Strict rule: direct WAITING -> IN_SERVICE allowed ONLY for dev/test simulated compat
            if not (allow_legacy_waiting_start and is_sim_fixture):
                raise InvalidStateTransitionError(prev_status, QueueSessionStatus.IN_SERVICE)
        else:
            raise InvalidStateTransitionError(prev_status, QueueSessionStatus.IN_SERVICE)

        existing_ss = (
            await self.session.execute(
                select(ServiceSession)
                .where(
                    ServiceSession.queue_session_id == session_id,
                    ServiceSession.completed_at.is_(None),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if existing_ss:
            raise DomainError(f"Queue session {session_id} already has an active service session")

        now = datetime.now(UTC)
        queue_session.status = QueueSessionStatus.IN_SERVICE
        queue_session.service_started_at = now
        queue_session.active_counter_id = effective_counter_id

        self.session.add(
            ServiceSession(
                queue_session_id=queue_session.id,
                service_id=queue_session.service_id,
                counter_id=effective_counter_id,
                started_at=now,
            )
        )
        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.SERVICE_STARTED,
            event_time=now,
            previous_status=prev_status,
            new_status=QueueSessionStatus.IN_SERVICE.value,
            actor_user_id=actor_user_id,
            counter_id=effective_counter_id,
            idempotency_key=idempotency_key,
            metadata={
                "counter_id": str(effective_counter_id) if effective_counter_id else None,
                "legacy_direct_start": prev_status == QueueSessionStatus.WAITING,
            },
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def complete_service(
        self,
        session_id: uuid.UUID,
        idempotency_key: str | None = None,
        actor_user_id: uuid.UUID | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Transitions IN_SERVICE -> COMPLETED using actual IN_SERVICE start time for duration."""
        operation = "complete_service"
        fingerprint = _compute_request_fingerprint({"session_id": str(session_id)})

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        queue_session = await self.get_queue_session(session_id, for_update=True)
        service, location = await self._load_service_and_location(queue_session.service_id)
        self._check_restricted_env_visibility(location, service, allow_drain=True)

        if idempotency_key and actor_user_id is None:
            existing_event = (
                await self.session.execute(
                    select(QueueEvent).where(QueueEvent.idempotency_key == idempotency_key)
                )
            ).scalar_one_or_none()
            if existing_event:
                if (
                    existing_event.event_type == QueueEventType.SERVICE_COMPLETED
                    and existing_event.queue_session_id == session_id
                ):
                    return queue_session
                raise DuplicateIdempotencyKeyError(idempotency_key)

        if queue_session.status != QueueSessionStatus.IN_SERVICE:
            raise InvalidStateTransitionError(queue_session.status, QueueSessionStatus.COMPLETED)

        now = datetime.now(UTC)
        prev_counter_id = queue_session.active_counter_id
        queue_session.status = QueueSessionStatus.COMPLETED
        queue_session.completed_at = now
        queue_session.active_counter_id = None

        active_service_session = (
            await self.session.execute(
                select(ServiceSession)
                .where(
                    ServiceSession.queue_session_id == session_id,
                    ServiceSession.completed_at.is_(None),
                )
                .order_by(ServiceSession.started_at.desc())
                .with_for_update()
                .limit(1)
            )
        ).scalar_one_or_none()
        if active_service_session:
            active_service_session.completed_at = now
            duration = int((now - active_service_session.started_at).total_seconds())
            active_service_session.duration_seconds = max(0, duration)
            prev_counter_id = prev_counter_id or active_service_session.counter_id

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.SERVICE_COMPLETED,
            event_time=now,
            previous_status=QueueSessionStatus.IN_SERVICE.value,
            new_status=QueueSessionStatus.COMPLETED.value,
            actor_user_id=actor_user_id,
            counter_id=prev_counter_id,
            idempotency_key=idempotency_key,
            metadata={
                "completed_at": now.isoformat(),
                "duration_seconds": active_service_session.duration_seconds
                if active_service_session
                else None,
            },
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def cancel_queue_session(
        self,
        session_id: uuid.UUID,
        reason: str | None = None,
        reason_code: str | None = None,
        idempotency_key: str | None = None,
        actor_user_id: uuid.UUID | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Transitions WAITING or CALLED -> CANCELLED atomically, freeing any counter hold."""
        operation = "cancel_queue_session"
        fingerprint = _compute_request_fingerprint(
            {"session_id": str(session_id), "reason": reason, "reason_code": reason_code}
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        queue_session = await self.get_queue_session(session_id, for_update=True)
        service, location = await self._load_service_and_location(queue_session.service_id)
        self._check_restricted_env_visibility(location, service, allow_drain=True)

        if idempotency_key and actor_user_id is None:
            existing_event = (
                await self.session.execute(
                    select(QueueEvent).where(QueueEvent.idempotency_key == idempotency_key)
                )
            ).scalar_one_or_none()
            if existing_event:
                if (
                    existing_event.event_type == QueueEventType.CANCELLED
                    and existing_event.queue_session_id == session_id
                ):
                    return queue_session
                raise DuplicateIdempotencyKeyError(idempotency_key)

        prev_status = queue_session.status
        if prev_status not in (QueueSessionStatus.WAITING, QueueSessionStatus.CALLED):
            raise InvalidStateTransitionError(prev_status, QueueSessionStatus.CANCELLED)

        prev_counter_id = queue_session.active_counter_id
        now = datetime.now(UTC)
        queue_session.status = QueueSessionStatus.CANCELLED
        queue_session.cancelled_at = now
        queue_session.active_counter_id = None

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.CANCELLED,
            event_time=now,
            previous_status=prev_status,
            new_status=QueueSessionStatus.CANCELLED.value,
            actor_user_id=actor_user_id,
            counter_id=prev_counter_id,
            reason_code=reason_code,
            idempotency_key=idempotency_key,
            metadata={"reason": reason} if reason else {},
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def mark_no_show(
        self,
        session_id: uuid.UUID,
        *,
        reason: str | None = None,
        reason_code: str = "participant_absent",
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Explicit operator-confirmed transition CALLED -> NO_SHOW (never auto-timer)."""
        operation = "mark_no_show"
        fingerprint = _compute_request_fingerprint(
            {"session_id": str(session_id), "reason": reason, "reason_code": reason_code}
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        queue_session = await self.get_queue_session(session_id, for_update=True)
        service, location = await self._load_service_and_location(queue_session.service_id)
        self._check_restricted_env_visibility(location, service, allow_drain=True)

        if queue_session.status != QueueSessionStatus.CALLED:
            raise InvalidStateTransitionError(queue_session.status, QueueSessionStatus.NO_SHOW)

        prev_counter_id = queue_session.active_counter_id
        now = datetime.now(UTC)
        queue_session.status = QueueSessionStatus.NO_SHOW
        queue_session.no_show_at = now
        queue_session.active_counter_id = None

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.NO_SHOW,
            event_time=now,
            previous_status=QueueSessionStatus.CALLED.value,
            new_status=QueueSessionStatus.NO_SHOW.value,
            actor_user_id=actor_user_id,
            counter_id=prev_counter_id,
            reason_code=reason_code,
            idempotency_key=idempotency_key,
            metadata={"reason": reason} if reason else {},
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise

    async def handoff_session(
        self,
        session_id: uuid.UUID,
        *,
        destination_counter_id: uuid.UUID,
        reason: str | None = None,
        reason_code: str = "operational_handoff",
        actor_user_id: uuid.UUID | None = None,
        idempotency_key: str | None = None,
        replay_holder: dict[str, Any] | None = None,
    ) -> QueueSession:
        """Atomically hands off an interrupted CALLED/IN_SERVICE session to another counter.

        Invariants preserved:
        - Locks all involved counters in deterministic ascending UUID order (deadlock-free).
        - Leaves token_code, issued_date, checked_in_at, user_uuid, status, service_started_at,
          and the existing ServiceSession row untouched (no duplicate completed count).
        - Emits immutable QueueEvent(SESSION_HANDED_OFF) with full counter and actor metadata.
        """
        operation = "handoff_session"
        fingerprint = _compute_request_fingerprint(
            {
                "session_id": str(session_id),
                "destination_counter_id": str(destination_counter_id),
                "reason_code": reason_code,
                "reason": reason,
            }
        )

        replay = await self._check_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
        )
        if replay is not None:
            if replay_holder is not None:
                replay_holder["snapshot"] = replay
            return await self.get_queue_session(uuid.UUID(replay["id"]))

        # Non-locking peek for service_id and source counter so canonical lock order holds:
        # Location(FOR SHARE) -> Counter(ORDER BY id ASC FOR UPDATE) -> QueueSession(FOR UPDATE)
        peek_row = (
            await self.session.execute(
                select(QueueSession.service_id, QueueSession.active_counter_id).where(
                    QueueSession.id == session_id
                )
            )
        ).one_or_none()
        if peek_row is None:
            raise ResourceNotFoundError("QueueSession", str(session_id))
        peek_service_id, peek_source_counter_id = peek_row

        if peek_source_counter_id == destination_counter_id:
            raise DomainError("Destination counter must differ from the current active counter.")

        service, location = await self._load_service_and_location(
            peek_service_id, lock_location_for_share=True
        )
        self._check_restricted_env_visibility(location, service, allow_drain=True)

        counter_ids = sorted(
            {cid for cid in (peek_source_counter_id, destination_counter_id) if cid is not None},
            key=lambda u: str(u),
        )
        locked_rows = list(
            (
                await self.session.execute(
                    select(Counter)
                    .where(Counter.id.in_(counter_ids))
                    .order_by(Counter.id.asc())
                    .with_for_update(key_share=True)
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )
        locked_counters = {c.id: c for c in locked_rows}
        dest_counter = locked_counters.get(destination_counter_id)
        if dest_counter is None:
            raise ResourceNotFoundError("Counter", str(destination_counter_id))
        if dest_counter.service_id != service.id:
            raise OperationNotPermittedError(
                "Destination counter must belong to the same service and facility."
            )
        if dest_counter.status != CounterStatus.ACTIVE:
            raise ConflictError(
                f"Destination counter '{dest_counter.name}' is not active "
                f"(current status: {dest_counter.status})."
            )

        queue_session = await self.get_queue_session(session_id, for_update=True)
        if queue_session.status not in (QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE):
            raise ConflictError(
                f"Only CALLED or IN_SERVICE sessions can be handed off "
                f"(current status: {queue_session.status})."
            )
        if queue_session.active_counter_id != peek_source_counter_id:
            raise ConflictError(
                "Session counter assignment changed concurrently; please refresh and retry."
            )

        dest_occupant_id = (
            await self.session.execute(
                select(QueueSession.id)
                .where(
                    QueueSession.active_counter_id == destination_counter_id,
                    QueueSession.status.in_(
                        (QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)
                    ),
                    QueueSession.id != session_id,
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if dest_occupant_id is not None:
            raise ConflictError(f"Destination counter '{dest_counter.name}' is already occupied.")

        # Read-only operator attribution for audit record (no extra locks required).
        prev_operator_user_id: uuid.UUID | None = None
        new_operator_user_id: uuid.UUID | None = None
        ca_rows = (
            await self.session.execute(
                select(CounterAssignment.counter_id, CounterAssignment.user_id).where(
                    CounterAssignment.counter_id.in_(counter_ids),
                    CounterAssignment.released_at.is_(None),
                )
            )
        ).all()
        for cid, uid in ca_rows:
            if cid == peek_source_counter_id:
                prev_operator_user_id = uid
            elif cid == destination_counter_id:
                new_operator_user_id = uid

        now = datetime.now(UTC)
        queue_session.active_counter_id = destination_counter_id

        self._record_event(
            queue_session=queue_session,
            location_id=location.id,
            event_type=QueueEventType.SESSION_HANDED_OFF,
            event_time=now,
            previous_status=queue_session.status,
            new_status=queue_session.status,
            actor_user_id=actor_user_id,
            counter_id=destination_counter_id,
            reason_code=reason_code,
            idempotency_key=idempotency_key,
            metadata={
                "source_counter_id": str(peek_source_counter_id)
                if peek_source_counter_id
                else None,
                "destination_counter_id": str(destination_counter_id),
                "previous_operator_user_id": str(prev_operator_user_id)
                if prev_operator_user_id
                else None,
                "new_operator_user_id": str(new_operator_user_id) if new_operator_user_id else None,
                "token_code": queue_session.token_code,
                "reason": reason,
            },
        )
        await self._store_scoped_idempotency(
            actor_user_id=actor_user_id,
            operation=operation,
            resource_id=session_id,
            idempotency_key=idempotency_key,
            fingerprint=fingerprint,
            queue_session=queue_session,
        )

        try:
            await self.session.commit()
            await self.session.refresh(queue_session)
            return queue_session
        except IntegrityError as exc:
            replay = await self._handle_commit_integrity_error(
                exc,
                actor_user_id=actor_user_id,
                operation=operation,
                resource_id=session_id,
                idempotency_key=idempotency_key,
                fingerprint=fingerprint,
            )
            if replay is not None:
                if replay_holder is not None:
                    replay_holder["snapshot"] = replay
                return await self.get_queue_session(uuid.UUID(replay["id"]))
            raise
