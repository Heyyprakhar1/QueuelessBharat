"""Platform ADMIN-only partnership onboarding, readiness, and lifecycle endpoints (Phase 2D)."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_admin
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_admin_read,
    rate_limit_operations_mutation,
)
from app.db.session import get_db
from app.domain.models import User
from app.schemas.directory import PaginatedResponse
from app.schemas.partnerships import (
    PartnershipApplicationCreate,
    PartnershipApplicationListItem,
    PartnershipApplicationResponse,
    PartnershipApplicationStatus,
    PartnershipApplicationStatusUpdate,
    PartnershipReadinessResponse,
    PartnershipTransitionRequest,
    PartnershipTransitionResponse,
    VerifyRepresentativeRequest,
)
from app.services.partnership_service import PartnershipService

router = APIRouter(prefix="/admin/partnerships", tags=["Partner Onboarding (Admin)"])


@router.get(
    "/applications",
    response_model=PaginatedResponse[PartnershipApplicationListItem],
)
async def list_partnership_applications(
    db: Annotated[AsyncSession, Depends(get_db)],
    _current_admin: Annotated[User, Depends(get_current_admin)],
    status_filter: Annotated[PartnershipApplicationStatus | None, Query(alias="status")] = None,
    location_id: uuid.UUID | None = None,
    include_simulated: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[PartnershipApplicationListItem]:
    """List partnership applications across facilities with facility context (Admin only)."""
    await enforce_authenticated_rate_limit(_current_admin.id, rate_limit_admin_read)
    svc = PartnershipService(db)
    return await svc.list_applications(
        status_filter=status_filter,
        location_id=location_id,
        include_simulated=include_simulated,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/applications",
    response_model=PartnershipApplicationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_partnership_application(
    data: PartnershipApplicationCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> PartnershipApplicationResponse:
    """Create a minimal admin-assisted partnership application (no sensitive identity docs)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_operations_mutation)
    svc = PartnershipService(db)
    app_row = await svc.create_application(data=data, actor=current_admin)
    return PartnershipApplicationResponse.model_validate(app_row)


@router.get(
    "/facilities/{facility_id}/applications",
    response_model=list[PartnershipApplicationResponse],
)
async def list_facility_applications(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _current_admin: Annotated[User, Depends(get_current_admin)],
) -> list[PartnershipApplicationResponse]:
    """List partnership applications recorded for a facility (Admin only)."""
    await enforce_authenticated_rate_limit(_current_admin.id, rate_limit_admin_read)
    svc = PartnershipService(db)
    rows = await svc.list_applications_for_facility(facility_id)
    return [PartnershipApplicationResponse.model_validate(r) for r in rows]


@router.post(
    "/applications/{application_id}/verify-representative",
    response_model=PartnershipApplicationResponse,
)
async def verify_partnership_representative(
    application_id: uuid.UUID,
    data: VerifyRepresentativeRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> PartnershipApplicationResponse:
    """Record admin attestation verifying the authorized representative (Admin only)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_operations_mutation)
    svc = PartnershipService(db)
    app_row = await svc.verify_representative(app_id=application_id, data=data, actor=current_admin)
    return PartnershipApplicationResponse.model_validate(app_row)


@router.patch(
    "/applications/{application_id}/status",
    response_model=PartnershipApplicationResponse,
)
async def update_partnership_application_status(
    application_id: uuid.UUID,
    data: PartnershipApplicationStatusUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> PartnershipApplicationResponse:
    """Advance review status of a partnership application (Admin only)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_operations_mutation)
    svc = PartnershipService(db)
    app_row = await svc.update_application_status(
        app_id=application_id, data=data, actor=current_admin
    )
    return PartnershipApplicationResponse.model_validate(app_row)


@router.get(
    "/facilities/{facility_id}/readiness",
    response_model=PartnershipReadinessResponse,
)
async def get_facility_operational_readiness(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _current_admin: Annotated[User, Depends(get_current_admin)],
) -> PartnershipReadinessResponse:
    """Evaluate authoritative operational readiness (never auto-activates a partnership)."""
    await enforce_authenticated_rate_limit(_current_admin.id, rate_limit_admin_read)
    svc = PartnershipService(db)
    return await svc.evaluate_readiness(facility_id)


@router.post(
    "/facilities/{facility_id}/transition",
    response_model=PartnershipTransitionResponse,
)
async def transition_facility_partnership(
    facility_id: uuid.UUID,
    data: PartnershipTransitionRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> PartnershipTransitionResponse:
    """Perform an explicit audited partnership lifecycle transition (Admin only)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_operations_mutation)
    svc = PartnershipService(db)
    return await svc.transition_partnership(
        facility_id=facility_id,
        target_status=data.target_status,
        reason=data.reason,
        actor=current_admin,
    )
