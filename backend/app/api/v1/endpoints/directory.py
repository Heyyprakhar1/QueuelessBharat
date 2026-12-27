"""Public Citizen Directory and ADMIN Directory Management endpoints."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_admin
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_admin_mutation,
    rate_limit_admin_read,
    rate_limit_directory_public,
    rate_limit_directory_search,
)
from app.db.session import get_db
from app.domain.enums import (
    DataProvenance,
    FacilityOwnership,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    VerificationStatus,
)
from app.domain.models import User
from app.schemas.directory import (
    AdminDirectorySummaryResponse,
    AdminFacilityCreate,
    AdminFacilityResponse,
    AdminFacilityUpdate,
    AdminPublicationUpdateRequest,
    AdminServiceCreate,
    AdminServiceResponse,
    AdminServiceUpdate,
    AdminVerificationReviewRequest,
    DirectoryAuditLogResponse,
    DirectoryCitySummary,
    DirectoryFacilityPublic,
    DirectoryServicePublic,
    PaginatedResponse,
)
from app.services.directory_service import DirectoryService

public_router = APIRouter(prefix="/directory", tags=["Civic Directory"])
admin_router = APIRouter(prefix="/admin/directory", tags=["Admin Directory"])


# ----------------------------------------------------------------------
# Public Citizen Directory Endpoints
# ----------------------------------------------------------------------
@public_router.get(
    "/cities",
    response_model=list[DirectoryCitySummary],
    dependencies=[Depends(rate_limit_directory_public)],
)
async def list_directory_cities(
    db: Annotated[AsyncSession, Depends(get_db)],
    include_simulated: Annotated[
        bool,
        Query(description="Include simulated fixtures (development/test only)"),
    ] = False,
) -> list[DirectoryCitySummary]:
    """List cities with published directory facilities restricted by deployment policy."""
    service = DirectoryService(db)
    return await service.list_public_cities(include_simulated=include_simulated)


@public_router.get(
    "/facilities",
    response_model=PaginatedResponse[DirectoryFacilityPublic],
    dependencies=[Depends(rate_limit_directory_search)],
)
async def list_directory_facilities(
    db: Annotated[AsyncSession, Depends(get_db)],
    city: Annotated[str | None, Query(max_length=100)] = None,
    state: Annotated[str | None, Query(max_length=100)] = None,
    q: Annotated[
        str | None,
        Query(max_length=120, description="Search facility name, address, or service name"),
    ] = None,
    category: LocationCategory | None = None,
    ownership_type: FacilityOwnership | None = None,
    verification_status: VerificationStatus | None = None,
    partnership_status: PartnershipStatus | None = None,
    include_simulated: Annotated[
        bool,
        Query(description="Include simulated fixtures (development/test only)"),
    ] = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[DirectoryFacilityPublic]:
    """Paginated search and filtering over published civic directory facilities."""
    service = DirectoryService(db)
    return await service.list_public_facilities(
        city=city,
        state=state,
        q=q,
        category=category,
        ownership_type=ownership_type,
        verification_status=verification_status,
        partnership_status=partnership_status,
        include_simulated=include_simulated,
        limit=limit,
        offset=offset,
    )


@public_router.get(
    "/facilities/{slug}",
    response_model=DirectoryFacilityPublic,
    dependencies=[Depends(rate_limit_directory_public)],
)
async def get_directory_facility(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    include_simulated: Annotated[
        bool,
        Query(description="Include simulated fixtures (development/test only)"),
    ] = False,
) -> DirectoryFacilityPublic:
    """Retrieve public directory details for a facility by its stable unique slug."""
    service = DirectoryService(db)
    return await service.get_public_facility_by_slug(slug, include_simulated=include_simulated)


@public_router.get(
    "/facilities/{slug}/services",
    response_model=PaginatedResponse[DirectoryServicePublic],
    dependencies=[Depends(rate_limit_directory_public)],
)
async def list_directory_facility_services(
    slug: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    include_simulated: Annotated[
        bool,
        Query(description="Include simulated fixtures (development/test only)"),
    ] = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[DirectoryServicePublic]:
    """List published directory services associated with a facility slug."""
    service = DirectoryService(db)
    return await service.list_public_facility_services(
        slug,
        include_simulated=include_simulated,
        limit=limit,
        offset=offset,
    )


# ----------------------------------------------------------------------
# Administrative Directory Endpoints (ADMIN only)
# ----------------------------------------------------------------------
@admin_router.get("/summary", response_model=AdminDirectorySummaryResponse)
async def admin_get_directory_summary(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminDirectorySummaryResponse:
    """Database-level aggregate directory KPIs separating real and simulated records."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_read)
    service = DirectoryService(db)
    return await service.admin_get_directory_summary()


