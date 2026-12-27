"""Operational reporting and Platform Admin analytics API endpoints (Phase 2F.2).

Authorization:
- Facility reports: strictly active FACILITY_MANAGER of `facility_id` or platform ADMIN.
  Operators (even assigned to a service) and Citizens receive HTTP 403.
- Admin analytics: strictly platform ADMIN.
"""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_admin, get_current_operator
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    rate_limit_admin_analytics,
    rate_limit_reports_export,
    rate_limit_reports_read,
)
from app.db.session import get_db
from app.domain.enums import DataProvenance, PartnershipStatus, PublicationStatus
from app.domain.models import User
from app.schemas.reports import (
    AdminAnalyticsFacilitiesResponse,
    AdminAnalyticsOverviewResponse,
    ExportDataset,
    FacilityCountersReportResponse,
    FacilityDailyReportResponse,
    FacilityHourlyReportResponse,
    FacilityReportSummaryResponse,
    FacilityServicesReportResponse,
)
from app.services.access_scope_service import AccessScopeService
from app.services.reporting_service import ReportingService

_NO_STORE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    "Pragma": "no-cache",
    "Expires": "0",
}

facility_reports_router = APIRouter(
    prefix="/operations/facilities/{facility_id}/reports",
    tags=["Operational Reports"],
)

admin_analytics_router = APIRouter(
    prefix="/admin/analytics",
    tags=["Platform Analytics (Admin)"],
)


def _set_no_store(response: Response) -> None:
    for header, value in _NO_STORE_HEADERS.items():
        response.headers[header] = value


@facility_reports_router.get("/summary", response_model=FacilityReportSummaryResponse)
async def get_facility_report_summary(
    facility_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    start_date: date | None = None,
    end_date: date | None = None,
    service_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> FacilityReportSummaryResponse:
    """Return facility-scoped operational summary separating intake, completion, and live."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_read)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_facility_summary(
        facility_id=facility_id,
        actor=current_user,
        service_ids=service_id,
        start_date=start_date,
        end_date=end_date,
    )


@facility_reports_router.get("/daily", response_model=FacilityDailyReportResponse)
async def get_facility_report_daily(
    facility_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    start_date: date | None = None,
    end_date: date | None = None,
    service_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> FacilityDailyReportResponse:
    """Return bounded daily historical time series (max 93 inclusive facility-local days)."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_read)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_facility_daily(
        facility_id=facility_id,
        actor=current_user,
        service_ids=service_id,
        start_date=start_date,
        end_date=end_date,
    )


@facility_reports_router.get("/hourly", response_model=FacilityHourlyReportResponse)
async def get_facility_report_hourly(
    facility_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    start_date: date | None = None,
    end_date: date | None = None,
    service_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    include_empty: bool = True,
    limit: Annotated[int, Query(ge=1, le=500)] = 168,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> FacilityHourlyReportResponse:
    """Return paginated hourly operational time series respecting timezone and DST boundaries."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_read)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_facility_hourly(
        facility_id=facility_id,
        actor=current_user,
        service_ids=service_id,
        start_date=start_date,
        end_date=end_date,
        include_empty=include_empty,
        limit=limit,
        offset=offset,
    )


@facility_reports_router.get("/services", response_model=FacilityServicesReportResponse)
async def get_facility_report_services(
    facility_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    start_date: date | None = None,
    end_date: date | None = None,
    service_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> FacilityServicesReportResponse:
    """Return paginated service breakdown report within the authorized facility."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_read)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_facility_services(
        facility_id=facility_id,
        actor=current_user,
        service_ids=service_id,
        start_date=start_date,
        end_date=end_date,
        limit=limit,
        offset=offset,
    )


@facility_reports_router.get("/counters", response_model=FacilityCountersReportResponse)
async def get_facility_report_counters(
    facility_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    start_date: date | None = None,
    end_date: date | None = None,
    service_id: Annotated[list[uuid.UUID] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> FacilityCountersReportResponse:
    """Return paginated counter starts, completions, handoffs, and unknown attribution."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_read)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_facility_counters(
        facility_id=facility_id,
        actor=current_user,
        service_ids=service_id,
        start_date=start_date,
        end_date=end_date,
        limit=limit,
        offset=offset,
    )


@facility_reports_router.get("/export.csv")
async def export_facility_report_csv(
    facility_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    dataset: ExportDataset = ExportDataset.DAILY,
    start_date: date | None = None,
    end_date: date | None = None,
    service_id: Annotated[list[uuid.UUID] | None, Query()] = None,
) -> Response:
    """Export privacy-safe, formula-injection-protected aggregate CSV report."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_export)
    svc = ReportingService(db)
    csv_text, filename = await svc.export_facility_csv(
        facility_id=facility_id,
        actor=current_user,
        dataset=dataset,
        service_ids=service_id,
        start_date=start_date,
        end_date=end_date,
    )
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            **_NO_STORE_HEADERS,
        },
    )


@admin_analytics_router.get("/overview", response_model=AdminAnalyticsOverviewResponse)
async def get_admin_analytics_overview(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    start_date: date | None = None,
    end_date: date | None = None,
    include_simulated: bool = False,
    include_mixed_provenance: bool = False,
) -> AdminAnalyticsOverviewResponse:
    """Return Platform Admin cross-facility operational analytics overview."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_analytics)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_admin_analytics_overview(
        start_date=start_date,
        end_date=end_date,
        include_simulated=include_simulated,
        include_mixed_provenance=include_mixed_provenance,
    )


@admin_analytics_router.get("/facilities", response_model=AdminAnalyticsFacilitiesResponse)
async def get_admin_analytics_facilities(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    start_date: date | None = None,
    end_date: date | None = None,
    include_simulated: bool = False,
    include_mixed_provenance: bool = False,
    partnership_status: PartnershipStatus | None = None,
    publication_status: PublicationStatus | None = None,
    data_provenance: DataProvenance | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AdminAnalyticsFacilitiesResponse:
    """Return paginated Platform Admin per-facility analytics using each facility's timezone."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_analytics)
    _set_no_store(response)
    svc = ReportingService(db)
    return await svc.get_admin_analytics_facilities(
        start_date=start_date,
        end_date=end_date,
        include_simulated=include_simulated,
        include_mixed_provenance=include_mixed_provenance,
        partnership_status=partnership_status,
        publication_status=publication_status,
        data_provenance=data_provenance,
        limit=limit,
        offset=offset,
    )
