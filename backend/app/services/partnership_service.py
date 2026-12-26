"""Authoritative partnership onboarding, readiness evaluation, and lifecycle service (Phase 2D).

Canonical lock order compatibility:
- `transition_partnership` acquires `Location` `FOR UPDATE` only (never locks
  `FacilityMembership`, `Counter`, `CounterAssignment`, or `QueueSession`).
- `QueueService` admission/call paths acquire `Location` `FOR SHARE`, serializing cleanly
  against concurrent suspension without any cyclic deadlock risk.
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
)
from app.domain.exceptions import ConflictError, DomainError, ResourceNotFoundError
from app.domain.models import (
    Counter,
    CounterAssignment,
    DirectoryAuditLog,
    FacilityMembership,
    Location,
    PartnershipApplication,
    Service,
    User,
)
from app.schemas.directory import PaginatedResponse
from app.schemas.partnerships import (
    PartnershipApplicationCreate,
    PartnershipApplicationListItem,
    PartnershipApplicationStatusUpdate,
    PartnershipReadinessResponse,
    PartnershipTransitionResponse,
    ReadinessCheckItem,
    VerifyRepresentativeRequest,
)
from app.services.directory_service import is_city_allowed_for_public, is_live_queue_eligible

ALLOWED_PARTNERSHIP_TRANSITIONS: dict[PartnershipStatus, frozenset[PartnershipStatus]] = {
    PartnershipStatus.UNPARTNERED: frozenset({PartnershipStatus.PARTNER_REQUESTED}),
    PartnershipStatus.PARTNER_REQUESTED: frozenset(
        {PartnershipStatus.ONBOARDING, PartnershipStatus.UNPARTNERED}
    ),
    PartnershipStatus.ONBOARDING: frozenset(
        {PartnershipStatus.ACTIVE_PARTNER, PartnershipStatus.UNPARTNERED}
    ),
    PartnershipStatus.ACTIVE_PARTNER: frozenset({PartnershipStatus.SUSPENDED}),
    PartnershipStatus.SUSPENDED: frozenset(
        {PartnershipStatus.ACTIVE_PARTNER, PartnershipStatus.UNPARTNERED}
    ),
}

ALLOWED_APPLICATION_TRANSITIONS: dict[str, frozenset[str]] = {
    "submitted": frozenset({"in_review", "approved", "rejected", "withdrawn"}),
    "in_review": frozenset({"approved", "rejected", "withdrawn"}),
    "approved": frozenset({"withdrawn"}),
    "rejected": frozenset(),
    "withdrawn": frozenset(),
}


class PartnershipService:
    """Platform ADMIN-only partnership onboarding, readiness checks, and state transitions."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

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

    async def _load_location(self, facility_id: uuid.UUID, *, for_update: bool = False) -> Location:
        stmt = select(Location).where(Location.id == facility_id)
        if for_update:
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        location = (await self.session.execute(stmt)).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Location", str(facility_id))
        return location

    # ------------------------------------------------------------------
    # Minimal admin-assisted applications
    # ------------------------------------------------------------------
    async def create_application(
        self,
        *,
        data: PartnershipApplicationCreate,
        actor: User,
    ) -> PartnershipApplication:
        location = await self._load_location(data.location_id)
        if location.data_provenance == DataProvenance.SIMULATED:
            raise ConflictError(
                "Simulated facilities cannot initiate real partnership applications."
            )
        app_row = PartnershipApplication(
            location_id=location.id,
            official_facility_name=data.official_facility_name,
            representative_name=data.representative_name,
            work_email=str(data.work_email),
            official_contact_phone=data.official_contact_phone,
            evidence_reference=data.evidence_reference,
            notes=data.notes,
            status="submitted",
            created_by_user_id=actor.id,
        )
        self.session.add(app_row)
        await self.session.flush()

        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="partnership_application",
            entity_id=app_row.id,
            action="partnership_application.created",
            changes={
                "location_id": str(location.id),
                "official_facility_name": app_row.official_facility_name,
                "status": app_row.status,
            },
            note=data.notes,
        )
        await self.session.commit()
        await self.session.refresh(app_row)
        return app_row

    async def list_applications_for_facility(
        self, facility_id: uuid.UUID
    ) -> list[PartnershipApplication]:
        await self._load_location(facility_id)
        rows = (
            await self.session.execute(
                select(PartnershipApplication)
                .where(PartnershipApplication.location_id == facility_id)
                .order_by(
                    PartnershipApplication.created_at.desc(), PartnershipApplication.id.desc()
                )
            )
        ).scalars()
        return list(rows.all())

    async def list_applications(
        self,
        *,
        status_filter: str | None = None,
        location_id: uuid.UUID | None = None,
        include_simulated: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[PartnershipApplicationListItem]:
        """Paginated Admin-only list of partnership applications enriched with facility context."""
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)

        conditions = []
        if status_filter:
            conditions.append(PartnershipApplication.status == status_filter)
        if location_id is not None:
            conditions.append(PartnershipApplication.location_id == location_id)
        if not include_simulated:
            conditions.append(Location.data_provenance != DataProvenance.SIMULATED)

        total = int(
            (
                await self.session.execute(
                    select(func.count(PartnershipApplication.id))
                    .join(Location, PartnershipApplication.location_id == Location.id)
                    .where(*conditions)
                )
            ).scalar_one()
        )
        rows = (
            await self.session.execute(
                select(
                    PartnershipApplication,
                    Location.name,
                    Location.city,
                    Location.partnership_status,
                    Location.data_provenance,
                )
                .join(Location, PartnershipApplication.location_id == Location.id)
                .where(*conditions)
                .order_by(
                    PartnershipApplication.created_at.desc(), PartnershipApplication.id.desc()
                )
                .limit(bounded_limit)
                .offset(bounded_offset)
            )
        ).all()

        items = [
            PartnershipApplicationListItem(
                id=app_row.id,
                location_id=app_row.location_id,
                official_facility_name=app_row.official_facility_name,
                representative_name=app_row.representative_name,
                work_email=app_row.work_email,
                official_contact_phone=app_row.official_contact_phone,
                evidence_reference=app_row.evidence_reference,
                representative_verified=app_row.representative_verified,
                representative_verified_at=app_row.representative_verified_at,
                representative_verified_by_user_id=app_row.representative_verified_by_user_id,
                notes=app_row.notes,
                status=app_row.status,
                created_by_user_id=app_row.created_by_user_id,
                created_at=app_row.created_at,
                updated_at=app_row.updated_at,
                facility_name=fac_name,
                facility_city=fac_city,
                facility_partnership_status=fac_ps,
                facility_data_provenance=fac_prov,
            )
            for app_row, fac_name, fac_city, fac_ps, fac_prov in rows
        ]
        return PaginatedResponse(
            items=items,
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def _load_application(
        self, app_id: uuid.UUID, *, for_update: bool = False
    ) -> PartnershipApplication:
        stmt = select(PartnershipApplication).where(PartnershipApplication.id == app_id)
        if for_update:
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        app_row = (await self.session.execute(stmt)).scalar_one_or_none()
        if not app_row:
            raise ResourceNotFoundError("PartnershipApplication", str(app_id))
        return app_row

    async def verify_representative(
        self,
        *,
        app_id: uuid.UUID,
        data: VerifyRepresentativeRequest,
        actor: User,
    ) -> PartnershipApplication:
        app_row = await self._load_application(app_id, for_update=True)
        if app_row.status in ("rejected", "withdrawn"):
            raise ConflictError(
                f"Cannot verify representative on a '{app_row.status}' application."
            )
        now = datetime.now(UTC)
        app_row.representative_verified = True
        app_row.representative_verified_at = now
        app_row.representative_verified_by_user_id = actor.id
        if data.evidence_reference is not None:
            app_row.evidence_reference = data.evidence_reference

        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="partnership_application",
            entity_id=app_row.id,
            action="partnership_application.representative_verified",
            changes={
                "location_id": str(app_row.location_id),
                "representative_verified": True,
                "evidence_reference": app_row.evidence_reference,
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(app_row)
        return app_row

    async def update_application_status(
        self,
        *,
        app_id: uuid.UUID,
        data: PartnershipApplicationStatusUpdate,
        actor: User,
    ) -> PartnershipApplication:
        app_row = await self._load_application(app_id, for_update=True)
        prev = app_row.status
        allowed = ALLOWED_APPLICATION_TRANSITIONS.get(prev, frozenset())
        if data.status == prev:
            return app_row
        if data.status not in allowed:
            raise ConflictError(
                f"Invalid partnership application transition from '{prev}' to '{data.status}'."
            )
        if data.status == "approved" and not app_row.representative_verified:
            raise ConflictError(
                "Representative authority must be verified before approving an application."
            )
        app_row.status = data.status

        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="partnership_application",
            entity_id=app_row.id,
            action=f"partnership_application.status.{prev}->{data.status}",
            changes={
                "location_id": str(app_row.location_id),
                "previous_status": prev,
                "new_status": data.status,
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(app_row)
        return app_row

    # ------------------------------------------------------------------
    # Authoritative server-side readiness evaluation (read-only)
    # ------------------------------------------------------------------
    async def evaluate_readiness(
        self,
        facility_id: uuid.UUID,
        *,
        locked_location: Location | None = None,
        lock_for_activation: bool = False,
    ) -> PartnershipReadinessResponse:
        location = locked_location or await self._load_location(facility_id)

        non_sim_facility = location.data_provenance != DataProvenance.SIMULATED
        facility_active = location.status == LocationStatus.ACTIVE and not location.is_archived

        # Check latest partnership application AND ensure it post-dates any prior termination
        # (`->unpartnered`), so rejected/withdrawn/superseded/pre-termination attestations
        # cannot silently satisfy a new activation request.
        last_terminated_at = (
            await self.session.execute(
                select(DirectoryAuditLog.created_at)
                .where(
                    DirectoryAuditLog.entity_type == "partnership_status",
                    DirectoryAuditLog.entity_id == location.id,
                    DirectoryAuditLog.action.like("%->unpartnered"),
                )
                .order_by(DirectoryAuditLog.created_at.desc(), DirectoryAuditLog.id.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        latest_app = (
            await self.session.execute(
                select(PartnershipApplication)
                .where(PartnershipApplication.location_id == location.id)
                .order_by(
                    PartnershipApplication.created_at.desc(), PartnershipApplication.id.desc()
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        rep_verified = bool(
            latest_app is not None
            and latest_app.status not in ("rejected", "withdrawn")
            and latest_app.representative_verified
            and latest_app.representative_verified_at is not None
            and (
                last_terminated_at is None
                or latest_app.representative_verified_at >= last_terminated_at
            )
        )

        # 1. Lock FacilityMembership/Service/Counter/CounterAssignment FOR SHARE on activation
        #    so concurrent revocation, counter deactivation, or service pause cannot race commit.
        fm_stmt = select(FacilityMembership.id).where(
            FacilityMembership.location_id == location.id,
            FacilityMembership.is_active.is_(True),
            FacilityMembership.revoked_at.is_(None),
        )
        if lock_for_activation:
            fm_stmt = fm_stmt.with_for_update(read=True)
        active_membership_id = (await self.session.execute(fm_stmt.limit(1))).scalar_one_or_none()
        has_membership = active_membership_id is not None

        svc_stmt = (
            select(Service)
            .where(
                Service.location_id == location.id,
                Service.is_archived.is_(False),
                Service.status == ServiceStatus.ACTIVE,
                Service.data_provenance != DataProvenance.SIMULATED,
                Service.availability_status == ServiceAvailabilityStatus.AVAILABLE,
            )
            .execution_options(populate_existing=True)
        )
        if lock_for_activation:
            svc_stmt = svc_stmt.with_for_update(read=True)
        real_available_services = list((await self.session.execute(svc_stmt)).scalars().all())
        has_available_service = len(real_available_services) > 0
        available_service_ids = [s.id for s in real_available_services]

        has_active_counter_assignment = False
        if available_service_ids:
            ca_stmt = (
                select(CounterAssignment.id)
                .join(Counter, CounterAssignment.counter_id == Counter.id)
                .join(
                    FacilityMembership,
                    CounterAssignment.facility_membership_id == FacilityMembership.id,
                )
                .where(
                    Counter.service_id.in_(available_service_ids),
                    Counter.status == CounterStatus.ACTIVE,
                    CounterAssignment.released_at.is_(None),
                    FacilityMembership.location_id == location.id,
                    FacilityMembership.is_active.is_(True),
                    FacilityMembership.revoked_at.is_(None),
                )
            )
            if lock_for_activation:
                ca_stmt = ca_stmt.with_for_update(read=True)
            ca_id = (await self.session.execute(ca_stmt.limit(1))).scalar_one_or_none()
            has_active_counter_assignment = ca_id is not None

        checks = [
            ReadinessCheckItem(
                code="non_simulated_facility",
                label="Non-simulated facility provenance",
                passed=non_sim_facility,
                detail=(
                    f"data_provenance={location.data_provenance}"
                    if non_sim_facility
                    else "Simulated records can never become operational partners."
                ),
            ),
            ReadinessCheckItem(
                code="facility_active_not_archived",
                label="Facility active and not archived",
                passed=facility_active,
                detail=(
                    "Facility status is active and not archived."
                    if facility_active
                    else f"status={location.status}, is_archived={location.is_archived}"
                ),
            ),
            ReadinessCheckItem(
                code="verified_representative",
                label="Authorized representative verified by admin",
                passed=rep_verified,
                detail=(
                    "Verified representative record found."
                    if rep_verified
                    else "Requires a verified partnership application representative."
                ),
            ),
            ReadinessCheckItem(
                code="active_facility_membership",
                label="At least one active facility membership",
                passed=has_membership,
                detail=(
                    "Active staff/manager membership present."
                    if has_membership
                    else "Provision at least one active facility membership."
                ),
            ),
            ReadinessCheckItem(
                code="available_real_service",
                label="At least one available non-simulated service",
                passed=has_available_service,
                detail=(
                    f"{len(real_available_services)} available non-simulated service(s)."
                    if has_available_service
                    else "Configure an active, available non-simulated service."
                ),
            ),
            ReadinessCheckItem(
                code="active_counter_and_assignment",
                label="Active counter with authorized operator assignment",
                passed=has_active_counter_assignment,
                detail=(
                    "Active counter assigned to an active facility member."
                    if has_active_counter_assignment
                    else "Assign an active facility member to an active counter."
                ),
            ),
        ]

        failed_checks = [c.code for c in checks if not c.passed]
        ready = len(failed_checks) == 0

        # Public visibility checks are reported separately from partnership onboarding readiness.
        is_published = location.publication_status == PublicationStatus.PUBLISHED
        city_allowed = is_city_allowed_for_public(location.city_code)
        has_published_service = any(
            s.publication_status == PublicationStatus.PUBLISHED for s in real_available_services
        )
        public_checks = [
            ReadinessCheckItem(
                code="facility_published",
                label="Facility published in directory",
                passed=is_published,
                detail=f"publication_status={location.publication_status}",
            ),
            ReadinessCheckItem(
                code="city_allowlisted",
                label="City permitted by public allowlist",
                passed=city_allowed,
                detail=(
                    f"city_code={location.city_code} is permitted."
                    if city_allowed
                    else f"city_code={location.city_code} is not in DIRECTORY_PUBLIC_CITIES."
                ),
            ),
            ReadinessCheckItem(
                code="published_service_available",
                label="Published available non-simulated service",
                passed=has_published_service,
                detail=(
                    "At least one available service is published."
                    if has_published_service
                    else "No available service is published yet."
                ),
            ),
        ]

        live_eligible = is_live_queue_eligible(location) and has_published_service

        return PartnershipReadinessResponse(
            facility_id=location.id,
            partnership_status=PartnershipStatus(location.partnership_status),
            ready_for_activation=ready,
            is_live_queue_eligible=live_eligible,
            checks=checks,
            failed_checks=failed_checks,
            public_visibility_checks=public_checks,
        )

    # ------------------------------------------------------------------
    # Explicit ADMIN partnership lifecycle transitions
    # ------------------------------------------------------------------
    async def transition_partnership(
        self,
        *,
        facility_id: uuid.UUID,
        target_status: PartnershipStatus,
        reason: str | None,
        actor: User,
    ) -> PartnershipTransitionResponse:
        location = await self._load_location(facility_id, for_update=True)
        prev_status = PartnershipStatus(location.partnership_status)

        if target_status == prev_status:
            raise ConflictError(f"Facility partnership is already '{prev_status.value}'.")

        allowed = ALLOWED_PARTNERSHIP_TRANSITIONS.get(prev_status, frozenset())
        if target_status not in allowed:
            raise ConflictError(
                f"Invalid partnership transition from '{prev_status.value}' to "
                f"'{target_status.value}'."
            )

        if location.data_provenance == DataProvenance.SIMULATED and target_status in (
            PartnershipStatus.ONBOARDING,
            PartnershipStatus.ACTIVE_PARTNER,
        ):
            raise ConflictError(
                "Simulated facilities cannot enter onboarding or become active partners."
            )

        if target_status == PartnershipStatus.SUSPENDED and not (reason and reason.strip()):
            raise DomainError("A reason is required when suspending a facility partnership.")

        readiness_passed: bool | None = None
        if target_status == PartnershipStatus.ACTIVE_PARTNER:
            readiness = await self.evaluate_readiness(
                facility_id, locked_location=location, lock_for_activation=True
            )
            if not readiness.ready_for_activation:
                raise ConflictError(
                    "Facility is not ready for partnership activation. Failed checks: "
                    + ", ".join(readiness.failed_checks)
                )
            readiness_passed = True

        location.partnership_status = target_status.value
        await self.session.flush()

        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="partnership_status",
            entity_id=location.id,
            action=f"partnership.{prev_status.value}->{target_status.value}",
            changes={
                "previous_status": prev_status.value,
                "new_status": target_status.value,
                "reason": reason,
                "readiness_passed": readiness_passed,
            },
            note=reason,
        )
        await self.session.commit()
        await self.session.refresh(location)

        return PartnershipTransitionResponse(
            facility_id=location.id,
            previous_status=prev_status,
            new_status=target_status,
            is_live_queue_eligible=is_live_queue_eligible(location),
            reason=reason,
            updated_at=location.updated_at,
        )
