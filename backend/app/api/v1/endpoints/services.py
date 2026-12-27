"""Service and queue observation endpoints."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_admin, get_current_citizen
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    enforce_scoped_rate_limit,
    rate_limit_admin_mutation,
    rate_limit_directory_public,
    rate_limit_observation,
    rate_limit_observation_ip,
    rate_limit_observation_service,
    rate_limit_observation_service_user,
    rate_limit_poll_service,
)
from app.db.session import get_db
from app.domain.enums import ObservationSource
from app.domain.models import User
from app.schemas.queue import (
    QueueStatusResponse,
    WaitObservationCreate,
    WaitObservationResponse,
)
from app.schemas.service import ServiceCreate, ServiceResponse
from app.services.catalog_service import CatalogService
from app.services.estimation_service import EstimationService
from app.services.observation_service import ObservationService

router = APIRouter(prefix="/services", tags=["Services"])


@router.post("", response_model=ServiceResponse, status_code=status.HTTP_201_CREATED)
async def create_service(
    data: ServiceCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_admin)],
) -> ServiceResponse:
    """Register an operational service queue under a location (Admin only)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_admin_mutation)
    catalog = CatalogService(db)
    service = await catalog.create_service(data)
    return ServiceResponse.model_validate(service)


@router.get(
    "",
    response_model=list[ServiceResponse],
    dependencies=[Depends(rate_limit_directory_public)],
)
async def list_services(
    db: Annotated[AsyncSession, Depends(get_db)],
    location_id: Annotated[uuid.UUID | None, Query(description="Filter by location")] = None,
    limit: Annotated[int, Query(description="Maximum services to return", ge=1, le=100)] = 100,
) -> list[ServiceResponse]:
    """List operational services, optionally filtered by location (Public catalog)."""
    catalog = CatalogService(db)
    services = await catalog.list_services(location_id=location_id, limit=limit)
    return [ServiceResponse.model_validate(s) for s in services]


@router.get(
    "/{service_id}",
    response_model=ServiceResponse,
    dependencies=[Depends(rate_limit_directory_public)],
)
async def get_service(
    service_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ServiceResponse:
    """Retrieve details for a specific service (Public catalog)."""
    catalog = CatalogService(db)
    service = await catalog.get_service(service_id)
    return ServiceResponse.model_validate(service)


@router.get(
    "/{service_id}/queue-status",
    response_model=QueueStatusResponse,
    dependencies=[Depends(rate_limit_poll_service)],
)
async def get_queue_status(
    service_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> QueueStatusResponse:
    """Query live queue state and deterministic wait projection (Public monitor)."""
    estimation = EstimationService(db)
    return await estimation.get_service_queue_status(service_id, persist_estimate=False)


@router.post(
    "/{service_id}/observations",
    response_model=WaitObservationResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_observation_ip)],
)
async def submit_observation(
    service_id: uuid.UUID,
    data: WaitObservationCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_citizen)],
) -> WaitObservationResponse:
    """Submit an unverified advisory crowd queue observation (Authenticated citizens/admins)."""
    if data.source != ObservationSource.USER_REPORTED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Public crowdsourced observations must use USER_REPORTED source",
        )
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_observation)
    await enforce_scoped_rate_limit(
        f"{service_id}:u:{current_user.id}", rate_limit_observation_service_user
    )
    await enforce_scoped_rate_limit(str(service_id), rate_limit_observation_service)
    obs_service = ObservationService(db)
    observation = await obs_service.record_observation(
        service_id,
        data,
        submitted_by_user_id=current_user.id,
    )
    return WaitObservationResponse.model_validate(observation)
