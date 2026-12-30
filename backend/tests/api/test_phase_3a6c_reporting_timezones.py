"""Phase 3A.6C deterministic reporting timezone, IST/UTC boundary, DST, and CSV tests.

All tests freeze wall-clock `datetime.now(UTC)` inside `app.services.reporting_service`
so verification never depends on when CI runs.
"""

import csv
import io
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    QueueEventType,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    VerificationStatus,
)
from app.domain.models import Counter, Location, QueueEvent, QueueSession, Service
from app.services import reporting_service as rs_mod


class _FrozenDateTime(datetime):
    """Subclass of datetime whose `.now(tz)` returns a deterministic instant."""

    _frozen_utc: datetime = datetime(2026, 12, 27, 19, 0, tzinfo=UTC)

    @classmethod
    def now(cls, tz=None):  # type: ignore[override]
        if tz is None:
            return cls._frozen_utc.replace(tzinfo=None)
        return cls._frozen_utc.astimezone(tz)


def _freeze_reporting_clock(monkeypatch: pytest.MonkeyPatch, now_utc: datetime) -> None:
    class _Clock(_FrozenDateTime):
        _frozen_utc = now_utc

    monkeypatch.setattr(rs_mod, "datetime", _Clock)


async def _seed_facility(
    db: AsyncSession,
    *,
    name: str,
    timezone: str,
    provenance: DataProvenance = DataProvenance.VERIFIED_SOURCE,
) -> tuple[Location, Service, Counter]:
    loc = Location(
        id=uuid.uuid4(),
        slug=f"tz-{uuid.uuid4().hex[:8]}",
        name=name,
        category=LocationCategory.HOSPITAL,
        address="10 Boundary Ave",
        city="TestCity",
        city_code="tst",
        state="TestState",
        state_code="ts",
        timezone=timezone,
        ownership_type="government",
        verification_status=VerificationStatus.VERIFIED,
        partnership_status=PartnershipStatus.ACTIVE_PARTNER,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=provenance,
        last_verified_at=datetime(2026, 1, 1, 0, 0, tzinfo=UTC),
        is_archived=False,
    )
    db.add(loc)
    await db.flush()

    svc = Service(
        id=uuid.uuid4(),
        location_id=loc.id,
        name="General Queue",
        status="active",
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        verification_status=VerificationStatus.VERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=provenance,
        last_verified_at=datetime(2026, 1, 1, 0, 0, tzinfo=UTC),
        is_archived=False,
    )
    db.add(svc)
    await db.flush()

    ctr = Counter(
        id=uuid.uuid4(),
        service_id=svc.id,
        name="Counter 1",
        status=CounterStatus.ACTIVE,
    )
    db.add(ctr)
    await db.flush()
    return loc, svc, ctr


async def _seed_completed(
    db: AsyncSession,
    *,
    service: Service,
    counter: Counter,
    issued_date: date | None,
    checked_in_at: datetime,
    completed_at: datetime,
    seq: int,
) -> QueueSession:
    started_at = completed_at - timedelta(seconds=60)
    qs = QueueSession(
        id=uuid.uuid4(),
        service_id=service.id,
        token_code=f"TZ-{seq:03d}-{uuid.uuid4().hex[:4]}",
        token_sequence=seq if issued_date is not None else None,
        issued_date=issued_date,
        token_is_legacy=issued_date is None,
        status=QueueSessionStatus.COMPLETED,
        checked_in_at=checked_in_at,
        called_at=started_at - timedelta(seconds=10),
        service_started_at=started_at,
        completed_at=completed_at,
    )
    db.add(qs)
    await db.flush()
    db.add(
        QueueEvent(
            id=uuid.uuid4(),
            queue_session_id=qs.id,
            facility_id=service.location_id,
            service_id=service.id,
            counter_id=counter.id,
            event_type=QueueEventType.SERVICE_COMPLETED,
            event_time=completed_at,
            previous_status=QueueSessionStatus.IN_SERVICE,
            new_status=QueueSessionStatus.COMPLETED,
            event_metadata={},
        )
    )
    await db.flush()
    return qs


