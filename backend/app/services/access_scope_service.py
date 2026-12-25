"""Centralized, database-authoritative facility authorization policy (Phase 2B).

Design principles:
- Always evaluates trustworthy current PostgreSQL state — never stale JWT claims.
- Real operational resources (`location` or `service` not `'simulated'`) ALWAYS require
  an active `FacilityMembership` for non-ADMIN accounts, failing closed otherwise.
- Inactive or revoked memberships NEVER fall back to legacy `users.assigned_service_id`.
- Legacy `users.assigned_service_id` fallback is strictly limited to an explicit
  allowlist (`development`, `test`) when BOTH facility and service have
  `data_provenance == 'simulated'` and NO membership row exists.
- Counter-bound queue mutations (`start`, `complete`) require an active counter
  assignment for scoped `OPERATOR` memberships, resolve the operator's counter
  server-side when omitted on `start`, reject conflicting client-supplied counter IDs,
  and validate `complete` against the persisted open `ServiceSession.counter_id`.
- Mutating counter-bound checks acquire `FOR SHARE` row locks on `FacilityMembership`
  and `CounterAssignment` in canonical lock order (`FacilityMembership` ->
  `CounterAssignment` -> `QueueSession` -> `ServiceSession`) to serialize against
  concurrent revocation, service reassignment, or assignment release without deadlocks.
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import FacilityRole, QueueSessionStatus, UserRole
from app.domain.exceptions import OperationNotPermittedError, ResourceNotFoundError
from app.domain.models import (
    Counter,
    CounterAssignment,
    FacilityMembership,
    Location,
    QueueSession,
    Service,
    ServiceSession,
    User,
)
from app.services.provenance import (
    is_fully_simulated_fixture,
    is_simulated_environment,
)


@dataclass(frozen=True, slots=True)
class AccessContext:
    """Resolved server-side authorization outcome for a scoped request."""

    user: User
    is_admin: bool
    membership: FacilityMembership | None = None
    active_counter_assignment: CounterAssignment | None = None
    resolved_counter_id: uuid.UUID | None = None
    used_legacy_simulated_fallback: bool = False


class AccessScopeService:
    """Single authoritative policy evaluator for facility, service, counter, and queue access."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    @staticmethod
    def _is_simulated_fallback_env() -> bool:
        return is_simulated_environment()

    @classmethod
    def _is_legacy_simulated_fallback_allowed(cls, location: Location, service: Service) -> bool:
        """Allows legacy `users.assigned_service_id` ONLY for fully simulated dev/test fixtures.

        Mixed-provenance records (e.g., simulated facility with unverified/real service,
        or real facility with simulated service) ALWAYS require an explicit active membership.
        """
        return cls._is_simulated_fallback_env() and is_fully_simulated_fixture(location, service)

    @staticmethod
    def _assert_active_user(user: User) -> None:
        if not user.is_active:
            raise OperationNotPermittedError("Forbidden: User account is inactive.")

    async def _get_membership(
        self,
        user_id: uuid.UUID,
        location_id: uuid.UUID,
        *,
        for_share: bool = False,
    ) -> FacilityMembership | None:
        stmt = select(FacilityMembership).where(
            FacilityMembership.user_id == user_id,
            FacilityMembership.location_id == location_id,
        )
        if for_share:
            stmt = stmt.with_for_update(read=True).execution_options(populate_existing=True)
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def _get_active_counter_assignment(
        self,
        membership_id: uuid.UUID,
        *,
        for_share: bool = False,
    ) -> CounterAssignment | None:
        stmt = select(CounterAssignment).where(
            CounterAssignment.facility_membership_id == membership_id,
            CounterAssignment.released_at.is_(None),
        )
        if for_share:
            stmt = stmt.with_for_update(read=True).execution_options(populate_existing=True)
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def _load_service_and_location(self, service_id: uuid.UUID) -> tuple[Service, Location]:
        stmt = (
            select(Service, Location)
            .join(Location, Service.location_id == Location.id)
            .where(Service.id == service_id)
        )
        row = (await self.session.execute(stmt)).one_or_none()
        if not row:
            raise ResourceNotFoundError("Service", str(service_id))
        return row[0], row[1]

    async def require_facility_manager(self, user: User, location_id: uuid.UUID) -> AccessContext:
        """Requires platform ADMIN or active FACILITY_MANAGER membership for `location_id`."""
        self._assert_active_user(user)
        location = (
            await self.session.execute(select(Location).where(Location.id == location_id))
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Location", str(location_id))

        if user.role == UserRole.ADMIN:
            return AccessContext(user=user, is_admin=True)

        if user.role != UserRole.OPERATOR:
            raise OperationNotPermittedError("Forbidden: Facility management permissions required.")

        membership = await self._get_membership(user.id, location_id)
        if not membership or not membership.is_active or membership.revoked_at is not None:
            raise OperationNotPermittedError(
                "Forbidden: Active facility membership is required for this facility."
            )
        if membership.facility_role != FacilityRole.FACILITY_MANAGER:
            raise OperationNotPermittedError(
                "Forbidden: Facility manager role is required for this action."
            )
        return AccessContext(user=user, is_admin=False, membership=membership)

    async def require_service_access(
        self,
        user: User,
        service_id: uuid.UUID,
        *,
        require_manager: bool = False,
        counter_id: uuid.UUID | None = None,
        require_counter: bool = False,
        lock_for_mutation: bool = False,
    ) -> AccessContext:
        """Authorizes access to a service (and optional/required counter) from current DB state."""
        self._assert_active_user(user)
        service, location = await self._load_service_and_location(service_id)

        if user.role == UserRole.ADMIN:
            if counter_id is not None:
                await self._validate_counter_belongs_to_service(counter_id, service.id)
            return AccessContext(
                user=user,
                is_admin=True,
                resolved_counter_id=counter_id,
            )

        if user.role != UserRole.OPERATOR:
            raise OperationNotPermittedError(
                "Forbidden: Staff credentials are required for this service."
            )

        membership = await self._get_membership(user.id, location.id, for_share=lock_for_mutation)
        if membership is not None:
            # Explicit membership row ALWAYS governs — revoked/inactive NEVER falls back.
            if not membership.is_active or membership.revoked_at is not None:
                raise OperationNotPermittedError(
                    "Forbidden: Facility membership is inactive or revoked."
                )

            if membership.facility_role == FacilityRole.FACILITY_MANAGER:
                if counter_id is not None:
                    await self._validate_counter_belongs_to_service(counter_id, service.id)
                return AccessContext(
                    user=user,
                    is_admin=False,
                    membership=membership,
                    resolved_counter_id=counter_id,
                )

            if require_manager:
                raise OperationNotPermittedError(
                    "Forbidden: Facility manager role is required for this action."
                )

            if membership.assigned_service_id != service.id:
                raise OperationNotPermittedError(
                    "Forbidden: Operator is not assigned to this service."
                )

            active_ca = await self._get_active_counter_assignment(
                membership.id, for_share=lock_for_mutation
            )
            if counter_id is not None:
                await self._validate_counter_belongs_to_service(counter_id, service.id)
                if active_ca is None:
                    raise OperationNotPermittedError(
                        "Forbidden: Operator has no active counter assignment."
                    )
                if active_ca.counter_id != counter_id:
                    raise OperationNotPermittedError(
                        "Forbidden: Operator is assigned to a different counter."
                    )
                resolved_counter_id: uuid.UUID | None = counter_id
            elif require_counter:
                if active_ca is None:
                    raise OperationNotPermittedError(
                        "Forbidden: Active counter assignment is required for this action."
                    )
                resolved_counter_id = active_ca.counter_id
            else:
                resolved_counter_id = active_ca.counter_id if active_ca is not None else None

            return AccessContext(
                user=user,
                is_admin=False,
                membership=membership,
                active_counter_assignment=active_ca,
                resolved_counter_id=resolved_counter_id,
            )

        # No membership row exists for (user, location).
        if require_manager:
            raise OperationNotPermittedError(
                "Forbidden: Facility manager membership is required for this action."
            )

        # Strictly isolated dev/test simulated compatibility only (never mixed provenance).
        if self._is_legacy_simulated_fallback_allowed(location, service):
            if user.assigned_service_id == service.id:
                if counter_id is not None:
                    await self._validate_counter_belongs_to_service(counter_id, service.id)
                return AccessContext(
                    user=user,
                    is_admin=False,
                    resolved_counter_id=counter_id,
                    used_legacy_simulated_fallback=True,
                )

        raise OperationNotPermittedError(
            "Forbidden: Active facility membership is required to access this service."
        )

    async def _validate_counter_belongs_to_service(
        self, counter_id: uuid.UUID, service_id: uuid.UUID
    ) -> Counter:
        counter = (
            await self.session.execute(select(Counter).where(Counter.id == counter_id))
        ).scalar_one_or_none()
        if not counter:
            raise ResourceNotFoundError("Counter", str(counter_id))
        if counter.service_id != service_id:
            raise OperationNotPermittedError(
                "Forbidden: Counter does not belong to the authorized service."
            )
        return counter

    async def require_queue_session_access(
        self,
        user: User,
        queue_session: QueueSession,
        *,
        action: str = "view",
        counter_id: uuid.UUID | None = None,
        require_counter: bool = False,
        verify_active_service_session_counter: bool = False,
        lock_for_mutation: bool = False,
    ) -> AccessContext:
        """Authorizes queue session access (citizen ownership OR facility-scoped staff)."""
        self._assert_active_user(user)

        if user.role == UserRole.ADMIN:
            if counter_id is not None:
                await self._validate_counter_belongs_to_service(
                    counter_id, queue_session.service_id
                )
            return AccessContext(
                user=user,
                is_admin=True,
                resolved_counter_id=counter_id,
            )

        if user.role == UserRole.CITIZEN:
            is_owner = queue_session.user_uuid is not None and queue_session.user_uuid == user.id
            if not is_owner:
                raise OperationNotPermittedError(
                    f"Forbidden: You are not authorized to {action} this queue session"
                )
            return AccessContext(user=user, is_admin=False)

        if user.role == UserRole.OPERATOR:
            ctx = await self.require_service_access(
                user,
                queue_session.service_id,
                counter_id=counter_id,
                require_counter=require_counter,
                lock_for_mutation=lock_for_mutation,
            )
            if (
                verify_active_service_session_counter
                and not ctx.used_legacy_simulated_fallback
                and ctx.membership is not None
                and ctx.membership.facility_role == FacilityRole.OPERATOR
                and queue_session.status
                in (QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)
            ):
                if queue_session.active_counter_id is not None:
                    if (
                        ctx.active_counter_assignment is None
                        or queue_session.active_counter_id
                        != ctx.active_counter_assignment.counter_id
                    ):
                        raise OperationNotPermittedError(
                            "Forbidden: Active session is assigned to a different counter."
                        )
                elif queue_session.status == QueueSessionStatus.IN_SERVICE:
                    active_ss = (
                        await self.session.execute(
                            select(ServiceSession)
                            .where(
                                ServiceSession.queue_session_id == queue_session.id,
                                ServiceSession.completed_at.is_(None),
                            )
                            .order_by(ServiceSession.started_at.desc())
                            .limit(1)
                        )
                    ).scalar_one_or_none()
                    if active_ss is None or active_ss.counter_id is None:
                        raise OperationNotPermittedError(
                            "Forbidden: Active session has no persisted counter association; "
                            "facility manager or administrator action is required."
                        )
                    if (
                        ctx.active_counter_assignment is None
                        or active_ss.counter_id != ctx.active_counter_assignment.counter_id
                    ):
                        raise OperationNotPermittedError(
                            "Forbidden: Active session is assigned to a different counter."
                        )
                else:
                    raise OperationNotPermittedError(
                        "Forbidden: Called session has no counter reservation; "
                        "facility manager or administrator action is required."
                    )
            return ctx

        raise OperationNotPermittedError("Forbidden: Unauthorized access")

    async def resolve_operator_default_service_id(self, user: User) -> uuid.UUID:
        """Deterministically resolves an operator's default service from current DB state."""
        self._assert_active_user(user)
        memberships = list(
            (
                await self.session.execute(
                    select(FacilityMembership)
                    .where(
                        FacilityMembership.user_id == user.id,
                        FacilityMembership.is_active.is_(True),
                        FacilityMembership.revoked_at.is_(None),
                        FacilityMembership.assigned_service_id.is_not(None),
                    )
                    .order_by(FacilityMembership.created_at.asc(), FacilityMembership.id.asc())
                )
            )
            .scalars()
            .all()
        )
        if memberships:
            return memberships[0].assigned_service_id  # type: ignore[return-value]

        # Check if user has any membership row that was revoked/inactive -> fail closed.
        any_membership = (
            await self.session.execute(
                select(FacilityMembership.id).where(FacilityMembership.user_id == user.id).limit(1)
            )
        ).scalar_one_or_none()
        if any_membership is not None:
            raise OperationNotPermittedError(
                "Forbidden: Facility membership is inactive or revoked."
            )

        # Narrow dev/test simulated fallback only when NO membership row exists.
        if self._is_simulated_fallback_env() and user.assigned_service_id is not None:
            service, location = await self._load_service_and_location(user.assigned_service_id)
            if self._is_legacy_simulated_fallback_allowed(location, service):
                return service.id

        raise OperationNotPermittedError(
            "Forbidden: Operator has no active facility service membership."
        )
