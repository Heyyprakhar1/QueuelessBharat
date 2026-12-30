"""Facility-scoped counter lifecycle, service availability, and settings service (Phase 2D)."""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import (
    CounterStatus,
    FacilityRole,
    PartnershipStatus,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    UserRole,
)
from app.domain.exceptions import (
    ConflictError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)
from app.domain.models import (
    Counter,
    CounterAssignment,
    DirectoryAuditLog,
    FacilityMembership,
    Location,
    QueueSession,
    Service,
    ServiceSession,
    User,
)
from app.schemas.operations import (
    AdminFacilityOptionSummary,
    AttentionNotice,
    AuthorizedFacilityMembershipSummary,
    CounterActiveSessionSummary,
    CounterAssignedOperatorSummary,
    CounterStatusUpdateRequest,
    CounterUpdateRequest,
    FacilityCounterSummaryItem,
    FacilityOperationalSettingsResponse,
    FacilityOperationalSettingsUpdate,
    FacilityOperationalSummaryResponse,
    FacilityServiceSummaryItem,
    FacilitySummaryFacilityInfo,
    OperatorLegacyServiceSummary,
    OperatorScopeResponse,
    ReadinessSummary,
    ScopedCounterAssignmentSummary,
    ServiceAvailabilityUpdateRequest,
    ServiceOperationalSettingsUpdate,
    serialize_operating_hours,
)
from app.schemas.partnerships import PartnershipReadinessResponse
from app.services.access_scope_service import AccessScopeService
from app.services.directory_service import is_live_queue_eligible
from app.services.partnership_service import PartnershipService
from app.services.provenance import is_fully_simulated_fixture, is_simulated_environment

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

    # ------------------------------------------------------------------
    # Phase 2E scoped read helpers (strictly DB-authoritative)
    # ------------------------------------------------------------------
    async def _require_facility_read_scope(
        self, actor: User, facility_id: uuid.UUID
    ) -> tuple[Location, str, bool, uuid.UUID | None, bool]:
        """Returns (location, caller_role, can_manage, scoped_service_id, used_legacy_sim)."""
        if not actor.is_active:
            raise OperationNotPermittedError("Forbidden: User account is inactive.")

        location = (
            await self.session.execute(select(Location).where(Location.id == facility_id))
        ).scalar_one_or_none()
        if location is None:
            raise ResourceNotFoundError("Location", str(facility_id))

        if actor.role == UserRole.ADMIN:
            return location, UserRole.ADMIN.value, True, None, False

        if actor.role != UserRole.OPERATOR:
            raise OperationNotPermittedError("Forbidden: Staff credentials required.")

        membership = (
            await self.session.execute(
                select(FacilityMembership).where(
                    FacilityMembership.user_id == actor.id,
                    FacilityMembership.location_id == facility_id,
                )
            )
        ).scalar_one_or_none()

        if membership is not None:
            if not membership.is_active or membership.revoked_at is not None:
                raise OperationNotPermittedError(
                    "Forbidden: Facility membership is inactive or revoked."
                )
            if membership.facility_role == FacilityRole.FACILITY_MANAGER:
                return location, FacilityRole.FACILITY_MANAGER.value, True, None, False
            return (
                location,
                FacilityRole.OPERATOR.value,
                False,
                membership.assigned_service_id,
                False,
            )

        # Strict dev/test simulated fallback ONLY when NO membership row exists for user+facility.
        if is_simulated_environment() and actor.assigned_service_id is not None:
            any_membership = (
                await self.session.execute(
                    select(FacilityMembership.id)
                    .where(FacilityMembership.user_id == actor.id)
                    .limit(1)
                )
            ).scalar_one_or_none()
            if any_membership is None:
                svc = (
                    await self.session.execute(
                        select(Service).where(
                            Service.id == actor.assigned_service_id,
                            Service.location_id == facility_id,
                        )
                    )
                ).scalar_one_or_none()
                if svc is not None and is_fully_simulated_fixture(location, svc):
                    return location, FacilityRole.OPERATOR.value, False, svc.id, True

        raise OperationNotPermittedError(
            "Forbidden: Active facility membership is required to access this facility."
        )

    async def get_operator_scope(self, *, actor: User) -> OperatorScopeResponse:
        """Resolves authenticated user's authoritative facility memberships & role scope."""
        if not actor.is_active:
            raise OperationNotPermittedError("Forbidden: User account is inactive.")

        is_admin = actor.role == UserRole.ADMIN
        memberships_out: list[AuthorizedFacilityMembershipSummary] = []

        if actor.role in (UserRole.OPERATOR, UserRole.ADMIN):
            rows = (
                await self.session.execute(
                    select(FacilityMembership, Location, Service.name)
                    .join(Location, FacilityMembership.location_id == Location.id)
                    .outerjoin(Service, FacilityMembership.assigned_service_id == Service.id)
                    .where(
                        FacilityMembership.user_id == actor.id,
                        FacilityMembership.is_active.is_(True),
                        FacilityMembership.revoked_at.is_(None),
                    )
                    .order_by(FacilityMembership.created_at.asc(), FacilityMembership.id.asc())
                )
            ).all()

            membership_ids = [r[0].id for r in rows]
            ca_map: dict[uuid.UUID, ScopedCounterAssignmentSummary] = {}
            if membership_ids:
                ca_rows = (
                    await self.session.execute(
                        select(CounterAssignment, Counter)
                        .join(Counter, CounterAssignment.counter_id == Counter.id)
                        .where(
                            CounterAssignment.facility_membership_id.in_(membership_ids),
                            CounterAssignment.released_at.is_(None),
                        )
                    )
                ).all()
                for ca, counter in ca_rows:
                    ca_map[ca.facility_membership_id] = ScopedCounterAssignmentSummary(
                        assignment_id=ca.id,
                        counter_id=counter.id,
                        counter_name=counter.name,
                        counter_status=counter.status,
                        service_id=counter.service_id,
                    )

            for m, loc, svc_name in rows:
                memberships_out.append(
                    AuthorizedFacilityMembershipSummary(
                        membership_id=m.id,
                        facility_id=loc.id,
                        facility_name=loc.name,
                        facility_slug=loc.slug,
                        city=loc.city,
                        state=loc.state,
                        timezone=loc.timezone,
                        partnership_status=loc.partnership_status,
                        verification_status=loc.verification_status,
                        publication_status=loc.publication_status,
                        data_provenance=loc.data_provenance,
                        is_live_queue_eligible=is_live_queue_eligible(loc),
                        facility_role=m.facility_role,
                        assigned_service_id=m.assigned_service_id,
                        assigned_service_name=svc_name,
                        active_counter_assignment=ca_map.get(m.id),
                    )
                )

        legacy_sim: OperatorLegacyServiceSummary | None = None
        if (
            actor.role == UserRole.OPERATOR
            and not memberships_out
            and is_simulated_environment()
            and actor.assigned_service_id is not None
        ):
            # Ensure no revoked/inactive membership exists for this operator
            any_membership = (
                await self.session.execute(
                    select(FacilityMembership.id)
                    .where(FacilityMembership.user_id == actor.id)
                    .limit(1)
                )
            ).scalar_one_or_none()
            if any_membership is None:
                row = (
                    await self.session.execute(
                        select(Service, Location)
                        .join(Location, Service.location_id == Location.id)
                        .where(Service.id == actor.assigned_service_id)
                    )
                ).one_or_none()
                if row is not None and is_fully_simulated_fixture(row[1], row[0]):
                    svc, loc = row
                    legacy_sim = OperatorLegacyServiceSummary(
                        service_id=svc.id,
                        service_name=svc.name,
                        facility_id=loc.id,
                        facility_name=loc.name,
                        city=loc.city,
                        state=loc.state,
                        timezone=loc.timezone,
                        data_provenance=loc.data_provenance,
                    )

        admin_facilities: list[AdminFacilityOptionSummary] = []
        if is_admin:
            fac_rows = (
                await self.session.execute(
                    select(Location)
                    .order_by(Location.is_archived.asc(), Location.name.asc(), Location.id.asc())
                    .limit(200)
                )
            ).scalars()
            for loc in fac_rows.all():
                admin_facilities.append(
                    AdminFacilityOptionSummary(
                        facility_id=loc.id,
                        facility_name=loc.name,
                        facility_slug=loc.slug,
                        city=loc.city,
                        state=loc.state,
                        partnership_status=loc.partnership_status,
                        data_provenance=loc.data_provenance,
                        is_archived=loc.is_archived,
                    )
                )

        return OperatorScopeResponse(
            user_id=actor.id,
            global_role=str(actor.role),
            is_admin=is_admin,
            memberships=memberships_out,
            legacy_simulated_service=legacy_sim,
            admin_facilities=admin_facilities,
        )

    async def get_facility_summary(
        self, *, facility_id: uuid.UUID, actor: User
    ) -> FacilityOperationalSummaryResponse:
        """Returns verified backend-derived summary metrics scoped strictly to caller's access."""
        (
            location,
            caller_role,
            can_manage,
            scoped_service_id,
            _used_legacy,
        ) = await self._require_facility_read_scope(actor, facility_id)

        svc_stmt = select(Service).where(Service.location_id == facility_id)
        if not can_manage:
            if scoped_service_id is None:
                svc_stmt = svc_stmt.where(Service.id.is_(None))
            else:
                svc_stmt = svc_stmt.where(Service.id == scoped_service_id)
        services = list((await self.session.execute(svc_stmt)).scalars().all())
        service_ids = [s.id for s in services]

        services_available = sum(
            1 for s in services if s.availability_status == ServiceAvailabilityStatus.AVAILABLE
        )
        services_paused = sum(
            1
            for s in services
            if s.availability_status
            in (
                ServiceAvailabilityStatus.PAUSED,
                ServiceAvailabilityStatus.TEMPORARILY_UNAVAILABLE,
                ServiceAvailabilityStatus.DISCONTINUED,
            )
        )

        counters_total = 0
        counters_active = 0
        counters_staffed = 0
        counters_paused = 0
        counters_maintenance = 0
        counters_inactive = 0
        waiting_count = 0
        called_count = 0
        in_service_count = 0

        if service_ids:
            counter_rows = (
                await self.session.execute(
                    select(Counter.status, func.count(Counter.id))
                    .where(Counter.service_id.in_(service_ids))
                    .group_by(Counter.status)
                )
            ).all()
            for st, cnt in counter_rows:
                c = int(cnt)
                counters_total += c
                if st == CounterStatus.ACTIVE:
                    counters_active += c
                elif st == CounterStatus.PAUSED:
                    counters_paused += c
                elif st == CounterStatus.MAINTENANCE:
                    counters_maintenance += c
                elif st == CounterStatus.INACTIVE:
                    counters_inactive += c

            counters_staffed = int(
                (
                    await self.session.execute(
                        select(func.count(func.distinct(Counter.id)))
                        .join(
                            CounterAssignment,
                            CounterAssignment.counter_id == Counter.id,
                        )
                        .join(
                            FacilityMembership,
                            CounterAssignment.facility_membership_id == FacilityMembership.id,
                        )
                        .where(
                            Counter.service_id.in_(service_ids),
                            Counter.status == CounterStatus.ACTIVE,
                            CounterAssignment.released_at.is_(None),
                            FacilityMembership.is_active.is_(True),
                            FacilityMembership.revoked_at.is_(None),
                        )
                    )
                ).scalar_one()
            )

            qs_rows = (
                await self.session.execute(
                    select(QueueSession.status, func.count(QueueSession.id))
                    .where(
                        QueueSession.service_id.in_(service_ids),
                        QueueSession.status.in_(
                            (
                                QueueSessionStatus.WAITING,
                                QueueSessionStatus.CALLED,
                                QueueSessionStatus.IN_SERVICE,
                            )
                        ),
                    )
                    .group_by(QueueSession.status)
                )
            ).all()
            for st, cnt in qs_rows:
                c = int(cnt)
                if st == QueueSessionStatus.WAITING:
                    waiting_count += c
                elif st == QueueSessionStatus.CALLED:
                    called_count += c
                elif st == QueueSessionStatus.IN_SERVICE:
                    in_service_count += c

        active_staff_count: int | None = None
        readiness_summary: ReadinessSummary | None = None
        if can_manage:
            active_staff_count = int(
                (
                    await self.session.execute(
                        select(func.count(FacilityMembership.id)).where(
                            FacilityMembership.location_id == facility_id,
                            FacilityMembership.is_active.is_(True),
                            FacilityMembership.revoked_at.is_(None),
                        )
                    )
                ).scalar_one()
            )
            p_svc = PartnershipService(self.session)
            readiness = await p_svc.evaluate_readiness(facility_id, locked_location=location)
            readiness_summary = ReadinessSummary(
                ready_for_activation=readiness.ready_for_activation,
                is_live_queue_eligible=readiness.is_live_queue_eligible,
                failed_checks=readiness.failed_checks,
            )

        notices: list[AttentionNotice] = []
        if location.data_provenance == "simulated":
            notices.append(
                AttentionNotice(
                    code="simulated_fixture",
                    severity="warning",
                    message=(
                        "Development-only simulated facility fixture. Isolated from real "
                        "operational metrics and never eligible for real partnership activation."
                    ),
                )
            )
        elif location.partnership_status == PartnershipStatus.SUSPENDED:
            notices.append(
                AttentionNotice(
                    code="partnership_suspended",
                    severity="error",
                    message=(
                        "Operational partnership is suspended. New admissions and calls are "
                        "blocked; active sessions may be completed or handed off."
                    ),
                )
            )
        elif location.partnership_status != PartnershipStatus.ACTIVE_PARTNER:
            notices.append(
                AttentionNotice(
                    code="partnership_not_active",
                    severity="info",
                    message=(
                        f"Facility partnership status is '{location.partnership_status}'. "
                        "Public directory listing does not enable live queues."
                    ),
                )
            )

        if services and counters_active == 0:
            notices.append(
                AttentionNotice(
                    code="no_active_counters",
                    severity="warning",
                    message="No active counters are currently open for queue operations.",
                )
            )
        elif services and counters_active > 0 and counters_staffed == 0:
            notices.append(
                AttentionNotice(
                    code="no_staffed_counters",
                    severity="warning",
                    message=(
                        f"{counters_active} active counter(s) are open but unstaffed. "
                        "Assign an operator before starting live service."
                    ),
                )
            )
        if services_paused > 0:
            notices.append(
                AttentionNotice(
                    code="paused_services",
                    severity="warning",
                    message=(
                        f"{services_paused} service(s) are paused or unavailable for new "
                        "check-ins. Existing queues can continue draining."
                    ),
                )
            )
        if can_manage and active_staff_count == 0 and location.data_provenance != "simulated":
            notices.append(
                AttentionNotice(
                    code="no_assigned_staff",
                    severity="warning",
                    message="No active facility staff memberships are assigned yet.",
                )
            )

        from urllib.parse import urlparse

        from app.core.config import get_settings

        settings = get_settings()
        qr_origin = (settings.PUBLIC_APP_BASE_URL or "").strip() or None
        if not qr_origin:
            qr_origin_status = "unconfigured"
            qr_origin_warning = (
                "No trusted PUBLIC_APP_BASE_URL is configured on the server. "
                "Non-local QR poster generation is blocked until a validated HTTPS "
                "origin is configured; local/test-only fallback applies strictly to "
                "localhost development origins."
            )
        else:
            parsed_qr = urlparse(qr_origin)
            qr_host = (parsed_qr.hostname or "").lower()
            # Denylist classifying loopback/unspecified host as local_only, not a bind address.
            if qr_host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or qr_host.endswith(  # nosec B104
                ".local"
            ):
                qr_origin_status = "local_only"
                qr_origin_warning = (
                    "Local-only QR link: works only on this device, not on visitor phones."
                )
            elif parsed_qr.scheme == "https":
                qr_origin_status = "public_https"
                qr_origin_warning = None
            else:
                qr_origin_status = "configured_http"
                qr_origin_warning = (
                    "Unencrypted HTTP origin configured (development/internal use only; "
                    "HTTPS required in production)."
                )

        return FacilityOperationalSummaryResponse(
            facility=FacilitySummaryFacilityInfo(
                id=location.id,
                name=location.name,
                slug=location.slug,
                city=location.city,
                state=location.state,
                address=location.address,
                timezone=location.timezone,
                status=location.status,
                partnership_status=location.partnership_status,
                verification_status=location.verification_status,
                publication_status=location.publication_status,
                data_provenance=location.data_provenance,
                is_archived=location.is_archived,
                is_live_queue_eligible=is_live_queue_eligible(location),
                advisory_no_show_minutes=location.advisory_no_show_minutes if can_manage else None,
                operating_hours=location.operating_hours if can_manage else None,
                operational_support_contact=location.operational_support_contact,
            ),
            caller_role=caller_role,
            can_manage_facility=can_manage,
            services_total=len(services),
            services_available=services_available,
            services_paused=services_paused,
            counters_total=counters_total,
            counters_active=counters_active,
            counters_staffed=counters_staffed,
            counters_paused=counters_paused,
            counters_maintenance=counters_maintenance,
            counters_inactive=counters_inactive,
            waiting_count=waiting_count,
            called_count=called_count,
            in_service_count=in_service_count,
            active_staff_count=active_staff_count,
            attention_notices=notices,
            readiness_summary=readiness_summary,
            public_app_base_url=qr_origin,
            public_app_origin_status=qr_origin_status,
            public_app_origin_warning=qr_origin_warning,
            data_fetched_at=datetime.now(UTC),
        )

    async def list_facility_services(
        self, *, facility_id: uuid.UUID, actor: User
    ) -> list[FacilityServiceSummaryItem]:
        """Lists authorized facility services with verified live queue and counter counts."""
        (
            location,
            _role,
            can_manage,
            scoped_service_id,
            _legacy,
        ) = await self._require_facility_read_scope(actor, facility_id)
        stmt = select(Service).where(Service.location_id == facility_id)
        if not can_manage:
            if scoped_service_id is None:
                return []
            stmt = stmt.where(Service.id == scoped_service_id)
        stmt = stmt.order_by(Service.is_archived.asc(), Service.name.asc(), Service.id.asc())
        services = list((await self.session.execute(stmt)).scalars().all())
        if not services:
            return []

        s_ids = [s.id for s in services]
        counter_map: dict[uuid.UUID, list[int]] = {sid: [0, 0, 0] for sid in s_ids}
        c_rows = (
            await self.session.execute(
                select(Counter.service_id, Counter.status, func.count(Counter.id))
                .where(Counter.service_id.in_(s_ids))
                .group_by(Counter.service_id, Counter.status)
            )
        ).all()
        for sid, st, cnt in c_rows:
            counter_map[sid][0] += int(cnt)
            if st == CounterStatus.ACTIVE:
                counter_map[sid][1] += int(cnt)

        staffed_rows = (
            await self.session.execute(
                select(Counter.service_id, func.count(func.distinct(Counter.id)))
                .join(CounterAssignment, CounterAssignment.counter_id == Counter.id)
                .join(
                    FacilityMembership,
                    CounterAssignment.facility_membership_id == FacilityMembership.id,
                )
                .where(
                    Counter.service_id.in_(s_ids),
                    Counter.status == CounterStatus.ACTIVE,
                    CounterAssignment.released_at.is_(None),
                    FacilityMembership.is_active.is_(True),
                    FacilityMembership.revoked_at.is_(None),
                )
                .group_by(Counter.service_id)
            )
        ).all()
        for sid, cnt in staffed_rows:
            counter_map[sid][2] = int(cnt)

        q_map: dict[uuid.UUID, list[int]] = {sid: [0, 0, 0] for sid in s_ids}
        q_rows = (
            await self.session.execute(
                select(QueueSession.service_id, QueueSession.status, func.count(QueueSession.id))
                .where(
                    QueueSession.service_id.in_(s_ids),
                    QueueSession.status.in_(
                        (
                            QueueSessionStatus.WAITING,
                            QueueSessionStatus.CALLED,
                            QueueSessionStatus.IN_SERVICE,
                        )
                    ),
                )
                .group_by(QueueSession.service_id, QueueSession.status)
            )
        ).all()
        for sid, st, cnt in q_rows:
            if st == QueueSessionStatus.WAITING:
                q_map[sid][0] += int(cnt)
            elif st == QueueSessionStatus.CALLED:
                q_map[sid][1] += int(cnt)
            elif st == QueueSessionStatus.IN_SERVICE:
                q_map[sid][2] += int(cnt)

        return [
            FacilityServiceSummaryItem(
                id=s.id,
                location_id=s.location_id,
                name=s.name,
                description=s.description,
                status=s.status,
                availability_status=s.availability_status,
                token_prefix=s.token_prefix,
                data_provenance=s.data_provenance,
                verification_status=s.verification_status,
                publication_status=s.publication_status,
                is_archived=s.is_archived,
                is_live_queue_eligible=is_live_queue_eligible(location, s),
                waiting_count=q_map[s.id][0],
                called_count=q_map[s.id][1],
                in_service_count=q_map[s.id][2],
                counters_total=counter_map[s.id][0],
                counters_active=counter_map[s.id][1],
                counters_staffed=counter_map[s.id][2],
            )
            for s in services
        ]

    async def list_facility_counters(
        self, *, facility_id: uuid.UUID, actor: User
    ) -> list[FacilityCounterSummaryItem]:
        """Lists authorized counters with live operator assignment and active token occupancy."""
        (
            _loc,
            _role,
            can_manage,
            scoped_service_id,
            _legacy,
        ) = await self._require_facility_read_scope(actor, facility_id)
        stmt = (
            select(Counter, Service.name)
            .join(Service, Counter.service_id == Service.id)
            .where(Service.location_id == facility_id)
        )
        if not can_manage:
            if scoped_service_id is None:
                return []
            stmt = stmt.where(Counter.service_id == scoped_service_id)
        stmt = stmt.order_by(Service.name.asc(), Counter.name.asc(), Counter.id.asc())
        rows = (await self.session.execute(stmt)).all()
        if not rows:
            return []

        counter_ids = [r[0].id for r in rows]

        ca_map: dict[uuid.UUID, CounterAssignedOperatorSummary] = {}
        ca_rows = (
            await self.session.execute(
                select(CounterAssignment, FacilityMembership, User.full_name)
                .join(
                    FacilityMembership,
                    CounterAssignment.facility_membership_id == FacilityMembership.id,
                )
                .join(User, FacilityMembership.user_id == User.id)
                .where(
                    CounterAssignment.counter_id.in_(counter_ids),
                    CounterAssignment.released_at.is_(None),
                )
            )
        ).all()
        for ca, fm, full_name in ca_rows:
            ca_map[ca.counter_id] = CounterAssignedOperatorSummary(
                assignment_id=ca.id,
                membership_id=fm.id,
                user_id=fm.user_id,
                user_full_name=full_name,
            )

        sess_map: dict[uuid.UUID, CounterActiveSessionSummary] = {}
        qs_rows = (
            await self.session.execute(
                select(QueueSession).where(
                    QueueSession.active_counter_id.in_(counter_ids),
                    QueueSession.status.in_(
                        (QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)
                    ),
                )
            )
        ).scalars()
        for qs in qs_rows.all():
            if qs.active_counter_id is not None:
                sess_map[qs.active_counter_id] = CounterActiveSessionSummary(
                    id=qs.id,
                    token_code=qs.token_code or f"TK-{str(qs.id)[:6].upper()}",
                    status=qs.status,
                    called_at=qs.called_at,
                    service_started_at=qs.service_started_at,
                )

        return [
            FacilityCounterSummaryItem(
                id=c.id,
                service_id=c.service_id,
                service_name=svc_name,
                name=c.name,
                status=c.status,
                created_at=c.created_at,
                updated_at=c.updated_at,
                assigned_operator=ca_map.get(c.id),
                active_session=sess_map.get(c.id),
            )
            for c, svc_name in rows
        ]

    async def get_facility_readiness_summary(
        self, *, facility_id: uuid.UUID, actor: User
    ) -> PartnershipReadinessResponse:
        """Manager/ADMIN-scoped operational readiness checklist (no private review notes/PII)."""
        await self.access.require_facility_manager(actor, facility_id)
        p_svc = PartnershipService(self.session)
        return await p_svc.evaluate_readiness(facility_id)