@admin_router.get("/facilities", response_model=PaginatedResponse[AdminFacilityResponse])
async def admin_list_facilities(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    city: Annotated[str | None, Query(max_length=100)] = None,
    q: Annotated[str | None, Query(max_length=120)] = None,
    category: LocationCategory | None = None,
    ownership_type: FacilityOwnership | None = None,
    verification_status: VerificationStatus | None = None,
    partnership_status: PartnershipStatus | None = None,
    publication_status: PublicationStatus | None = None,
    data_provenance: DataProvenance | None = None,
    include_archived: bool = True,
    include_simulated: bool = True,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[AdminFacilityResponse]:
    """List directory facilities across all publication, verification, and provenance states."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_read)
    service = DirectoryService(db)
    return await service.admin_list_facilities(
        city=city,
        q=q,
        category=category,
        ownership_type=ownership_type,
        verification_status=verification_status,
        partnership_status=partnership_status,
        publication_status=publication_status,
        data_provenance=data_provenance,
        include_archived=include_archived,
        include_simulated=include_simulated,
        limit=limit,
        offset=offset,
    )


@admin_router.post(
    "/facilities",
    response_model=AdminFacilityResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_facility(
    data: AdminFacilityCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminFacilityResponse:
    """Create a directory facility (defaults to draft, unverified, unpartnered)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_create_facility(data, actor_user_id=current_admin.id)


@admin_router.get("/facilities/{facility_id}", response_model=AdminFacilityResponse)
async def admin_get_facility(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminFacilityResponse:
    """Retrieve administrative details for a directory facility."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_read)
    service = DirectoryService(db)
    return await service.admin_get_facility(facility_id)


@admin_router.patch("/facilities/{facility_id}", response_model=AdminFacilityResponse)
async def admin_update_facility(
    facility_id: uuid.UUID,
    data: AdminFacilityUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminFacilityResponse:
    """Update directory facility metadata (never grants partnership privileges)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_update_facility(facility_id, data, actor_user_id=current_admin.id)


@admin_router.post("/facilities/{facility_id}/review", response_model=AdminFacilityResponse)
async def admin_review_facility(
    facility_id: uuid.UUID,
    data: AdminVerificationReviewRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminFacilityResponse:
    """Record a directory verification review decision (never grants partnership)."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_review_facility(facility_id, data, actor_user_id=current_admin.id)


@admin_router.post("/facilities/{facility_id}/publication", response_model=AdminFacilityResponse)
async def admin_set_facility_publication(
    facility_id: uuid.UUID,
    data: AdminPublicationUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminFacilityResponse:
    """Publish, unpublish (draft), or non-destructively archive a directory facility."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_set_facility_publication(
        facility_id, data, actor_user_id=current_admin.id
    )


@admin_router.get(
    "/facilities/{facility_id}/services",
    response_model=PaginatedResponse[AdminServiceResponse],
)
async def admin_list_facility_services(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    include_archived: bool = True,
    include_simulated: bool = True,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[AdminServiceResponse]:
    """List services associated with a facility across draft, published, and archived states."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_read)
    service = DirectoryService(db)
    return await service.admin_list_facility_services(
        facility_id,
        include_archived=include_archived,
        include_simulated=include_simulated,
        limit=limit,
        offset=offset,
    )


@admin_router.post(
    "/facilities/{facility_id}/services",
    response_model=AdminServiceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_service(
    facility_id: uuid.UUID,
    data: AdminServiceCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminServiceResponse:
    """Create a directory service record under a facility."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_create_service(facility_id, data, actor_user_id=current_admin.id)


@admin_router.patch("/services/{service_id}", response_model=AdminServiceResponse)
async def admin_update_service(
    service_id: uuid.UUID,
    data: AdminServiceUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminServiceResponse:
    """Update directory service metadata."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_update_service(service_id, data, actor_user_id=current_admin.id)


@admin_router.post("/services/{service_id}/review", response_model=AdminServiceResponse)
async def admin_review_service(
    service_id: uuid.UUID,
    data: AdminVerificationReviewRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminServiceResponse:
    """Record a directory verification review decision for a service."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_review_service(service_id, data, actor_user_id=current_admin.id)


@admin_router.post("/services/{service_id}/publication", response_model=AdminServiceResponse)
async def admin_set_service_publication(
    service_id: uuid.UUID,
    data: AdminPublicationUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> AdminServiceResponse:
    """Publish, unpublish (draft), or non-destructively archive a directory service."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    service = DirectoryService(db)
    return await service.admin_set_service_publication(
        service_id, data, actor_user_id=current_admin.id
    )


@admin_router.get("/audit-logs", response_model=PaginatedResponse[DirectoryAuditLogResponse])
async def admin_list_audit_logs(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    entity_type: Annotated[str | None, Query(max_length=32)] = None,
    entity_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PaginatedResponse[DirectoryAuditLogResponse]:
    """List immutable audit log records for privileged directory mutations."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_read)
    service = DirectoryService(db)
    return await service.admin_list_audit_logs_with_provenance(
        entity_type=entity_type,
        entity_id=entity_id,
        limit=limit,
        offset=offset,
    )
