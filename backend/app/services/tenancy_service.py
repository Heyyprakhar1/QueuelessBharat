"""Transactional facility membership and counter assignment service (Phase 2B)."""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import FacilityRole, UserRole
from app.domain.exceptions import (
    ConflictError,
    DomainError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)
from app.domain.models import (
    Counter,
    CounterAssignment,
    DirectoryAuditLog,
    FacilityMembership,
    Location,
    Service,
    User,
)
from app.schemas.directory import PaginatedResponse
from app.schemas.tenancy import (
    CounterAssignmentCreate,
    CounterAssignmentResponse,
    FacilityMembershipCreate,
    FacilityMembershipResponse,
    FacilityMembershipUpdate,
)
from app.services.access_scope_service import AccessScopeService


class TenancyService:
    """Manages facility-scoped memberships and counter assignments with audit logging."""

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

    async def _require_service_in_facility(
        self, service_id: uuid.UUID, location_id: uuid.UUID
    ) -> Service:
        service = (
            await self.session.execute(select(Service).where(Service.id == service_id))
        ).scalar_one_or_none()
        if not service:
            raise ResourceNotFoundError("Service", str(service_id))
        if service.location_id != location_id:
            raise OperationNotPermittedError(
                "Forbidden: Assigned service does not belong to this facility."
            )
        return service

    async def _release_active_assignments_for_membership(
        self, membership_id: uuid.UUID, *, actor_user_id: uuid.UUID, now: datetime
    ) -> list[uuid.UUID]:
        active_rows = list(
            (
                await self.session.execute(
                    select(CounterAssignment)
                    .where(
                        CounterAssignment.facility_membership_id == membership_id,
                        CounterAssignment.released_at.is_(None),
                    )
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        released_ids: list[uuid.UUID] = []
        for ca in active_rows:
            ca.released_at = now
            ca.released_by_user_id = actor_user_id
            released_ids.append(ca.id)
            await self._record_audit(
                actor_user_id=actor_user_id,
                entity_type="counter_assignment",
                entity_id=ca.id,
                action="counter_assignment.released",
                changes={
                    "counter_id": str(ca.counter_id),
                    "facility_membership_id": str(ca.facility_membership_id),
                    "reason": "membership_updated_or_revoked",
                },
            )
        return released_ids

    @staticmethod
    def _to_membership_response(
        m: FacilityMembership, user_full_name: str
    ) -> FacilityMembershipResponse:
        return FacilityMembershipResponse(
            id=m.id,
            location_id=m.location_id,
            user_id=m.user_id,
            user_full_name=user_full_name,
            facility_role=m.facility_role,
            assigned_service_id=m.assigned_service_id,
            is_active=m.is_active,
            revoked_at=m.revoked_at,
            granted_by_user_id=m.granted_by_user_id,
            revoked_by_user_id=m.revoked_by_user_id,
            created_at=m.created_at,
            updated_at=m.updated_at,
        )

    # ------------------------------------------------------------------
    # Facility Memberships
    # ------------------------------------------------------------------
    async def list_memberships(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        include_inactive: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[FacilityMembershipResponse]:
        await self.access.require_facility_manager(actor, facility_id)
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)

        conditions = [FacilityMembership.location_id == facility_id]
        if not include_inactive:
            conditions.append(FacilityMembership.is_active.is_(True))
            conditions.append(FacilityMembership.revoked_at.is_(None))

        total = int(
            (
                await self.session.execute(
                    select(func.count(FacilityMembership.id)).where(*conditions)
                )
            ).scalar_one()
        )
        rows = (
            await self.session.execute(
                select(FacilityMembership, User.full_name)
                .join(User, User.id == FacilityMembership.user_id)
                .where(*conditions)
                .order_by(FacilityMembership.created_at.asc(), FacilityMembership.id.asc())
                .limit(bounded_limit)
                .offset(bounded_offset)
            )
        ).all()

        return PaginatedResponse(
            items=[self._to_membership_response(r[0], r[1]) for r in rows],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def create_membership(
        self,
        *,
        facility_id: uuid.UUID,
        data: FacilityMembershipCreate,
        actor: User,
    ) -> FacilityMembershipResponse:
        ctx = await self.access.require_facility_manager(actor, facility_id)

        # Ensure target facility exists (already verified by require_facility_manager).
        target_user = (
            await self.session.execute(select(User).where(User.id == data.user_id))
        ).scalar_one_or_none()
        if not target_user:
            raise ResourceNotFoundError("User", str(data.user_id))
        if not target_user.is_active:
            raise DomainError("Inactive user accounts cannot receive facility memberships.")
        if target_user.role != UserRole.OPERATOR:
            raise OperationNotPermittedError(
                "Only active staff (OPERATOR) accounts may be assigned facility memberships. "
                "ADMIN and CITIZEN accounts cannot be added or elevated here."
            )

        # Facility managers cannot grant FACILITY_MANAGER or modify themselves.
        if not ctx.is_admin:
            if data.facility_role != FacilityRole.OPERATOR:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot grant FACILITY_MANAGER memberships."
                )
            if target_user.id == actor.id:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot modify their own membership."
                )

        if data.facility_role == FacilityRole.OPERATOR and data.assigned_service_id is None:
            raise DomainError("OPERATOR facility membership requires assigned_service_id.")
        if data.assigned_service_id is not None:
            await self._require_service_in_facility(data.assigned_service_id, facility_id)

        existing = (
            await self.session.execute(
                select(FacilityMembership).where(
                    FacilityMembership.location_id == facility_id,
                    FacilityMembership.user_id == target_user.id,
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            raise ConflictError(
                "A facility membership already exists for this user and facility. "
                "Use PATCH to update or reactivate it."
            )

        membership = FacilityMembership(
            location_id=facility_id,
            user_id=target_user.id,
            facility_role=data.facility_role.value,
            assigned_service_id=data.assigned_service_id,
            is_active=True,
            revoked_at=None,
            granted_by_user_id=actor.id,
        )
        self.session.add(membership)
        try:
            await self.session.flush()
        except IntegrityError as exc:
            await self.session.rollback()
            raise ConflictError(
                "Facility membership already exists or violates constraints."
            ) from exc

        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="facility_membership",
            entity_id=membership.id,
            action="facility_membership.created",
            changes={
                "location_id": str(facility_id),
                "user_id": str(target_user.id),
                "facility_role": membership.facility_role,
                "assigned_service_id": (
                    str(membership.assigned_service_id) if membership.assigned_service_id else None
                ),
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(membership)
        return self._to_membership_response(membership, target_user.full_name)

    async def update_membership(
        self,
        *,
        facility_id: uuid.UUID,
        membership_id: uuid.UUID,
        data: FacilityMembershipUpdate,
        actor: User,
    ) -> FacilityMembershipResponse:
        ctx = await self.access.require_facility_manager(actor, facility_id)

        membership = (
            await self.session.execute(
                select(FacilityMembership)
                .where(FacilityMembership.id == membership_id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if not membership or membership.location_id != facility_id:
            raise ResourceNotFoundError("FacilityMembership", str(membership_id))

        target_user = (
            await self.session.execute(select(User).where(User.id == membership.user_id))
        ).scalar_one()

        updates = data.model_dump(exclude_unset=True)
        note = updates.pop("note", None)

        if not ctx.is_admin:
            if membership.user_id == actor.id:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot modify or promote their own membership."
                )
            if membership.facility_role == FacilityRole.FACILITY_MANAGER:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot modify other FACILITY_MANAGER memberships."
                )
            if "facility_role" in updates and updates["facility_role"] != FacilityRole.OPERATOR:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot promote users to FACILITY_MANAGER."
                )

        if not updates:
            return self._to_membership_response(membership, target_user.full_name)

        now = datetime.now(UTC)
        changes: dict[str, Any] = {}

        if "facility_role" in updates and updates["facility_role"] is not None:
            new_role = updates["facility_role"].value
            if new_role != membership.facility_role:
                changes["facility_role"] = {"from": membership.facility_role, "to": new_role}
                membership.facility_role = new_role

        if "assigned_service_id" in updates:
            new_svc_id = updates["assigned_service_id"]
            if new_svc_id is not None:
                await self._require_service_in_facility(new_svc_id, facility_id)
            if new_svc_id != membership.assigned_service_id:
                changes["assigned_service_id"] = {
                    "from": str(membership.assigned_service_id)
                    if membership.assigned_service_id
                    else None,
                    "to": str(new_svc_id) if new_svc_id else None,
                }
                membership.assigned_service_id = new_svc_id
                await self._release_active_assignments_for_membership(
                    membership.id, actor_user_id=actor.id, now=now
                )

        if (
            membership.facility_role == FacilityRole.OPERATOR
            and membership.assigned_service_id is None
        ):
            raise DomainError("OPERATOR facility membership requires assigned_service_id.")

        if "is_active" in updates and updates["is_active"] is not None:
            new_active = bool(updates["is_active"])
            if new_active != membership.is_active:
                changes["is_active"] = {"from": membership.is_active, "to": new_active}
                membership.is_active = new_active
                if not new_active:
                    membership.revoked_at = now
                    membership.revoked_by_user_id = actor.id
                    await self._release_active_assignments_for_membership(
                        membership.id, actor_user_id=actor.id, now=now
                    )
                else:
                    if not ctx.is_admin:
                        raise OperationNotPermittedError(
                            "Forbidden: Only platform administrators may reactivate "
                            "revoked memberships."
                        )
                    membership.revoked_at = None
                    membership.revoked_by_user_id = None

        if changes:
            await self._record_audit(
                actor_user_id=actor.id,
                entity_type="facility_membership",
                entity_id=membership.id,
                action="facility_membership.updated",
                changes=changes,
                note=note,
            )

        await self.session.commit()
        await self.session.refresh(membership)
        return self._to_membership_response(membership, target_user.full_name)

    async def revoke_membership(
        self,
        *,
        facility_id: uuid.UUID,
        membership_id: uuid.UUID,
        actor: User,
        note: str | None = None,
    ) -> FacilityMembershipResponse:
        ctx = await self.access.require_facility_manager(actor, facility_id)

        membership = (
            await self.session.execute(
                select(FacilityMembership)
                .where(FacilityMembership.id == membership_id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if not membership or membership.location_id != facility_id:
            raise ResourceNotFoundError("FacilityMembership", str(membership_id))

        if not ctx.is_admin:
            if membership.user_id == actor.id:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot revoke their own membership."
                )
            if membership.facility_role == FacilityRole.FACILITY_MANAGER:
                raise OperationNotPermittedError(
                    "Forbidden: Facility managers cannot revoke other FACILITY_MANAGER memberships."
                )

        target_user = (
            await self.session.execute(select(User).where(User.id == membership.user_id))
        ).scalar_one()

        now = datetime.now(UTC)
        released = await self._release_active_assignments_for_membership(
            membership.id, actor_user_id=actor.id, now=now
        )
        if membership.is_active or membership.revoked_at is None:
            membership.is_active = False
            membership.revoked_at = now
            membership.revoked_by_user_id = actor.id
            await self._record_audit(
                actor_user_id=actor.id,
                entity_type="facility_membership",
                entity_id=membership.id,
                action="facility_membership.revoked",
                changes={
                    "location_id": str(facility_id),
                    "user_id": str(membership.user_id),
                    "released_counter_assignments": [str(rid) for rid in released],
                },
                note=note,
            )

        await self.session.commit()
        await self.session.refresh(membership)
        return self._to_membership_response(membership, target_user.full_name)

    # ------------------------------------------------------------------
    # Counter Assignments
    # ------------------------------------------------------------------
    async def list_counter_assignments(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        include_released: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[CounterAssignmentResponse]:
        await self.access.require_facility_manager(actor, facility_id)
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)

        conditions = [FacilityMembership.location_id == facility_id]
        if not include_released:
            conditions.append(CounterAssignment.released_at.is_(None))

        total = int(
            (
                await self.session.execute(
                    select(func.count(CounterAssignment.id))
                    .join(
                        FacilityMembership,
                        FacilityMembership.id == CounterAssignment.facility_membership_id,
                    )
                    .where(*conditions)
                )
            ).scalar_one()
        )
        rows = (
            await self.session.execute(
                select(
                    CounterAssignment,
                    FacilityMembership.user_id,
                    Counter.service_id,
                )
                .join(
                    FacilityMembership,
                    FacilityMembership.id == CounterAssignment.facility_membership_id,
                )
                .join(Counter, Counter.id == CounterAssignment.counter_id)
                .where(*conditions)
                .order_by(CounterAssignment.assigned_at.desc(), CounterAssignment.id.asc())
                .limit(bounded_limit)
                .offset(bounded_offset)
            )
        ).all()

        return PaginatedResponse(
            items=[
                CounterAssignmentResponse(
                    id=ca.id,
                    counter_id=ca.counter_id,
                    facility_membership_id=ca.facility_membership_id,
                    user_id=user_id,
                    service_id=svc_id,
                    assigned_by_user_id=ca.assigned_by_user_id,
                    released_by_user_id=ca.released_by_user_id,
                    assigned_at=ca.assigned_at,
                    released_at=ca.released_at,
                )
                for ca, user_id, svc_id in rows
            ],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def create_counter_assignment(
        self,
        *,
        facility_id: uuid.UUID,
        data: CounterAssignmentCreate,
        actor: User,
    ) -> CounterAssignmentResponse:
        await self.access.require_facility_manager(actor, facility_id)

        # Non-locking scalar lookup so we can acquire locks in canonical total order:
        # User -> FacilityMembership -> Counter -> CounterAssignment
        membership_ref = (
            await self.session.execute(
                select(FacilityMembership.user_id, FacilityMembership.location_id).where(
                    FacilityMembership.id == data.facility_membership_id
                )
            )
        ).one_or_none()
        if not membership_ref or membership_ref[1] != facility_id:
            raise OperationNotPermittedError(
                "Forbidden: Membership does not belong to this facility."
            )
        target_user_id = membership_ref[0]

        # 1. Lock target User row (serializes concurrent multi-facility counter assignments).
        target_user = (
            await self.session.execute(
                select(User)
                .where(User.id == target_user_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not target_user or not target_user.is_active:
            raise OperationNotPermittedError(
                "Forbidden: Cannot assign a counter to an inactive user account."
            )

        # 2. Lock FacilityMembership row.
        membership = (
            await self.session.execute(
                select(FacilityMembership)
                .where(FacilityMembership.id == data.facility_membership_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not membership or membership.location_id != facility_id:
            raise OperationNotPermittedError(
                "Forbidden: Membership does not belong to this facility."
            )
        if not membership.is_active or membership.revoked_at is not None:
            raise OperationNotPermittedError(
                "Forbidden: Cannot assign a counter to an inactive or revoked membership."
            )

        # 3. Lock Counter row (FOR NO KEY UPDATE avoids FK FOR KEY SHARE deadlocks).
        counter = (
            await self.session.execute(
                select(Counter)
                .where(Counter.id == data.counter_id)
                .with_for_update(key_share=True)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not counter:
            raise ResourceNotFoundError("Counter", str(data.counter_id))

        service = (
            await self.session.execute(select(Service).where(Service.id == counter.service_id))
        ).scalar_one()
        if service.location_id != facility_id:
            raise OperationNotPermittedError("Forbidden: Counter does not belong to this facility.")
        if (
            membership.facility_role == FacilityRole.OPERATOR
            and membership.assigned_service_id != service.id
        ):
            raise OperationNotPermittedError(
                "Forbidden: Operator's assigned service does not match this counter's service."
            )

        assignment = CounterAssignment(
            counter_id=counter.id,
            facility_membership_id=membership.id,
            user_id=membership.user_id,
            assigned_by_user_id=actor.id,
            assigned_at=datetime.now(UTC),
        )
        self.session.add(assignment)
        try:
            await self.session.flush()
        except IntegrityError as exc:
            await self.session.rollback()
            raise ConflictError(
                "Active counter assignment conflict: either this counter or operator already "
                "has an active assignment."
            ) from exc

        await self._record_audit(
            actor_user_id=actor.id,
            entity_type="counter_assignment",
            entity_id=assignment.id,
            action="counter_assignment.created",
            changes={
                "location_id": str(facility_id),
                "counter_id": str(counter.id),
                "service_id": str(service.id),
                "facility_membership_id": str(membership.id),
                "user_id": str(membership.user_id),
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(assignment)

        return CounterAssignmentResponse(
            id=assignment.id,
            counter_id=assignment.counter_id,
            facility_membership_id=assignment.facility_membership_id,
            user_id=membership.user_id,
            service_id=service.id,
            assigned_by_user_id=assignment.assigned_by_user_id,
            released_by_user_id=assignment.released_by_user_id,
            assigned_at=assignment.assigned_at,
            released_at=assignment.released_at,
        )

    async def release_counter_assignment(
        self,
        *,
        facility_id: uuid.UUID,
        assignment_id: uuid.UUID,
        actor: User,
        note: str | None = None,
    ) -> CounterAssignmentResponse:
        await self.access.require_facility_manager(actor, facility_id)

        # Non-locking scalar lookup so locks follow canonical total order:
        # FacilityMembership -> CounterAssignment (never locks unrelated Counter row).
        ref = (
            await self.session.execute(
                select(
                    CounterAssignment.facility_membership_id,
                    FacilityMembership.location_id,
                    Counter.service_id,
                )
                .join(
                    FacilityMembership,
                    FacilityMembership.id == CounterAssignment.facility_membership_id,
                )
                .join(Counter, Counter.id == CounterAssignment.counter_id)
                .where(CounterAssignment.id == assignment_id)
            )
        ).one_or_none()
        if not ref or ref[1] != facility_id:
            raise ResourceNotFoundError("CounterAssignment", str(assignment_id))

        membership_id, _, svc_id = ref

        # 1. Lock FacilityMembership first (matches update_membership & revoke_membership).
        membership = (
            await self.session.execute(
                select(FacilityMembership)
                .where(FacilityMembership.id == membership_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not membership or membership.location_id != facility_id:
            raise ResourceNotFoundError("CounterAssignment", str(assignment_id))

        # 2. Lock CounterAssignment row.
        assignment = (
            await self.session.execute(
                select(CounterAssignment)
                .where(CounterAssignment.id == assignment_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not assignment:
            raise ResourceNotFoundError("CounterAssignment", str(assignment_id))

        if assignment.released_at is None:
            assignment.released_at = datetime.now(UTC)
            assignment.released_by_user_id = actor.id
            await self._record_audit(
                actor_user_id=actor.id,
                entity_type="counter_assignment",
                entity_id=assignment.id,
                action="counter_assignment.released",
                changes={
                    "location_id": str(facility_id),
                    "counter_id": str(assignment.counter_id),
                    "facility_membership_id": str(membership.id),
                },
                note=note,
            )

        await self.session.commit()
        await self.session.refresh(assignment)

        return CounterAssignmentResponse(
            id=assignment.id,
            counter_id=assignment.counter_id,
            facility_membership_id=assignment.facility_membership_id,
            user_id=membership.user_id,
            service_id=svc_id,
            assigned_by_user_id=assignment.assigned_by_user_id,
            released_by_user_id=assignment.released_by_user_id,
            assigned_at=assignment.assigned_at,
            released_at=assignment.released_at,
        )

    async def audit_counter_created(
        self, *, actor_user_id: uuid.UUID, counter: Counter, location_id: uuid.UUID
    ) -> None:
        """Records counter creation in the immutable audit ledger."""
        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="counter",
            entity_id=counter.id,
            action="counter.created",
            changes={
                "location_id": str(location_id),
                "service_id": str(counter.service_id),
                "name": counter.name,
                "status": counter.status,
            },
        )
        await self.session.commit()

    async def resolve_location_for_service(self, service_id: uuid.UUID) -> Location:
        stmt = (
            select(Location)
            .join(Service, Service.location_id == Location.id)
            .where(Service.id == service_id)
        )
        loc = (await self.session.execute(stmt)).scalar_one_or_none()
        if not loc:
            raise ResourceNotFoundError("Service", str(service_id))
        return loc


async def lock_and_validate_inactive_user_membership_revocation(
    session: AsyncSession, user_id: uuid.UUID
) -> int:
    """Helper available for future user-deactivation hooks (releases active assignments)."""
    now = datetime.now(UTC)
    res = await session.execute(
        update(CounterAssignment)
        .where(
            CounterAssignment.facility_membership_id.in_(
                select(FacilityMembership.id).where(FacilityMembership.user_id == user_id)
            ),
            CounterAssignment.released_at.is_(None),
        )
        .values(released_at=now)
    )
    return int(res.rowcount or 0)
