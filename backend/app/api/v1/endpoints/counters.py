"""Counter window management endpoints."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_operator
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_directory_public,
    rate_limit_operations_mutation,
)
from app.db.session import get_db
from app.domain.models import User
from app.schemas.counter import CounterCreate, CounterResponse
from app.services.access_scope_service import AccessScopeService
from app.services.catalog_service import CatalogService
from app.services.tenancy_service import TenancyService

router = APIRouter(prefix="/counters", tags=["Counters"])


@router.post("", response_model=CounterResponse, status_code=status.HTTP_201_CREATED)
async def create_counter(
    data: CounterCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> CounterResponse:
    """Register a counter window (platform ADMIN or active FACILITY_MANAGER only)."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    access = AccessScopeService(db)
    await access.require_service_access(current_user, data.service_id, require_manager=True)

    catalog = CatalogService(db)
    counter = await catalog.create_counter(data)
    tenancy = TenancyService(db)
    location = await tenancy.resolve_location_for_service(counter.service_id)
    await tenancy.audit_counter_created(
        actor_user_id=current_user.id, counter=counter, location_id=location.id
    )
    return CounterResponse.model_validate(counter)


@router.get(
    "",
    response_model=list[CounterResponse],
    dependencies=[Depends(rate_limit_directory_public)],
)
async def list_counters(
    db: Annotated[AsyncSession, Depends(get_db)],
    service_id: Annotated[uuid.UUID | None, Query(description="Filter by service")] = None,
    limit: Annotated[int, Query(description="Maximum counters to return", ge=1, le=100)] = 100,
) -> list[CounterResponse]:
    """List counters, optionally filtered by service (Public catalog)."""
    catalog = CatalogService(db)
    counters = await catalog.list_counters(service_id=service_id, limit=limit)
    return [CounterResponse.model_validate(c) for c in counters]
