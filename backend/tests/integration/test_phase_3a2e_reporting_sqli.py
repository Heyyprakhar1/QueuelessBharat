"""Phase 3A.2E SQL injection regression tests for ReportingService B608 queries."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    QueueSessionStatus,
    ServiceStatus,
)
from app.domain.models import Location, QueueSession, Service
from app.services.reporting_service import (
    ReportingService,
    resolve_date_window,
    resolve_timezone,
)


@pytest.mark.asyncio
class TestReportingB608SqlSafety:
    async def test_build_tz_or_predicate_enforces_strict_allowlists(self, db_session: AsyncSession):
        svc = ReportingService(db_session)
        tz = resolve_timezone("Asia/Kolkata")
        now_utc = datetime.now(UTC)
        win = resolve_date_window(None, None, tz, now_utc)
        svcs_by_tz = {"Asia/Kolkata": (win, [uuid.uuid4()])}

        with pytest.raises(ValueError, match="Disallowed timestamp column"):
            svc._build_tz_or_predicate(svcs_by_tz, "qs.completed_at) OR 1=1 --")

        with pytest.raises(ValueError, match="Disallowed service column"):
            svc._build_tz_or_predicate(
                svcs_by_tz,
                "qs.completed_at",
                svc_col="qs.service_id = qs.service_id OR 1=1 --",
            )

        with pytest.raises(ValueError, match="Disallowed parameter prefix"):
            svc._build_tz_or_predicate(
                svcs_by_tz,
                "qs.completed_at",
                prefix="leg; DROP TABLE queue_sessions; --",
            )

        sql, params, bindparams = svc._build_tz_or_predicate(
            svcs_by_tz, "qs.completed_at", svc_col="qs.service_id", prefix="cmp"
        )
        assert sql == (
            "(qs.service_id = ANY(:cmp_sids_0) "
            "AND qs.completed_at >= :cmp_u1_0 "
            "AND qs.completed_at < :cmp_u2_0)"
        )
        assert set(params.keys()) == {"cmp_sids_0", "cmp_u1_0", "cmp_u2_0"}
        assert len(bindparams) == 1

    async def test_admin_analytics_queries_resist_sqli_payloads(self, db_session: AsyncSession):
        now_utc = datetime.now(UTC)
        loc = Location(
            name="Test Facility ' OR 1=1; --",
            slug=f"sqli-test-{uuid.uuid4().hex[:8]}",
            category=LocationCategory.GOVERNMENT_OFFICE,
            address="1 Civic Way",
            city="Pune' UNION SELECT 1--",
            city_code="PNQ",
            state="Maharashtra",
            state_code="MH",
            timezone="Asia/Kolkata'; DROP TABLE locations; --",
            status=LocationStatus.ACTIVE,
            partnership_status=PartnershipStatus.ACTIVE_PARTNER,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.VERIFIED_SOURCE,
        )
        db_session.add(loc)
        await db_session.flush()

        service = Service(
            location_id=loc.id,
            name="Renewal'; DROP TABLE queue_sessions; --",
            status=ServiceStatus.ACTIVE,
        )
        db_session.add(service)
        await db_session.flush()

        # Legacy row (issued_date IS NULL) hits `leg`/`fleg` queries;
        # completed row hits `cmp`/`fcmp` queries.
        legacy_qs = QueueSession(
            service_id=service.id,
            user_id="sqli-legacy-user",
            token_code="L001",
            status=QueueSessionStatus.WAITING,
            checked_in_at=now_utc - timedelta(minutes=10),
            issued_date=None,
        )
        completed_qs = QueueSession(
            service_id=service.id,
            user_id="sqli-completed-user",
            token_code="C001",
            status=QueueSessionStatus.COMPLETED,
            checked_in_at=now_utc - timedelta(minutes=30),
            service_started_at=now_utc - timedelta(minutes=20),
            completed_at=now_utc - timedelta(minutes=5),
            issued_date=now_utc.date(),
        )
        db_session.add_all([legacy_qs, completed_qs])
        await db_session.commit()

        rep = ReportingService(db_session)
        overview = await rep.get_admin_analytics_overview(
            start_date=now_utc.date() - timedelta(days=1),
            end_date=now_utc.date(),
        )
        assert overview is not None

        facilities = await rep.get_admin_analytics_facilities(
            start_date=now_utc.date() - timedelta(days=1),
            end_date=now_utc.date(),
        )
        assert facilities.total == 1
        assert facilities.items[0].facility_id == loc.id
        assert facilities.items[0].completed_activity_count == 1
        assert facilities.items[0].timezone_fallback_applied is True

        # Confirm tables remain intact and uncorrupted.
        loc_count = int(
            (await db_session.execute(select(func.count()).select_from(Location))).scalar_one()
        )
        qs_count = int(
            (await db_session.execute(select(func.count()).select_from(QueueSession))).scalar_one()
        )
        assert loc_count == 1
        assert qs_count == 2
