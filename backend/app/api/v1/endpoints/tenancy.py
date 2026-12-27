"""Minimal Phase 2B facility membership and counter assignment management endpoints."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_operator
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_operations_mutation,
    rate_limit_operator_read,
)
from app.db.session import get_db
from app.domain.models import User
from app.schemas.directory import PaginatedResponse
from app.schemas.tenancy import (
    CounterAssignmentCreate,
    CounterAssignmentReleaseRequest,
    CounterAssignmentResponse,
    FacilityMembershipCreate,
    FacilityMembershipResponse,
    FacilityMembershipRevokeRequest,
    FacilityMembershipUpdate,
)
from app.services.tenancy_service import TenancyService

router = APIRouter(prefix="/facilities", tags=["Facility Tenancy"])


@router.get(
    "/{facility_id}/memberships",
    response_model=PaginatedResponse[FacilityMembershipResponse],
)
async def list_facility_memberships(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    include_inactive: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[FacilityMembershipResponse]:
    """List memberships scoped strictly to `facility_id` (ADMIN or facility manager)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = TenancyService(db)
    return await svc.list_memberships(
        facility_id=facility_id,
        actor=current_user,
        include_inactive=include_inactive,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/{facility_id}/memberships",
    response_model=FacilityMembershipResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_facility_membership(
    facility_id: uuid.UUID,
    data: FacilityMembershipCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> FacilityMembershipResponse:
    """Grant a facility-scoped membership (never grants platform ADMIN or activates partners)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = TenancyService(db)
    return await svc.create_membership(facility_id=facility_id, data=data, actor=current_user)


@router.patch(
    "/{facility_id}/memberships/{membership_id}",
    response_model=FacilityMembershipResponse,
)
async def update_facility_membership(
    facility_id: uuid.UUID,
    membership_id: uuid.UUID,
    data: FacilityMembershipUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> FacilityMembershipResponse:
    """Update a facility membership within strict least-privilege scope."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = TenancyService(db)
    return await svc.update_membership(
        facility_id=facility_id,
        membership_id=membership_id,
        data=data,
        actor=current_user,
    )


@router.post(
    "/{facility_id}/memberships/{membership_id}/revoke",
    response_model=FacilityMembershipResponse,
)
async def revoke_facility_membership(
    facility_id: uuid.UUID,
    membership_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: FacilityMembershipRevokeRequest | None = None,
) -> FacilityMembershipResponse:
    """Non-destructively revoke a facility membership and release active counter assignments."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = TenancyService(db)
    return await svc.revoke_membership(
        facility_id=facility_id,
        membership_id=membership_id,
        actor=current_user,
        note=data.note if data else None,
    )


@router.get(
    "/{facility_id}/counter-assignments",
    response_model=PaginatedResponse[CounterAssignmentResponse],
)
async def list_counter_assignments(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    include_released: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[CounterAssignmentResponse]:
    """List counter assignments strictly scoped to `facility_id`."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operator_read)
    svc = TenancyService(db)
    return await svc.list_counter_assignments(
        facility_id=facility_id,
        actor=current_user,
        include_released=include_released,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/{facility_id}/counter-assignments",
    response_model=CounterAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_counter_assignment(
    facility_id: uuid.UUID,
    data: CounterAssignmentCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> CounterAssignmentResponse:
    """Bind an active facility membership to a single counter window (atomic, conflict-safe)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = TenancyService(db)
    return await svc.create_counter_assignment(
        facility_id=facility_id, data=data, actor=current_user
    )


@router.post(
    "/{facility_id}/counter-assignments/{assignment_id}/release",
    response_model=CounterAssignmentResponse,
)
async def release_counter_assignment(
    facility_id: uuid.UUID,
    assignment_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: CounterAssignmentReleaseRequest | None = None,
) -> CounterAssignmentResponse:
    """Non-destructively release an active counter assignment."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    svc = TenancyService(db)
    return await svc.release_counter_assignment(
        facility_id=facility_id,
        assignment_id=assignment_id,
        actor=current_user,
        note=data.note if data else None,
    )
