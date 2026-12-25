"""Facility-scoped counter lifecycle, service availability, and settings service (Phase 2D)."""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import CounterStatus, QueueSessionStatus
from app.domain.exceptions import (
    ConflictError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)
from app.domain.models import (
    Counter,
    CounterAssignment,
    DirectoryAuditLog,
    Location,
    QueueSession,
    Service,
    ServiceSession,
    User,
)
from app.schemas.operations import (
    CounterStatusUpdateRequest,
    CounterUpdateRequest,
    FacilityOperationalSettingsResponse,
    FacilityOperationalSettingsUpdate,
    ServiceAvailabilityUpdateRequest,
    ServiceOperationalSettingsUpdate,
    serialize_operating_hours,
)
from app.services.access_scope_service import AccessScopeService

ALLOWED_COUNTER_TRANSITIONS: dict[CounterStatus, frozenset[CounterStatus]] = {
    CounterStatus.ACTIVE: frozenset(
        {CounterStatus.PAUSED, CounterStatus.MAINTENANCE, CounterStatus.INACTIVE}
    ),
    CounterStatus.PAUSED: frozenset(
        {CounterStatus.ACTIVE, CounterStatus.MAINTENANCE, CounterStatus.INACTIVE}
    ),
    CounterStatus.MAINTENANCE: frozenset(
        {CounterStatus.ACTIVE, CounterStatus.PAUSED, CounterStatus.INACTIVE}
    ),
    CounterStatus.INACTIVE: frozenset({CounterStatus.ACTIVE, CounterStatus.MAINTENANCE}),
}