async def test_default_admin_window_includes_post_midnight_ist_sessions(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Between 18:30Z and 23:59Z (00:00-05:29 IST), default admin analytics must match IST."""
    # Frozen clock: 2026-12-27 19:00:00 UTC == 2026-12-28 00:30:00 IST == 2026-12-27 14:00:00 EST
    now_utc = datetime(2026, 12, 27, 19, 0, tzinfo=UTC)
    _freeze_reporting_clock(monkeypatch, now_utc)

    loc_ist, svc_ist, ctr_ist = await _seed_facility(
        db_session, name="IST Hospital", timezone="Asia/Kolkata"
    )
    # 1. Recent session after midnight IST but before midnight UTC -> MUST be INCLUDED.
    await _seed_completed(
        db_session,
        service=svc_ist,
        counter=ctr_ist,
        issued_date=date(2026, 12, 28),
        checked_in_at=datetime(2026, 12, 27, 18, 35, tzinfo=UTC),  # 00:05 IST Dec 28
        completed_at=datetime(2026, 12, 27, 18, 55, tzinfo=UTC),  # 00:25 IST Dec 28
        seq=1,
    )
    # 2. Exactly at IST default-window inclusive start: 2026-12-22 00:00:00 IST == 2026-12-21 18:30Z
    await _seed_completed(
        db_session,
        service=svc_ist,
        counter=ctr_ist,
        issued_date=date(2026, 12, 22),
        checked_in_at=datetime(2026, 12, 21, 18, 30, tzinfo=UTC),
        completed_at=datetime(2026, 12, 21, 18, 30, tzinfo=UTC),
        seq=2,
    )
    # 3. 1 second BEFORE IST default-window start: 2026-12-21 23:59:59 IST == 2026-12-21 18:29:59Z
    await _seed_completed(
        db_session,
        service=svc_ist,
        counter=ctr_ist,
        issued_date=date(2026, 12, 21),
        checked_in_at=datetime(2026, 12, 21, 18, 25, tzinfo=UTC),
        completed_at=datetime(2026, 12, 21, 18, 29, 59, tzinfo=UTC),
        seq=3,
    )
    # 4. Legacy session (issued_date=None) checked in after midnight IST -> counted as legacy.
    await _seed_completed(
        db_session,
        service=svc_ist,
        counter=ctr_ist,
        issued_date=None,
        checked_in_at=datetime(2026, 12, 27, 18, 40, tzinfo=UTC),
        completed_at=datetime(2026, 12, 27, 18, 50, tzinfo=UTC),
        seq=4,
    )
    await db_session.commit()

    fac_sum = (
        await client.get(f"/api/v1/operations/facilities/{loc_ist.id}/reports/summary")
    ).json()
    assert fac_sum["window"]["start_date"] == "2026-12-22"
    assert fac_sum["window"]["end_date"] == "2026-12-28"
    assert fac_sum["intake_cohort"]["total_issued"] == 2  # seq 1 & 2 (not 3, not legacy 4)
    assert fac_sum["intake_cohort"]["legacy_without_issued_date_in_window"] == 1
    assert fac_sum["completion_activity"]["completed_sessions"] == 3  # seq 1, 2, 4

    # CSV export summary matches dashboard summary exactly.
    csv_resp = await client.get(
        f"/api/v1/operations/facilities/{loc_ist.id}/reports/export.csv",
        params={"dataset": "summary"},
    )
    assert csv_resp.status_code == 200
    rows = list(csv.DictReader(io.StringIO(csv_resp.text)))
    assert len(rows) == 1
    assert rows[0]["start_date"] == "2026-12-22"
    assert rows[0]["end_date"] == "2026-12-28"
    assert int(rows[0]["intake_issued"]) == 2
    assert int(rows[0]["completed_activity_sessions"]) == 3

    # Admin analytics overview (default window) MUST match facility summary exactly.
    ov = (await client.get("/api/v1/admin/analytics/overview")).json()
    assert ov["window"]["reference_calendar"] == "facility_local_date"
    assert ov["intake_cohort"]["total_issued"] == 2
    assert ov["intake_cohort"]["legacy_without_issued_date_in_window"] == 1
    assert ov["completion_activity"]["completed_sessions"] == 3
    warning_codes = {w["code"] for w in ov["data_quality"]["warnings"]}
    assert "default_window_per_facility_local_date" in warning_codes

    # Admin analytics facilities (default window) MUST match overview & facility summary.
    facs = (await client.get("/api/v1/admin/analytics/facilities")).json()
    assert facs["total"] == 1
    row = facs["items"][0]
    assert row["facility_id"] == str(loc_ist.id)
    assert row["intake_issued_count"] == 2
    assert row["completed_activity_count"] == 3
    assert facs["data_quality"]["legacy_sessions_without_issued_date"] == 1


async def test_default_admin_window_western_tz_and_midnight_utc(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Between 00:00Z and 04:59Z, NY stays on local yesterday while IST/UTC are on today."""
    # Frozen clock: 2026-12-28 00:05:00 UTC == 2026-12-28 05:35:00 IST == 2026-12-27 19:05:00 EST
    now_utc = datetime(2026, 12, 28, 0, 5, tzinfo=UTC)
    _freeze_reporting_clock(monkeypatch, now_utc)

    loc_ny, svc_ny, ctr_ny = await _seed_facility(
        db_session, name="NY Clinic", timezone="America/New_York"
    )
    loc_utc, svc_utc, ctr_utc = await _seed_facility(db_session, name="UTC Clinic", timezone="UTC")
    loc_ist, svc_ist, ctr_ist = await _seed_facility(
        db_session, name="IST Clinic", timezone="Asia/Kolkata"
    )

    # NY: 2026-12-21 EST start is 2026-12-21 05:00 UTC. Session at 2026-12-21 05:00 UTC is IN;
    # at 2026-12-21 04:59:59 UTC (2026-12-20 23:59:59 EST) is OUT.
    await _seed_completed(
        db_session,
        service=svc_ny,
        counter=ctr_ny,
        issued_date=date(2026, 12, 21),
        checked_in_at=datetime(2026, 12, 21, 5, 0, tzinfo=UTC),
        completed_at=datetime(2026, 12, 21, 5, 0, tzinfo=UTC),
        seq=1,
    )
    await _seed_completed(
        db_session,
        service=svc_ny,
        counter=ctr_ny,
        issued_date=date(2026, 12, 20),
        checked_in_at=datetime(2026, 12, 21, 4, 55, tzinfo=UTC),
        completed_at=datetime(2026, 12, 21, 4, 59, 59, tzinfo=UTC),
        seq=2,
    )

    # UTC: immediately before (23:59:59Z Dec 27) and after (00:00:00Z Dec 28) midnight UTC.
    await _seed_completed(
        db_session,
        service=svc_utc,
        counter=ctr_utc,
        issued_date=date(2026, 12, 27),
        checked_in_at=datetime(2026, 12, 27, 23, 59, 59, tzinfo=UTC),
        completed_at=datetime(2026, 12, 27, 23, 59, 59, tzinfo=UTC),
        seq=3,
    )
    await _seed_completed(
        db_session,
        service=svc_utc,
        counter=ctr_utc,
        issued_date=date(2026, 12, 28),
        checked_in_at=datetime(2026, 12, 28, 0, 0, tzinfo=UTC),
        completed_at=datetime(2026, 12, 28, 0, 0, tzinfo=UTC),
        seq=4,
    )

    # IST: session completed after midnight IST on Dec 28 (still Dec 27 in NY).
    await _seed_completed(
        db_session,
        service=svc_ist,
        counter=ctr_ist,
        issued_date=date(2026, 12, 28),
        checked_in_at=datetime(2026, 12, 27, 23, 50, tzinfo=UTC),  # 05:20 IST Dec 28
        completed_at=datetime(2026, 12, 28, 0, 1, tzinfo=UTC),  # 05:31 IST Dec 28
        seq=5,
    )
    await db_session.commit()

    ov = (await client.get("/api/v1/admin/analytics/overview")).json()
    facs = (await client.get("/api/v1/admin/analytics/facilities")).json()
    by_id = {item["facility_id"]: item for item in facs["items"]}

    assert by_id[str(loc_ny.id)]["intake_issued_count"] == 1
    assert by_id[str(loc_ny.id)]["completed_activity_count"] == 1
    assert by_id[str(loc_utc.id)]["intake_issued_count"] == 2
    assert by_id[str(loc_utc.id)]["completed_activity_count"] == 2
    assert by_id[str(loc_ist.id)]["intake_issued_count"] == 1
    assert by_id[str(loc_ist.id)]["completed_activity_count"] == 1

    # Overview totals equal exact sum of per-facility rows.
    assert ov["intake_cohort"]["total_issued"] == 4
    assert ov["completion_activity"]["completed_sessions"] == 4

    # Explicit UTC day 2026-12-28 excludes 23:59:59Z Dec 27 on UTC facility and includes 00:00:00Z.
    facs_exp = (
        await client.get(
            "/api/v1/admin/analytics/facilities",
            params={"start_date": "2026-12-28", "end_date": "2026-12-28"},
        )
    ).json()
    exp_by_id = {item["facility_id"]: item for item in facs_exp["items"]}
    assert exp_by_id[str(loc_utc.id)]["completed_activity_count"] == 1
    assert exp_by_id[str(loc_ny.id)]["completed_activity_count"] == 0
    assert exp_by_id[str(loc_ist.id)]["completed_activity_count"] == 1

    # Explicit partial window start_date=today_utc, end_date=None must NOT 422 on NY facilities.
    partial = await client.get(
        "/api/v1/admin/analytics/overview",
        params={"start_date": "2026-12-28"},
    )
    assert partial.status_code == 200
    assert partial.json()["window"]["start_date"] == "2026-12-28"
    assert partial.json()["window"]["end_date"] == "2026-12-28"


async def test_overnight_completion_daily_and_dst_boundaries_csv_consistent(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Overnight completions split intake (issued_date) vs completion_activity accurately."""
    _freeze_reporting_clock(monkeypatch, datetime(2026, 11, 2, 12, 0, tzinfo=UTC))

    loc_ist, svc_ist, ctr_ist = await _seed_facility(
        db_session, name="Overnight IST", timezone="Asia/Kolkata"
    )
    loc_ny, svc_ny, ctr_ny = await _seed_facility(
        db_session, name="DST NY", timezone="America/New_York"
    )

    # Checked in 23:55 IST Dec 10 (18:25Z), completed 00:05 IST Dec 11 (18:35Z)
    await _seed_completed(
        db_session,
        service=svc_ist,
        counter=ctr_ist,
        issued_date=date(2026, 12, 10),
        checked_in_at=datetime(2026, 12, 10, 18, 25, tzinfo=UTC),
        completed_at=datetime(2026, 12, 10, 18, 35, tzinfo=UTC),
        seq=1,
    )

    # NY DST fall-back day 2026-11-01 (25 local hours: 04:00Z -> next day 05:00Z)
    # 04:59:59Z is 23:59:59 EDT Oct 31 (OUT of Nov 1); 05:00:00Z is 01:00 EDT Nov 1 (IN Nov 1).
    await _seed_completed(
        db_session,
        service=svc_ny,
        counter=ctr_ny,
        issued_date=date(2026, 10, 31),
        checked_in_at=datetime(2026, 11, 1, 3, 50, tzinfo=UTC),
        completed_at=datetime(2026, 11, 1, 3, 59, 59, tzinfo=UTC),  # 23:59:59 EDT Oct 31
        seq=2,
    )
    await _seed_completed(
        db_session,
        service=svc_ny,
        counter=ctr_ny,
        issued_date=date(2026, 11, 1),
        checked_in_at=datetime(2026, 11, 1, 4, 0, tzinfo=UTC),  # 00:00 EDT Nov 1
        completed_at=datetime(2026, 11, 2, 4, 59, 59, tzinfo=UTC),  # 23:59:59 EST Nov 1
        seq=3,
    )
    # Spring-forward day 2026-03-08 (23 local hours: 05:00Z -> next day 04:00Z)
    await _seed_completed(
        db_session,
        service=svc_ny,
        counter=ctr_ny,
        issued_date=date(2026, 3, 8),
        checked_in_at=datetime(2026, 3, 8, 5, 0, tzinfo=UTC),  # 00:00 EST Mar 8
        completed_at=datetime(2026, 3, 9, 3, 59, 59, tzinfo=UTC),  # 23:59:59 EDT Mar 8
        seq=4,
    )
    await db_session.commit()

    # Daily IST report for Dec 10-11 matches CSV exactly.
    daily_json = (
        await client.get(
            f"/api/v1/operations/facilities/{loc_ist.id}/reports/daily",
            params={"start_date": "2026-12-10", "end_date": "2026-12-11"},
        )
    ).json()
    by_day = {pt["local_date"]: pt for pt in daily_json["items"]}
    assert by_day["2026-12-10"]["intake_issued_count"] == 1
    assert by_day["2026-12-10"]["completed_activity_count"] == 0
    assert by_day["2026-12-11"]["intake_issued_count"] == 0
    assert by_day["2026-12-11"]["completed_activity_count"] == 1

    daily_csv = await client.get(
        f"/api/v1/operations/facilities/{loc_ist.id}/reports/export.csv",
        params={"dataset": "daily", "start_date": "2026-12-10", "end_date": "2026-12-11"},
    )
    assert daily_csv.status_code == 200
    csv_by_day = {r["local_date"]: r for r in csv.DictReader(io.StringIO(daily_csv.text))}
    assert int(csv_by_day["2026-12-10"]["intake_issued_count"]) == 1
    assert int(csv_by_day["2026-12-10"]["completed_activity_count"]) == 0
    assert int(csv_by_day["2026-12-11"]["intake_issued_count"]) == 0
    assert int(csv_by_day["2026-12-11"]["completed_activity_count"]) == 1

    # DST fall-back Nov 1 NY (25h) & spring-forward Mar 8 NY (23h)
    ny_fall = (
        await client.get(
            f"/api/v1/operations/facilities/{loc_ny.id}/reports/summary",
            params={"start_date": "2026-11-01", "end_date": "2026-11-01"},
        )
    ).json()
    assert ny_fall["window"]["utc_start"] == "2026-11-01T04:00:00Z"
    assert ny_fall["window"]["utc_end_exclusive"] == "2026-11-02T05:00:00Z"
    assert ny_fall["intake_cohort"]["total_issued"] == 1
    assert ny_fall["completion_activity"]["completed_sessions"] == 1

    ny_spring = (
        await client.get(
            f"/api/v1/operations/facilities/{loc_ny.id}/reports/summary",
            params={"start_date": "2026-03-08", "end_date": "2026-03-08"},
        )
    ).json()
    assert ny_spring["window"]["utc_start"] == "2026-03-08T05:00:00Z"
    assert ny_spring["window"]["utc_end_exclusive"] == "2026-03-09T04:00:00Z"
    assert ny_spring["intake_cohort"]["total_issued"] == 1
    assert ny_spring["completion_activity"]["completed_sessions"] == 1


async def test_build_tz_date_or_predicate_allowlist(db_session: AsyncSession) -> None:
    """New date OR predicate rejects non-allowlisted columns and prefixes."""
    svc = rs_mod.ReportingService(db_session)
    tz = rs_mod.resolve_timezone("Asia/Kolkata")
    win = rs_mod.resolve_date_window(None, None, tz, datetime(2026, 12, 27, 19, 0, tzinfo=UTC))
    svcs_by_tz = {"Asia/Kolkata": (win, [uuid.uuid4()])}

    with pytest.raises(ValueError, match="Disallowed date column"):
        svc._build_tz_date_or_predicate(svcs_by_tz, "issued_date OR 1=1 --")
    with pytest.raises(ValueError, match="Disallowed service column"):
        svc._build_tz_date_or_predicate(svcs_by_tz, "issued_date", svc_col="service_id OR 1=1")
    with pytest.raises(ValueError, match="Disallowed parameter prefix"):
        svc._build_tz_date_or_predicate(svcs_by_tz, "issued_date", prefix="bad")

    sql, params, bps = svc._build_tz_date_or_predicate(
        svcs_by_tz, "qs.issued_date", svc_col="qs.service_id", prefix="finc"
    )
    assert sql == (
        "(qs.service_id = ANY(:finc_sids_0) "
        "AND qs.issued_date >= :finc_d1_0 "
        "AND qs.issued_date <= :finc_d2_0)"
    )
    assert set(params.keys()) == {"finc_sids_0", "finc_d1_0", "finc_d2_0"}
    assert len(bps) == 1