class OperationsService:
    """Transactional operational controls strictly isolated from directory governance."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.access = AccessScopeService(session)

    async def _record_audit(
        self,
        *,
        actor_user_id: uuid.UUID,
        entity_type: str,
        entity_id: uuid.UUID,
        action: str,
        changes: dict[str, Any],
        note: str | None = None,
    ) -> None:
        self.session.add(
            DirectoryAuditLog(
                actor_user_id=actor_user_id,
                entity_type=entity_type,
                entity_id=entity_id,
                action=action,
                changes=changes,
                note=note,
            )
        )

    async def _is_counter_occupied(self, counter_id: uuid.UUID) -> bool:
        qs_id = (
            await self.session.execute(
                select(QueueSession.id)
                .where(
                    QueueSession.active_counter_id == counter_id,
                    QueueSession.status.in_(
                        (QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)
                    ),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if qs_id is not None:
            return True
        ss_id = (
            await self.session.execute(
                select(ServiceSession.id)
                .where(
                    ServiceSession.counter_id == counter_id,
                    ServiceSession.completed_at.is_(None),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        return ss_id is not None

    # ------------------------------------------------------------------
    # Counter lifecycle (ADMIN or FACILITY_MANAGER of owning facility)
    # ------------------------------------------------------------------
    async def update_counter_status(
        self,
        *,
        counter_id: uuid.UUID,
        data: CounterStatusUpdateRequest,
        actor: User,
    ) -> Counter:
        # Non-locking peek for service_id to satisfy authorization and canonical lock order.
        peek_service_id = (
            await self.session.execute(select(Counter.service_id).where(Counter.id == counter_id))
        ).scalar_one_or_none()
        if peek_service_id is None:
            raise ResourceNotFoundError("Counter", str(counter_id))

        await self.access.require_service_access(
            actor, peek_service_id, require_manager=True, lock_for_mutation=True
        )

        # Lock Location FOR SHARE -> Counter FOR UPDATE
        svc = (
            await self.session.execute(select(Service).where(Service.id == peek_service_id))
        ).scalar_one()
        await self.session.execute(
            select(Location.id).where(Location.id == svc.location_id).with_for_update(read=True)
        )
        counter = (
            await self.session.execute(
                select(Counter)
                .where(Counter.id == counter_id)
                .with_for_update(key_share=True)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if counter is None:
            raise ResourceNotFoundError("Counter", str(counter_id))

        prev_status = CounterStatus(counter.status)
        if data.status == prev_status:
            return counter

        allowed = ALLOWED_COUNTER_TRANSITIONS.get(prev_status, frozenset())
        if data.status not in allowed:
            raise ConflictError(
                f"Invalid counter status transition from '{prev_status.value}' to "
                f"'{data.status.value}'."
            )

        # Maintenance/retirement require an empty counter so active citizens are never orphaned.
        if data.status in (CounterStatus.MAINTENANCE, CounterStatus.INACTIVE):
            if await self._is_counter_occupied(counter.id):
                raise ConflictError(
                    f"Cannot move counter '{counter.name}' to '{data.status.value}' while it "
                    "has a CALLED or IN_SERVICE session. Complete, cancel, or hand off first."
                )

        counter.status = data.status.value
        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="counter",
            entity_id=counter.id,
            action="counter.status_updated",
            changes={
                "location_id": str(svc.location_id),
                "service_id": str(counter.service_id),
                "previous_status": prev_status.value,
                "new_status": data.status.value,
                "reason": data.reason,
            },
            note=data.reason,
        )
        await self.session.commit()
        await self.session.refresh(counter)
        return counter

    async def update_counter(
        self,
        *,
        counter_id: uuid.UUID,
        data: CounterUpdateRequest,
        actor: User,
    ) -> Counter:
        peek_service_id = (
            await self.session.execute(select(Counter.service_id).where(Counter.id == counter_id))
        ).scalar_one_or_none()
        if peek_service_id is None:
            raise ResourceNotFoundError("Counter", str(counter_id))

        await self.access.require_service_access(
            actor, peek_service_id, require_manager=True, lock_for_mutation=True
        )
        current_svc = (
            await self.session.execute(select(Service).where(Service.id == peek_service_id))
        ).scalar_one()

        await self.session.execute(
            select(Location.id)
            .where(Location.id == current_svc.location_id)
            .with_for_update(read=True)
        )
        counter = (
            await self.session.execute(
                select(Counter)
                .where(Counter.id == counter_id)
                .with_for_update(key_share=True)
                .execution_options(populate_existing=True)
            )
        ).scalar_one()

        changes: dict[str, Any] = {"location_id": str(current_svc.location_id)}

        if data.service_id is not None and data.service_id != counter.service_id:
            target_svc = (
                await self.session.execute(select(Service).where(Service.id == data.service_id))
            ).scalar_one_or_none()
            if target_svc is None:
                raise ResourceNotFoundError("Service", str(data.service_id))
            if target_svc.location_id != current_svc.location_id:
                raise OperationNotPermittedError(
                    "Forbidden: Counters cannot be moved to a service in another facility."
                )
            if await self._is_counter_occupied(counter.id):
                raise ConflictError(
                    f"Cannot move occupied counter '{counter.name}' to another service. "
                    "Complete, cancel, or hand off active sessions first."
                )
            active_assignment = (
                await self.session.execute(
                    select(CounterAssignment.id)
                    .where(
                        CounterAssignment.counter_id == counter.id,
                        CounterAssignment.released_at.is_(None),
                    )
                    .limit(1)
                )
            ).scalar_one_or_none()
            if active_assignment is not None:
                raise ConflictError(
                    "Release the active operator assignment before moving this counter to "
                    "another service."
                )
            changes["previous_service_id"] = str(counter.service_id)
            changes["new_service_id"] = str(target_svc.id)
            counter.service_id = target_svc.id

        if data.name is not None and data.name != counter.name:
            changes["previous_name"] = counter.name
            changes["new_name"] = data.name
            counter.name = data.name

        if len(changes) > 1:
            await self._record_audit(
                actor_user_id=actor.id,
                entity_type="counter",
                entity_id=counter.id,
                action="counter.updated",
                changes=changes,
                note=data.reason,
            )
            await self.session.commit()
            await self.session.refresh(counter)
        return counter

    # ------------------------------------------------------------------
    # Service operational availability (strictly separate from directory governance)
    # ------------------------------------------------------------------
    async def update_service_availability(
        self,
        *,
        service_id: uuid.UUID,
        data: ServiceAvailabilityUpdateRequest,
        actor: User,
    ) -> Service:
        await self.access.require_service_access(
            actor, service_id, require_manager=True, lock_for_mutation=True
        )
        svc = (
            await self.session.execute(
                select(Service)
                .where(Service.id == service_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if svc is None:
            raise ResourceNotFoundError("Service", str(service_id))

        prev = svc.availability_status
        new_val = data.availability_status.value
        if prev == new_val:
            return svc

        svc.availability_status = new_val
        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="service",
            entity_id=svc.id,
            action="service.availability_updated",
            changes={
                "location_id": str(svc.location_id),
                "previous_availability_status": prev,
                "new_availability_status": new_val,
                "reason": data.reason,
            },
            note=data.reason,
        )
        await self.session.commit()
        await self.session.refresh(svc)
        return svc

    # ------------------------------------------------------------------
    # Minimal facility & service operational settings
    # ------------------------------------------------------------------
    async def get_facility_settings(
        self, *, facility_id: uuid.UUID, actor: User
    ) -> FacilityOperationalSettingsResponse:
        await self.access.require_facility_manager(actor, facility_id)
        location = (
            await self.session.execute(select(Location).where(Location.id == facility_id))
        ).scalar_one_or_none()
        if location is None:
            raise ResourceNotFoundError("Location", str(facility_id))
        return FacilityOperationalSettingsResponse(
            facility_id=location.id,
            timezone=location.timezone,
            advisory_no_show_minutes=location.advisory_no_show_minutes,
            operating_hours=location.operating_hours,
            operational_support_contact=location.operational_support_contact,
        )

    async def update_facility_settings(
        self,
        *,
        facility_id: uuid.UUID,
        data: FacilityOperationalSettingsUpdate,
        actor: User,
    ) -> FacilityOperationalSettingsResponse:
        await self.access.require_facility_manager(actor, facility_id)
        location = (
            await self.session.execute(
                select(Location)
                .where(Location.id == facility_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if location is None:
            raise ResourceNotFoundError("Location", str(facility_id))

        fields_set = data.model_fields_set
        changes: dict[str, Any] = {}
        if "timezone" in fields_set and data.timezone is not None:
            changes["timezone"] = {"old": location.timezone, "new": data.timezone}
            location.timezone = data.timezone
        if "advisory_no_show_minutes" in fields_set:
            changes["advisory_no_show_minutes"] = {
                "old": location.advisory_no_show_minutes,
                "new": data.advisory_no_show_minutes,
            }
            location.advisory_no_show_minutes = data.advisory_no_show_minutes
        if "operating_hours" in fields_set:
            serialized = serialize_operating_hours(data.operating_hours)
            changes["operating_hours"] = {"old": location.operating_hours, "new": serialized}
            location.operating_hours = serialized
        if "operational_support_contact" in fields_set:
            changes["operational_support_contact"] = {
                "old": location.operational_support_contact,
                "new": data.operational_support_contact,
            }
            location.operational_support_contact = data.operational_support_contact

        if changes:
            await self._record_audit(
                actor_user_id=actor.id,
                entity_type="operational_settings",
                entity_id=location.id,
                action="operational_settings.facility_updated",
                changes=changes,
            )
            await self.session.commit()
            await self.session.refresh(location)

        return FacilityOperationalSettingsResponse(
            facility_id=location.id,
            timezone=location.timezone,
            advisory_no_show_minutes=location.advisory_no_show_minutes,
            operating_hours=location.operating_hours,
            operational_support_contact=location.operational_support_contact,
        )

    async def update_service_settings(
        self,
        *,
        service_id: uuid.UUID,
        data: ServiceOperationalSettingsUpdate,
        actor: User,
    ) -> Service:
        await self.access.require_service_access(
            actor, service_id, require_manager=True, lock_for_mutation=True
        )
        svc = (
            await self.session.execute(
                select(Service)
                .where(Service.id == service_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if svc is None:
            raise ResourceNotFoundError("Service", str(service_id))

        if "token_prefix" in data.model_fields_set and data.token_prefix != svc.token_prefix:
            prev_prefix = svc.token_prefix
            svc.token_prefix = data.token_prefix
            await self._record_audit(
                actor_user_id=actor.id,
                entity_type="operational_settings",
                entity_id=svc.id,
                action="operational_settings.service_prefix_updated",
                changes={
                    "location_id": str(svc.location_id),
                    "previous_token_prefix": prev_prefix,
                    "new_token_prefix": svc.token_prefix,
                    "applies_to": "future_tokens_only",
                },
            )
            await self.session.commit()
            await self.session.refresh(svc)
        return svc
