"""Comprehensive API & PostgreSQL integration tests for Phase 2F.2 operational reporting."""

import csv
import io
import uuid
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    FacilityRole,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    QueueEventType,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.models import (
    Counter,
    CounterAssignment,
    Estimate,
    FacilityMembership,
    Location,
    QueueEvent,
    QueueSession,
    Service,
    ServiceSession,
    User,
    WaitObservation,
)
from app.main import app


async def _seed_facility_graph(
    db: AsyncSession,
    *,
    name: str = "Civic Test Hospital",
    timezone: str = "Asia/Kolkata",
    loc_provenance: DataProvenance = DataProvenance.MANUALLY_MAINTAINED,
    svc_provenance: DataProvenance = DataProvenance.MANUALLY_MAINTAINED,
    partnership: PartnershipStatus = PartnershipStatus.ACTIVE_PARTNER,
    publication: PublicationStatus = PublicationStatus.PUBLISHED,
    verification: VerificationStatus = VerificationStatus.VERIFIED,
    num_counters: int = 3,
) -> tuple[Location, Service, list[Counter]]:
    loc = Location(
        id=uuid.uuid4(),
        slug=f"fac-{uuid.uuid4().hex[:8]}",
        name=name,
        category=LocationCategory.HOSPITAL,
        address="1 Civic Road",
        city="Jaipur",
        city_code="jaipur",
        state="Rajasthan",
        state_code="rajasthan",
        timezone=timezone,
        ownership_type="government",
        verification_status=verification,
        partnership_status=partnership,
        publication_status=publication,
        data_provenance=loc_provenance,
        last_verified_at=datetime.now(UTC) if verification == VerificationStatus.VERIFIED else None,
        is_archived=False,
    )
    db.add(loc)
    await db.flush()

    svc = Service(
        id=uuid.uuid4(),
        location_id=loc.id,
        name="General OPD",
        status="active",
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        verification_status=VerificationStatus.UNVERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=svc_provenance,
        is_archived=False,
    )
    db.add(svc)
    await db.flush()

    counters: list[Counter] = []
    for idx in range(num_counters):
        cnt = Counter(
            id=uuid.uuid4(),
            service_id=svc.id,
            name=f"Counter {idx + 1}",
            status=CounterStatus.ACTIVE,
        )
        db.add(cnt)
        counters.append(cnt)
    await db.flush()
    return loc, svc, counters


async def _grant_membership(
    db: AsyncSession,
    user: User,
    location: Location,
    role: FacilityRole,
    *,
    service: Service | None = None,
    is_active: bool = True,
) -> FacilityMembership:
    fm = FacilityMembership(
        id=uuid.uuid4(),
        location_id=location.id,
        user_id=user.id,
        facility_role=role,
        assigned_service_id=service.id if role == FacilityRole.OPERATOR and service else None,
        is_active=is_active,
        revoked_at=None if is_active else datetime.now(UTC),
    )
    db.add(fm)
    await db.flush()
    return fm


async def _add_completed_session(
    db: AsyncSession,
    *,
    service: Service,
    issued_date: date | None,
    checked_in_at: datetime,
    called_times: list[datetime] | None,
    service_started_at: datetime | None,
    completed_at: datetime,
    start_counter: Counter | None,
    complete_counter: Counter | None,
    handoff_chain: list[tuple[Counter, Counter, datetime]] | None = None,
    emit_completed_event: bool = True,
    token_seq: int = 1,
    location_id: uuid.UUID | None = None,
    duplicate_completed_events: int = 0,
    extra_conflicting_completed_counter: Counter | None = None,
    extra_conflicting_terminal: QueueEventType | None = None,
    duplicate_handoff: bool = False,
) -> QueueSession:
    qs = QueueSession(
        id=uuid.uuid4(),
        service_id=service.id,
        token_code=f"T-{token_seq:03d}-{uuid.uuid4().hex[:4]}",
        token_sequence=token_seq if issued_date else None,
        issued_date=issued_date,
        token_is_legacy=issued_date is None,
        status=QueueSessionStatus.COMPLETED,
        checked_in_at=checked_in_at,
        called_at=called_times[-1] if called_times else None,
        service_started_at=service_started_at,
        completed_at=completed_at,
    )
    db.add(qs)
    await db.flush()

    loc_id = location_id or service.location_id
    db.add(
        QueueEvent(
            id=uuid.uuid4(),
            queue_session_id=qs.id,
            facility_id=loc_id,
            service_id=service.id,
            event_type=QueueEventType.CHECKED_IN,
            event_time=checked_in_at,
            new_status=QueueSessionStatus.WAITING,
            event_metadata={},
        )
    )
    if called_times:
        for idx, ct in enumerate(called_times):
            db.add(
                QueueEvent(
                    id=uuid.uuid4(),
                    queue_session_id=qs.id,
                    facility_id=loc_id,
                    service_id=service.id,
                    counter_id=start_counter.id if start_counter else None,
                    event_type=QueueEventType.CALLED,
                    event_time=ct,
                    previous_status=QueueSessionStatus.WAITING,
                    new_status=QueueSessionStatus.CALLED,
                    event_metadata={"call_number": idx + 1},
                )
            )
            if idx < len(called_times) - 1:
                db.add(
                    QueueEvent(
                        id=uuid.uuid4(),
                        queue_session_id=qs.id,
                        facility_id=loc_id,
                        service_id=service.id,
                        event_type=QueueEventType.RECALLED_TO_WAITING,
                        event_time=ct + timedelta(seconds=10),
                        previous_status=QueueSessionStatus.CALLED,
                        new_status=QueueSessionStatus.WAITING,
                        event_metadata={},
                    )
                )

    if service_started_at is not None:
        db.add(
            ServiceSession(
                id=uuid.uuid4(),
                queue_session_id=qs.id,
                service_id=service.id,
                counter_id=start_counter.id if start_counter else None,
                started_at=service_started_at,
                completed_at=completed_at,
                duration_seconds=max(0, int((completed_at - service_started_at).total_seconds())),
            )
        )
        db.add(
            QueueEvent(
                id=uuid.uuid4(),
                queue_session_id=qs.id,
                facility_id=loc_id,
                service_id=service.id,
                counter_id=start_counter.id if start_counter else None,
                event_type=QueueEventType.SERVICE_STARTED,
                event_time=service_started_at,
                previous_status=QueueSessionStatus.CALLED,
                new_status=QueueSessionStatus.IN_SERVICE,
                event_metadata={},
            )
        )

    if handoff_chain:
        for src, dst, h_time in handoff_chain:
            meta = {
                "source_counter_id": str(src.id),
                "destination_counter_id": str(dst.id),
            }
            db.add(
                QueueEvent(
                    id=uuid.uuid4(),
                    queue_session_id=qs.id,
                    facility_id=loc_id,
                    service_id=service.id,
                    counter_id=dst.id,
                    event_type=QueueEventType.SESSION_HANDED_OFF,
                    event_time=h_time,
                    previous_status=QueueSessionStatus.IN_SERVICE,
                    new_status=QueueSessionStatus.IN_SERVICE,
                    event_metadata=meta,
                )
            )
            if duplicate_handoff:
                # Logically duplicate handoff with a DIFFERENT event_id.
                db.add(
                    QueueEvent(
                        id=uuid.uuid4(),
                        queue_session_id=qs.id,
                        facility_id=loc_id,
                        service_id=service.id,
                        counter_id=dst.id,
                        event_type=QueueEventType.SESSION_HANDED_OFF,
                        event_time=h_time,
                        previous_status=QueueSessionStatus.IN_SERVICE,
                        new_status=QueueSessionStatus.IN_SERVICE,
                        event_metadata=meta,
                    )
                )

    if emit_completed_event:
        for _ in range(1 + duplicate_completed_events):
            db.add(
                QueueEvent(
                    id=uuid.uuid4(),
                    queue_session_id=qs.id,
                    facility_id=loc_id,
                    service_id=service.id,
                    counter_id=complete_counter.id if complete_counter else None,
                    event_type=QueueEventType.SERVICE_COMPLETED,
                    event_time=completed_at,
                    previous_status=QueueSessionStatus.IN_SERVICE,
                    new_status=QueueSessionStatus.COMPLETED,
                    event_metadata={},
                )
            )
    if extra_conflicting_completed_counter is not None:
        db.add(
            QueueEvent(
                id=uuid.uuid4(),
                queue_session_id=qs.id,
                facility_id=loc_id,
                service_id=service.id,
                counter_id=extra_conflicting_completed_counter.id,
                event_type=QueueEventType.SERVICE_COMPLETED,
                event_time=completed_at + timedelta(seconds=1),
                previous_status=QueueSessionStatus.IN_SERVICE,
                new_status=QueueSessionStatus.COMPLETED,
                event_metadata={},
            )
        )
    if extra_conflicting_terminal is not None:
        db.add(
            QueueEvent(
                id=uuid.uuid4(),
                queue_session_id=qs.id,
                facility_id=loc_id,
                service_id=service.id,
                event_type=extra_conflicting_terminal,
                event_time=completed_at + timedelta(seconds=2),
                previous_status=QueueSessionStatus.CALLED,
                new_status=extra_conflicting_terminal.value,
                event_metadata={},
            )
        )
    await db.flush()
    return qs


async def test_authorization_boundaries_and_cross_scope_denial(
    db_session: AsyncSession,
    unauth_client: httpx.AsyncClient,
    make_user,
) -> None:
    loc_a, svc_a, _ = await _seed_facility_graph(
        db_session,
        name="Facility A",
        loc_provenance=DataProvenance.SIMULATED,
        svc_provenance=DataProvenance.SIMULATED,
        partnership=PartnershipStatus.UNPARTNERED,
        verification=VerificationStatus.UNVERIFIED,
    )
    loc_b, svc_b, _ = await _seed_facility_graph(
        db_session,
        name="Facility B",
        loc_provenance=DataProvenance.MANUALLY_MAINTAINED,
        svc_provenance=DataProvenance.MANUALLY_MAINTAINED,
    )
    await db_session.commit()

    mgr_a_user, _, mgr_a_hdrs = await make_user("mgr.a@example.org", UserRole.OPERATOR, "Mgr A")
    op_user, _, op_hdrs = await make_user("op.a@example.org", UserRole.OPERATOR, "Op A")
    _, _, legacy_op_hdrs = await make_user(
        "legacy.op@example.org",
        UserRole.OPERATOR,
        "Legacy Op",
        assigned_service_id=svc_a.id,
    )
    revoked_mgr, _, revoked_hdrs = await make_user("rev@example.org", UserRole.OPERATOR, "Rev")
    _, _, citizen_hdrs = await make_user("cit@example.org", UserRole.CITIZEN, "Citizen")
    _, _, admin_hdrs = await make_user("adm@example.org", UserRole.ADMIN, "Admin")

    await _grant_membership(db_session, mgr_a_user, loc_a, FacilityRole.FACILITY_MANAGER)
    await _grant_membership(db_session, op_user, loc_a, FacilityRole.OPERATOR, service=svc_a)
    await _grant_membership(
        db_session, revoked_mgr, loc_a, FacilityRole.FACILITY_MANAGER, is_active=False
    )
    await db_session.commit()

    base = f"/api/v1/operations/facilities/{loc_a.id}/reports"
    for path in (
        f"{base}/summary",
        f"{base}/daily",
        f"{base}/hourly",
        f"{base}/services",
        f"{base}/counters",
        f"{base}/export.csv",
    ):
        assert (await unauth_client.get(path)).status_code == 401
        assert (await unauth_client.get(path, headers=citizen_hdrs)).status_code == 403
        assert (await unauth_client.get(path, headers=op_hdrs)).status_code == 403
        assert (await unauth_client.get(path, headers=legacy_op_hdrs)).status_code == 403
        assert (await unauth_client.get(path, headers=revoked_hdrs)).status_code == 403

        # Cross-facility manager denied
        resp_b = await unauth_client.get(
            path.replace(str(loc_a.id), str(loc_b.id)), headers=mgr_a_hdrs
        )
        assert resp_b.status_code == 403

        # Active manager of Facility A allowed
        ok_a = await unauth_client.get(path, headers=mgr_a_hdrs)
        assert ok_a.status_code == 200
        assert ok_a.headers["cache-control"].startswith("no-store")

    # Cross-service filter denied
    cross_svc = await unauth_client.get(f"{base}/summary?service_id={svc_b.id}", headers=mgr_a_hdrs)
    assert cross_svc.status_code == 403

    assert (
        await unauth_client.get("/api/v1/admin/analytics/overview", headers=mgr_a_hdrs)
    ).status_code == 403
    assert (
        await unauth_client.get("/api/v1/admin/analytics/facilities", headers=op_hdrs)
    ).status_code == 403
    assert (
        await unauth_client.get("/api/v1/admin/analytics/overview", headers=citizen_hdrs)
    ).status_code == 403
    assert (
        await unauth_client.get("/api/v1/admin/analytics/overview", headers=admin_hdrs)
    ).status_code == 200


async def test_metrics_overnight_recall_in_service_exclusion_and_no_estimates(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    loc, svc, counters = await _seed_facility_graph(db_session, timezone="Asia/Kolkata")
    c1, c2 = counters[0], counters[1]

    # Add misleading estimate & wait observation — MUST NOT affect reported wait averages.
    db_session.add(
        Estimate(
            id=uuid.uuid4(),
            service_id=svc.id,
            estimated_at=datetime(2026, 12, 10, 6, 0, tzinfo=UTC),
            lower_minutes=999.0,
            upper_minutes=1200.0,
            confidence="HIGH",
            sample_size=50,
            data_freshness_seconds=10,
            model_version="v1",
            supporting_signals={},
        )
    )
    db_session.add(
        WaitObservation(
            id=uuid.uuid4(),
            service_id=svc.id,
            observed_at=datetime(2026, 12, 10, 6, 0, tzinfo=UTC),
            people_ahead=99,
            reported_wait_minutes=888.0,
            active_counters=1,
            source="SYSTEM",
        )
    )

    # Overnight: checked in Dec 9 23:30 IST (18:00 UTC), done Dec 10 00:20 IST (18:50 UTC).
    # Recall: CALLED +120s, recalled, CALLED +480s, start +600s, done +3000s (dur=2400s).
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=date(2026, 12, 9),
        checked_in_at=datetime(2026, 12, 9, 18, 0, tzinfo=UTC),
        called_times=[
            datetime(2026, 12, 9, 18, 2, tzinfo=UTC),
            datetime(2026, 12, 9, 18, 8, tzinfo=UTC),
        ],
        service_started_at=datetime(2026, 12, 9, 18, 10, tzinfo=UTC),
        completed_at=datetime(2026, 12, 9, 18, 50, tzinfo=UTC),
        start_counter=c1,
        complete_counter=c1,
        token_seq=1,
    )

    # Session missing CALLED event (legacy direct start) -> separate sample count.
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=date(2026, 12, 10),
        checked_in_at=datetime(2026, 12, 10, 5, 0, tzinfo=UTC),
        called_times=None,
        service_started_at=datetime(2026, 12, 10, 5, 5, tzinfo=UTC),  # wait = 300s
        completed_at=datetime(2026, 12, 10, 5, 15, tzinfo=UTC),  # dur = 600s
        start_counter=c2,
        complete_counter=c2,
        token_seq=2,
    )

    # Negative wait & negative duration anomaly session (corrupted historical timestamps).
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=date(2026, 12, 10),
        checked_in_at=datetime(2026, 12, 10, 6, 10, tzinfo=UTC),
        called_times=[datetime(2026, 12, 10, 6, 5, tzinfo=UTC)],  # BEFORE checked_in_at!
        service_started_at=datetime(2026, 12, 10, 6, 8, tzinfo=UTC),  # wait = -120s!
        completed_at=datetime(2026, 12, 10, 6, 7, tzinfo=UTC),  # dur = -60s!
        start_counter=c1,
        complete_counter=c1,
        token_seq=3,
    )

    # Legacy session without issued_date
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=None,
        checked_in_at=datetime(2026, 12, 10, 7, 0, tzinfo=UTC),
        called_times=[datetime(2026, 12, 10, 7, 1, tzinfo=UTC)],  # fc = 60s
        service_started_at=datetime(2026, 12, 10, 7, 2, tzinfo=UTC),  # wait = 120s
        completed_at=datetime(2026, 12, 10, 7, 12, tzinfo=UTC),  # dur = 600s
        start_counter=c1,
        complete_counter=c1,
    )

    # IN_SERVICE session — MUST NEVER be mixed into completed-session wait stats.
    db_session.add(
        QueueSession(
            id=uuid.uuid4(),
            service_id=svc.id,
            token_code="INSVC-01",
            token_sequence=10,
            issued_date=date(2026, 12, 10),
            token_is_legacy=False,
            status=QueueSessionStatus.IN_SERVICE,
            active_counter_id=c1.id,
            checked_in_at=datetime(2026, 12, 10, 1, 0, tzinfo=UTC),
            service_started_at=datetime(2026, 12, 10, 4, 0, tzinfo=UTC),  # huge 3h wait!
        )
    )
    # Cancelled session on Day 10
    db_session.add(
        QueueSession(
            id=uuid.uuid4(),
            service_id=svc.id,
            token_code="CANC-01",
            token_sequence=11,
            issued_date=date(2026, 12, 10),
            token_is_legacy=False,
            status=QueueSessionStatus.CANCELLED,
            checked_in_at=datetime(2026, 12, 10, 2, 0, tzinfo=UTC),
            cancelled_at=datetime(2026, 12, 10, 2, 5, tzinfo=UTC),
        )
    )
    await db_session.commit()

    # Query ONLY Day 10 IST (2026-12-09 18:30Z -> 2026-12-10 18:30Z)
    resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/summary",
        params={"start_date": "2026-12-10", "end_date": "2026-12-10"},
    )
    assert resp.status_code == 200
    data = resp.json()

    # Intake cohort (issued_date == Dec 10): seq 2, seq 3, INSVC-01, CANC-01.
    # Overnight seq 1 (issued_date=Dec 9) and legacy (issued_date=None) MUST be excluded!
    ic = data["intake_cohort"]
    assert ic["total_issued"] == 4
    assert ic["completed_count"] == 2
    assert ic["cancelled_count"] == 1
    assert ic["in_flight_count"] == 1
    assert ic["terminal_outcome_count"] == 3
    assert ic["completion_rate"]["numerator_completed"] == 2
    assert ic["completion_rate"]["denominator_terminal"] == 3
    assert ic["completion_rate"]["in_flight_count"] == 1
    assert ic["completion_rate"]["rate"] == round(2 / 3, 4)
    assert ic["legacy_without_issued_date_in_window"] == 1

    # Completion activity (completed_at on Dec 10 IST): seq 1, seq 2, seq 3 (neg excl), legacy.
    ca = data["completion_activity"]
    assert ca["completed_sessions"] == 4
    # Valid total_queue_wait: 600s, 300s, 120s -> avg = 340s (IN_SERVICE excluded!)
    w = ca["total_queue_wait"]
    assert w["sample_count"] == 3
    assert w["status"] == "insufficient_sample"
    assert w["is_low_sample"] is True
    assert w["avg_seconds"] == 340.0
    assert w["excluded_negative_count"] == 1

    # Valid first_call_wait: 120s (overnight FIRST call, NOT recall!), 60s (legacy) -> avg = 90s
    fc = ca["first_call_wait"]
    assert fc["sample_count"] == 2
    assert fc["avg_seconds"] == 90.0
    assert fc["excluded_missing_count"] == 1  # seq 2 had no CALLED
    assert fc["excluded_negative_count"] == 1  # seq 3 had CALLED before checked_in_at

    # Valid service_duration: 2400s, 600s, 600s -> avg = 1200s
    dur = ca["service_duration"]
    assert dur["sample_count"] == 3
    assert dur["avg_seconds"] == 1200.0
    assert dur["excluded_negative_count"] == 1

    # Current snapshot reflects IN_SERVICE session
    snap = data["current_snapshot"]
    assert snap["in_service_now"] == 1
    assert snap["active_counters_now"] == 3

    # Data quality reports anomalies
    dq = data["data_quality"]
    assert dq["legacy_sessions_without_issued_date"] == 1
    assert dq["invalid_called_event_timestamps"] == 1
    assert dq["negative_duration_anomalies"] == 3
    assert dq["missing_first_call_events"] == 2


async def test_handoffs_duplicate_events_and_unknown_counter_attribution(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    loc, svc, counters = await _seed_facility_graph(db_session, num_counters=3)
    c1, c2, c3 = counters
    d = date(2026, 12, 11)
    base_t = datetime(2026, 12, 11, 5, 0, tzinfo=UTC)

    # 1. Multi-hop handoff C1 -> C2 -> C3 (with a logically duplicate C1->C2 handoff event).
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=d,
        checked_in_at=base_t,
        called_times=[base_t + timedelta(minutes=1)],
        service_started_at=base_t + timedelta(minutes=2),
        completed_at=base_t + timedelta(minutes=20),
        start_counter=c1,
        complete_counter=c3,
        handoff_chain=[
            (c1, c2, base_t + timedelta(minutes=5)),
            (c2, c3, base_t + timedelta(minutes=10)),
        ],
        duplicate_handoff=True,
        token_seq=1,
    )

    # 2. Missing SERVICE_COMPLETED event WITHOUT handoff -> unambiguous inferred attribution to C2.
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=d,
        checked_in_at=base_t,
        called_times=[base_t + timedelta(minutes=1)],
        service_started_at=base_t + timedelta(minutes=2),
        completed_at=base_t + timedelta(minutes=8),
        start_counter=c2,
        complete_counter=None,
        emit_completed_event=False,
        token_seq=2,
    )

    # 3. Missing SERVICE_COMPLETED WITH handoff -> unknown (never blind fallback to C1!).
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=d,
        checked_in_at=base_t,
        called_times=[base_t + timedelta(minutes=1)],
        service_started_at=base_t + timedelta(minutes=2),
        completed_at=base_t + timedelta(minutes=12),
        start_counter=c1,
        complete_counter=None,
        handoff_chain=[(c1, c2, base_t + timedelta(minutes=6))],
        emit_completed_event=False,
        token_seq=3,
    )

    # 4. Duplicate SERVICE_COMPLETED with different event_ids on C3 -> counted once + flagged.
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=d,
        checked_in_at=base_t,
        called_times=[base_t + timedelta(minutes=1)],
        service_started_at=base_t + timedelta(minutes=2),
        completed_at=base_t + timedelta(minutes=15),
        start_counter=c3,
        complete_counter=c3,
        duplicate_completed_events=1,
        token_seq=4,
    )

    # 5. Conflicting terminal events (SERVICE_COMPLETED on C1 + C2) -> unknown completing counter.
    await _add_completed_session(
        db_session,
        service=svc,
        issued_date=d,
        checked_in_at=base_t,
        called_times=[base_t + timedelta(minutes=1)],
        service_started_at=base_t + timedelta(minutes=2),
        completed_at=base_t + timedelta(minutes=14),
        start_counter=c1,
        complete_counter=c1,
        extra_conflicting_completed_counter=c2,
        token_seq=5,
    )
    await db_session.commit()

    # Facility summary must count EXACTLY 5 completed sessions!
    sum_resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/summary",
        params={"start_date": d.isoformat(), "end_date": d.isoformat()},
    )
    assert sum_resp.status_code == 200
    assert sum_resp.json()["completion_activity"]["completed_sessions"] == 5

    # Counter breakdown check
    cnt_resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/counters",
        params={"start_date": d.isoformat(), "end_date": d.isoformat()},
    )
    assert cnt_resp.status_code == 200
    body = cnt_resp.json()
    by_id = {item["counter_id"]: item for item in body["items"]}

    # C1 started sessions 1, 3, 5; handoffs_out=2 (1->2 from #1 deduped, 1->2 from #3); completed=0
    assert by_id[str(c1.id)]["started_sessions"] == 3
    assert by_id[str(c1.id)]["handoffs_out"] == 2
    assert by_id[str(c1.id)]["completed_sessions"] == 0

    # C2 started session 2; handoffs_in=2, handoffs_out=1; completed=1 (inferred no handoff!)
    assert by_id[str(c2.id)]["started_sessions"] == 1
    assert by_id[str(c2.id)]["handoffs_in"] == 2
    assert by_id[str(c2.id)]["handoffs_out"] == 1
    assert by_id[str(c2.id)]["completed_sessions"] == 1
    assert by_id[str(c2.id)]["completed_inferred_no_handoff"] == 1
    assert by_id[str(c2.id)]["completed_from_event"] == 0

    # C3 started session 4; handoffs_in=1; completed=2 (#1 and deduped #4)
    assert by_id[str(c3.id)]["started_sessions"] == 1
    assert by_id[str(c3.id)]["handoffs_in"] == 1
    assert by_id[str(c3.id)]["completed_sessions"] == 2
    assert by_id[str(c3.id)]["completed_from_event"] == 2

    # Unknown completions: #3 (handed off w/ missing completion) and #5 (conflicting counters)
    assert body["unknown_completing_counter_count"] == 2
    dq = body["data_quality"]
    # Both hops in the 2-hop chain (C1->C2 and C2->C3) had a logically duplicate event.
    assert dq["duplicate_handoff_events_detected"] == 2
    assert dq["duplicate_terminal_events_detected"] == 2  # #4 extra + #5 conflicting extra
    assert dq["conflicting_terminal_events_detected"] == 1

    # No unsupported duration/ranking/SLA keys exposed on counter items
    forbidden_keys = {"avg_service_duration", "duration_seconds", "utilization", "sla", "rank"}
    assert forbidden_keys.isdisjoint(by_id[str(c1.id)].keys())


async def test_daily_hourly_dst_invalid_tz_and_93_day_limit(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    loc_ny, svc_ny, counters_ny = await _seed_facility_graph(
        db_session, name="NY Clinic", timezone="America/New_York"
    )
    loc_bad, _, _ = await _seed_facility_graph(
        db_session, name="Bad TZ Clinic", timezone="Not/A_Real_Zone"
    )
    # Two sessions in the two distinct 01:00 AM hours on DST fall-back 2026-11-01 in NY!
    await _add_completed_session(
        db_session,
        service=svc_ny,
        issued_date=date(2026, 11, 1),
        checked_in_at=datetime(2026, 11, 1, 5, 10, tzinfo=UTC),  # 01:10 EDT (UTC-04:00)
        called_times=[datetime(2026, 11, 1, 5, 11, tzinfo=UTC)],
        service_started_at=datetime(2026, 11, 1, 5, 12, tzinfo=UTC),
        completed_at=datetime(2026, 11, 1, 5, 20, tzinfo=UTC),
        start_counter=counters_ny[0],
        complete_counter=counters_ny[0],
        token_seq=1,
    )
    await _add_completed_session(
        db_session,
        service=svc_ny,
        issued_date=date(2026, 11, 1),
        checked_in_at=datetime(2026, 11, 1, 6, 10, tzinfo=UTC),  # 01:10 EST (UTC-05:00)
        called_times=[datetime(2026, 11, 1, 6, 11, tzinfo=UTC)],
        service_started_at=datetime(2026, 11, 1, 6, 12, tzinfo=UTC),
        completed_at=datetime(2026, 11, 1, 6, 20, tzinfo=UTC),
        start_counter=counters_ny[0],
        complete_counter=counters_ny[0],
        token_seq=2,
    )
    await db_session.commit()

    h_resp = await client.get(
        f"/api/v1/operations/facilities/{loc_ny.id}/reports/hourly",
        params={"start_date": "2026-11-01", "end_date": "2026-11-01"},
    )
    assert h_resp.status_code == 200
    h_data = h_resp.json()
    assert h_data["total"] == 25
    one_am = [pt for pt in h_data["items"] if pt["local_hour"] == 1]
    assert len(one_am) == 2
    assert one_am[0]["utc_offset_label"] == "UTC-04:00"
    assert one_am[0]["completed_activity_count"] == 1
    assert one_am[1]["utc_offset_label"] == "UTC-05:00"
    assert one_am[1]["completed_activity_count"] == 1

    # Invalid timezone explicitly falls back to UTC with warning
    bad_resp = await client.get(
        f"/api/v1/operations/facilities/{loc_bad.id}/reports/summary",
        params={"start_date": "2026-11-01", "end_date": "2026-11-01"},
    )
    assert bad_resp.status_code == 200
    bad_data = bad_resp.json()
    assert bad_data["window"]["resolved_timezone"] == "UTC"
    assert bad_data["window"]["timezone_fallback_applied"] is True
    assert any(
        w["code"] == "invalid_timezone_fallback_utc" for w in bad_data["data_quality"]["warnings"]
    )
    assert bad_data["intake_cohort"]["completion_rate"]["rate"] is None
    assert bad_data["completion_activity"]["total_queue_wait"]["status"] == "no_activity"

    # 93 inclusive days allowed, 94 rejected
    d93 = await client.get(
        f"/api/v1/operations/facilities/{loc_ny.id}/reports/daily",
        params={"start_date": "2026-01-01", "end_date": "2026-04-03"},
    )
    assert d93.status_code == 200
    assert d93.json()["total"] == 93

    d94 = await client.get(
        f"/api/v1/operations/facilities/{loc_ny.id}/reports/daily",
        params={"start_date": "2026-01-01", "end_date": "2026-04-04"},
    )
    assert d94.status_code == 422


async def test_provenance_isolation_and_multi_tz_admin_analytics(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    # Real (non-simulated) facility in NY
    _, svc_real, cnt_real = await _seed_facility_graph(
        db_session,
        name="Real NY",
        timezone="America/New_York",
        loc_provenance=DataProvenance.VERIFIED_SOURCE,
        svc_provenance=DataProvenance.VERIFIED_SOURCE,
        partnership=PartnershipStatus.ACTIVE_PARTNER,
        publication=PublicationStatus.PUBLISHED,
        verification=VerificationStatus.VERIFIED,
    )
    # Mixed provenance facility in Kolkata
    _, svc_mixed, cnt_mixed = await _seed_facility_graph(
        db_session,
        name="Mixed IST",
        timezone="Asia/Kolkata",
        loc_provenance=DataProvenance.MANUALLY_MAINTAINED,
        svc_provenance=DataProvenance.SIMULATED,
        partnership=PartnershipStatus.ONBOARDING,
        publication=PublicationStatus.DRAFT,
        verification=VerificationStatus.UNVERIFIED,
    )
    # Fully simulated fixture
    _, svc_sim, cnt_sim = await _seed_facility_graph(
        db_session,
        name="Sim Fixture",
        timezone="Asia/Kolkata",
        loc_provenance=DataProvenance.SIMULATED,
        svc_provenance=DataProvenance.SIMULATED,
        partnership=PartnershipStatus.UNPARTNERED,
        publication=PublicationStatus.DRAFT,
        verification=VerificationStatus.UNVERIFIED,
    )

    # 2026-12-10 02:00 UTC is 2026-12-09 21:00 EST (OUTSIDE Dec 10 NY!)
    await _add_completed_session(
        db_session,
        service=svc_real,
        issued_date=date(2026, 12, 9),
        checked_in_at=datetime(2026, 12, 10, 1, 30, tzinfo=UTC),
        called_times=[datetime(2026, 12, 10, 1, 35, tzinfo=UTC)],
        service_started_at=datetime(2026, 12, 10, 1, 40, tzinfo=UTC),
        completed_at=datetime(2026, 12, 10, 2, 0, tzinfo=UTC),
        start_counter=cnt_real[0],
        complete_counter=cnt_real[0],
        token_seq=1,
    )
    # Same timestamp 2026-12-10 02:00 UTC is 2026-12-10 07:30 IST (INSIDE Dec 10 IST!)
    await _add_completed_session(
        db_session,
        service=svc_mixed,
        issued_date=date(2026, 12, 10),
        checked_in_at=datetime(2026, 12, 10, 1, 30, tzinfo=UTC),
        called_times=[datetime(2026, 12, 10, 1, 35, tzinfo=UTC)],
        service_started_at=datetime(2026, 12, 10, 1, 40, tzinfo=UTC),
        completed_at=datetime(2026, 12, 10, 2, 0, tzinfo=UTC),
        start_counter=cnt_mixed[0],
        complete_counter=cnt_mixed[0],
        token_seq=1,
    )
    await _add_completed_session(
        db_session,
        service=svc_sim,
        issued_date=date(2026, 12, 10),
        checked_in_at=datetime(2026, 12, 10, 1, 30, tzinfo=UTC),
        called_times=[datetime(2026, 12, 10, 1, 35, tzinfo=UTC)],
        service_started_at=datetime(2026, 12, 10, 1, 40, tzinfo=UTC),
        completed_at=datetime(2026, 12, 10, 2, 0, tzinfo=UTC),
        start_counter=cnt_sim[0],
        complete_counter=cnt_sim[0],
        token_seq=1,
    )
    await db_session.commit()

    # Default overview excludes simulated & mixed; NY 02:00 UTC falls on Dec 9, so Dec 10 = 0!
    ov_default = (
        await client.get(
            "/api/v1/admin/analytics/overview",
            params={"start_date": "2026-12-10", "end_date": "2026-12-10"},
        )
    ).json()
    assert ov_default["provenance_summary"]["non_simulated_facilities"] == 1
    assert ov_default["provenance_summary"]["mixed_provenance_facilities"] == 1
    assert ov_default["provenance_summary"]["fully_simulated_facilities"] == 1
    assert ov_default["directory_posture"]["published_listings"] == 1
    assert ov_default["directory_posture"]["active_partners"] == 1
    assert ov_default["directory_posture"]["verified_listings"] == 1
    assert "overlap" in ov_default["directory_posture"]["overlap_note"].lower()
    assert ov_default["window"]["is_production_telemetry"] is False
    assert ov_default["completion_activity"]["completed_sessions"] == 0

    # Including mixed & simulated NEVER combines them into top-level non-simulated totals!
    ov_all = (
        await client.get(
            "/api/v1/admin/analytics/overview",
            params={
                "start_date": "2026-12-10",
                "end_date": "2026-12-10",
                "include_simulated": "true",
                "include_mixed_provenance": "true",
            },
        )
    ).json()
    assert ov_all["operational_totals_scope"] == "non_simulated"
    assert ov_all["completion_activity"]["completed_sessions"] == 0
    assert ov_all["simulated_totals"]["facility_count"] == 1
    assert ov_all["simulated_totals"]["completion_activity"]["completed_sessions"] == 1
    assert ov_all["mixed_provenance_totals"]["facility_count"] == 1
    assert ov_all["mixed_provenance_totals"]["completion_activity"]["completed_sessions"] == 1
    assert ov_all["directory_posture"]["total_facilities_in_scope"] == 3

    facs = (
        await client.get(
            "/api/v1/admin/analytics/facilities",
            params={
                "start_date": "2026-12-10",
                "end_date": "2026-12-10",
                "include_simulated": "true",
                "include_mixed_provenance": "true",
            },
        )
    ).json()
    assert facs["total"] == 3
    by_name = {item["name"]: item for item in facs["items"]}
    assert by_name["Real NY"]["completed_activity_count"] == 0
    assert by_name["Mixed IST"]["completed_activity_count"] == 1
    assert by_name["Sim Fixture"]["completed_activity_count"] == 1


async def test_csv_export_privacy_formula_injection_and_all_datasets(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    loc, svc, counters = await _seed_facility_graph(db_session, name="=CMD|' /C calc'!A0")
    svc.name = "  \t+SUM(1,2)"
    counters[0].name = '\r\n@HYPERLINK("http://evil")'
    await db_session.flush()

    qs = await _add_completed_session(
        db_session,
        service=svc,
        issued_date=date(2026, 12, 12),
        checked_in_at=datetime(2026, 12, 12, 5, 0, tzinfo=UTC),
        called_times=[datetime(2026, 12, 12, 5, 2, tzinfo=UTC)],
        service_started_at=datetime(2026, 12, 12, 5, 3, tzinfo=UTC),
        completed_at=datetime(2026, 12, 12, 5, 10, tzinfo=UTC),
        start_counter=counters[0],
        complete_counter=counters[0],
        token_seq=1,
    )
    qs.user_id = "citizen-pii-secret@example.com"
    await db_session.commit()

    for dataset in ("summary", "daily", "hourly", "services", "counters"):
        resp = await client.get(
            f"/api/v1/operations/facilities/{loc.id}/reports/export.csv",
            params={
                "dataset": dataset,
                "start_date": "2026-12-12",
                "end_date": "2026-12-12",
            },
        )
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/csv")
        assert resp.headers["x-content-type-options"] == "nosniff"
        assert resp.headers["cache-control"].startswith("no-store")
        body = resp.text
        # Privacy check: never expose raw session UUID, token code, or citizen identifier.
        assert str(qs.id) not in body
        assert qs.token_code not in body
        assert "citizen-pii-secret@example.com" not in body

        rows = list(csv.reader(io.StringIO(body)))
        assert len(rows) >= 2
        if dataset == "summary":
            assert rows[1][0].startswith("'=")
        elif dataset == "services":
            assert rows[1][1].startswith("'  \t+SUM")
        elif dataset == "counters":
            assert rows[1][2].startswith("'\r\n@HYPERLINK")


async def test_reporting_and_export_rate_limits_enforced(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loc, _, _ = await _seed_facility_graph(db_session, name="RL Clinic")
    await db_session.commit()

    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "RATE_LIMIT_REPORTS_READ_MAX", 2)
    monkeypatch.setattr(settings, "RATE_LIMIT_REPORTS_EXPORT_MAX", 1)
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_ANALYTICS_MAX", 1)

    read_url = f"/api/v1/operations/facilities/{loc.id}/reports/summary"
    assert (await client.get(read_url)).status_code == 200
    assert (await client.get(read_url)).status_code == 200
    r429 = await client.get(read_url)
    assert r429.status_code == 429
    assert "retry-after" in r429.headers

    exp_url = f"/api/v1/operations/facilities/{loc.id}/reports/export.csv"
    assert (await client.get(exp_url)).status_code == 200
    assert (await client.get(exp_url)).status_code == 429

    adm_url = "/api/v1/admin/analytics/overview"
    assert (await client.get(adm_url)).status_code == 200
    assert (await client.get(adm_url)).status_code == 429
    assert app is not None


async def test_services_breakdown_hourly_non_empty_and_conflicting_cancelled_event(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    loc, svc1, cnts = await _seed_facility_graph(db_session, name="Multi Service Hosp")
    svc2 = Service(
        id=uuid.uuid4(),
        location_id=loc.id,
        name="Lab Desk",
        status="active",
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        verification_status=VerificationStatus.UNVERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=DataProvenance.MANUALLY_MAINTAINED,
        is_archived=False,
    )
    db_session.add(svc2)
    await db_session.flush()

    d = date(2026, 12, 14)
    t0 = datetime(2026, 12, 14, 4, 0, tzinfo=UTC)
    # Completed session with conflicting CANCELLED event
    await _add_completed_session(
        db_session,
        service=svc1,
        issued_date=d,
        checked_in_at=t0,
        called_times=[t0 + timedelta(seconds=60)],
        service_started_at=t0 + timedelta(seconds=120),
        completed_at=t0 + timedelta(seconds=420),
        start_counter=cnts[0],
        complete_counter=cnts[0],
        extra_conflicting_terminal=QueueEventType.CANCELLED,
        token_seq=1,
    )
    # In-flight only session on svc2 -> completion rate denominator is 0 -> null!
    db_session.add(
        QueueSession(
            id=uuid.uuid4(),
            service_id=svc2.id,
            token_code="LAB-001",
            token_sequence=1,
            issued_date=d,
            token_is_legacy=False,
            status=QueueSessionStatus.WAITING,
            checked_in_at=t0,
        )
    )
    await db_session.commit()

    svcs_resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/services",
        params={"start_date": d.isoformat(), "end_date": d.isoformat(), "limit": 10, "offset": 0},
    )
    assert svcs_resp.status_code == 200
    s_data = svcs_resp.json()
    assert s_data["total"] == 2
    by_svc = {item["service_id"]: item for item in s_data["items"]}
    assert by_svc[str(svc2.id)]["intake_cohort"]["completion_rate"]["rate"] is None
    assert by_svc[str(svc2.id)]["intake_cohort"]["completion_rate"]["in_flight_count"] == 1
    assert by_svc[str(svc1.id)]["completion_activity"]["completed_sessions"] == 1

    # Hourly with include_empty=false returns only active hours
    h_resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/hourly",
        params={
            "start_date": d.isoformat(),
            "end_date": d.isoformat(),
            "include_empty": "false",
        },
    )
    assert h_resp.status_code == 200
    h_data = h_resp.json()
    assert h_data["include_empty"] is False
    assert h_data["total"] == 1
    assert h_data["items"][0]["checked_in_count"] == 2
    assert h_data["items"][0]["completed_activity_count"] == 1

    # Conflicting CANCELLED + SERVICE_COMPLETED -> unknown completing counter
    c_resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/counters",
        params={"start_date": d.isoformat(), "end_date": d.isoformat()},
    )
    assert c_resp.status_code == 200
    c_data = c_resp.json()
    assert c_data["unknown_completing_counter_count"] == 1
    assert c_data["data_quality"]["conflicting_terminal_events_detected"] == 1


async def test_staffed_active_counter_capacity_semantics(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
    make_user,
) -> None:
    loc_a, svc_a, cnts_a = await _seed_facility_graph(
        db_session, name="Capacity Clinic A", num_counters=5
    )
    svc_a2 = Service(
        id=uuid.uuid4(),
        location_id=loc_a.id,
        name="Pharmacy A2",
        status="active",
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        verification_status=VerificationStatus.UNVERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=DataProvenance.MANUALLY_MAINTAINED,
        is_archived=False,
    )
    db_session.add(svc_a2)
    await db_session.flush()
    cnt_a2 = Counter(
        id=uuid.uuid4(),
        service_id=svc_a2.id,
        name="Pharm C1",
        status=CounterStatus.ACTIVE,
    )
    db_session.add(cnt_a2)

    loc_b, svc_b, cnts_b = await _seed_facility_graph(
        db_session, name="Capacity Clinic B", num_counters=1
    )
    await db_session.commit()

    # cnts_a[0]: ACTIVE + active OPERATOR membership (svc_a) + unreleased -> STAFFED
    # cnts_a[1]: ACTIVE + no assignment -> UNSTAFFED
    # cnts_a[2]: ACTIVE + RELEASED assignment -> UNSTAFFED
    # cnts_a[3]: ACTIVE + REVOKED membership + unreleased assignment -> UNSTAFFED
    # cnts_a[4]: PAUSED + active FACILITY_MANAGER + unreleased -> PAUSED (NOT active/staffed)
    # cnt_a2: ACTIVE + active user assigned to svc_a (wrong service!) -> UNSTAFFED
    # cnts_b[0]: ACTIVE + active user INACTIVE flag -> UNSTAFFED
    cnts_a[4].status = CounterStatus.PAUSED
    await db_session.flush()

    u_staffed, _, _ = await make_user("stf@example.org", UserRole.OPERATOR, "Staffed Op")
    u_released, _, _ = await make_user("rel@example.org", UserRole.OPERATOR, "Released Op")
    u_revoked, _, _ = await make_user("rvk@example.org", UserRole.OPERATOR, "Revoked Op")
    u_paused_mgr, _, _ = await make_user("pmg@example.org", UserRole.OPERATOR, "Paused Mgr")
    u_wrong_svc, _, _ = await make_user("wsv@example.org", UserRole.OPERATOR, "Wrong Svc Op")
    u_inactive, _, _ = await make_user(
        "ina@example.org", UserRole.OPERATOR, "Inactive Op", is_active=False
    )

    fm_staffed = await _grant_membership(
        db_session, u_staffed, loc_a, FacilityRole.OPERATOR, service=svc_a
    )
    fm_released = await _grant_membership(
        db_session, u_released, loc_a, FacilityRole.OPERATOR, service=svc_a
    )
    fm_revoked = await _grant_membership(
        db_session, u_revoked, loc_a, FacilityRole.OPERATOR, service=svc_a, is_active=False
    )
    fm_paused_mgr = await _grant_membership(
        db_session, u_paused_mgr, loc_a, FacilityRole.FACILITY_MANAGER
    )
    fm_wrong_svc = await _grant_membership(
        db_session, u_wrong_svc, loc_a, FacilityRole.OPERATOR, service=svc_a
    )
    fm_inactive = await _grant_membership(
        db_session, u_inactive, loc_b, FacilityRole.OPERATOR, service=svc_b
    )

    db_session.add_all(
        [
            CounterAssignment(
                id=uuid.uuid4(),
                counter_id=cnts_a[0].id,
                facility_membership_id=fm_staffed.id,
                user_id=u_staffed.id,
            ),
            CounterAssignment(
                id=uuid.uuid4(),
                counter_id=cnts_a[2].id,
                facility_membership_id=fm_released.id,
                user_id=u_released.id,
                released_at=datetime.now(UTC),
            ),
            CounterAssignment(
                id=uuid.uuid4(),
                counter_id=cnts_a[3].id,
                facility_membership_id=fm_revoked.id,
                user_id=u_revoked.id,
            ),
            CounterAssignment(
                id=uuid.uuid4(),
                counter_id=cnts_a[4].id,
                facility_membership_id=fm_paused_mgr.id,
                user_id=u_paused_mgr.id,
            ),
            CounterAssignment(
                id=uuid.uuid4(),
                counter_id=cnt_a2.id,
                facility_membership_id=fm_wrong_svc.id,
                user_id=u_wrong_svc.id,
            ),
            CounterAssignment(
                id=uuid.uuid4(),
                counter_id=cnts_b[0].id,
                facility_membership_id=fm_inactive.id,
                user_id=u_inactive.id,
            ),
        ]
    )
    await db_session.commit()

    # Facility A overall: 5 active (4 on svc_a + 1 on svc_a2), 1 staffed, 4 unstaffed, 1 paused.
    sum_a = (await client.get(f"/api/v1/operations/facilities/{loc_a.id}/reports/summary")).json()
    snap = sum_a["current_snapshot"]
    assert snap["active_counters_now"] == 5
    assert snap["staffed_active_counters_now"] == 1
    assert snap["unstaffed_active_counters_now"] == 4
    assert snap["paused_counters_now"] == 1
    assert snap["total_counters"] == 6
    assert "not historical" in snap["snapshot_note"].lower()

    # Scoped to svc_a2 only: 1 active, 0 staffed (wrong-service operator excluded!).
    sum_a2 = (
        await client.get(
            f"/api/v1/operations/facilities/{loc_a.id}/reports/summary",
            params={"service_id": str(svc_a2.id)},
        )
    ).json()
    assert sum_a2["current_snapshot"]["active_counters_now"] == 1
    assert sum_a2["current_snapshot"]["staffed_active_counters_now"] == 0
    assert sum_a2["current_snapshot"]["unstaffed_active_counters_now"] == 1

    # Services breakdown matches per service.
    svcs_a = (await client.get(f"/api/v1/operations/facilities/{loc_a.id}/reports/services")).json()
    by_sid = {item["service_id"]: item for item in svcs_a["items"]}
    assert by_sid[str(svc_a.id)]["active_counters_now"] == 4
    assert by_sid[str(svc_a.id)]["staffed_active_counters_now"] == 1
    assert by_sid[str(svc_a.id)]["unstaffed_active_counters_now"] == 3
    assert by_sid[str(svc_a2.id)]["active_counters_now"] == 1
    assert by_sid[str(svc_a2.id)]["staffed_active_counters_now"] == 0
    assert by_sid[str(svc_a2.id)]["unstaffed_active_counters_now"] == 1

    # Facility B: inactive user does NOT count as staffed.
    sum_b = (await client.get(f"/api/v1/operations/facilities/{loc_b.id}/reports/summary")).json()
    assert sum_b["current_snapshot"]["active_counters_now"] == 1
    assert sum_b["current_snapshot"]["staffed_active_counters_now"] == 0
    assert sum_b["current_snapshot"]["unstaffed_active_counters_now"] == 1

    # CSV exports expose staffed/unstaffed columns.
    csv_sum = (
        await client.get(
            f"/api/v1/operations/facilities/{loc_a.id}/reports/export.csv",
            params={"dataset": "summary"},
        )
    ).text
    assert "staffed_active_counters_now" in csv_sum
    assert "unstaffed_active_counters_now" in csv_sum

    # Admin analytics facilities exposes staffed/unstaffed accurately (batched query).
    adm_facs = (await client.get("/api/v1/admin/analytics/facilities")).json()
    by_fid = {item["facility_id"]: item for item in adm_facs["items"]}
    assert by_fid[str(loc_a.id)]["staffed_active_counters_now"] == 1
    assert by_fid[str(loc_a.id)]["unstaffed_active_counters_now"] == 4
    assert by_fid[str(loc_b.id)]["staffed_active_counters_now"] == 0
    assert by_fid[str(loc_b.id)]["unstaffed_active_counters_now"] == 1


async def test_malformed_handoff_metadata_uuid_does_not_crash_sql_attribution(
    db_session: AsyncSession,
    client: httpx.AsyncClient,
) -> None:
    loc, svc, cnts = await _seed_facility_graph(db_session, name="Malformed Meta Clinic")
    d = date(2026, 12, 15)
    t0 = datetime(2026, 12, 15, 5, 0, tzinfo=UTC)
    qs = await _add_completed_session(
        db_session,
        service=svc,
        issued_date=d,
        checked_in_at=t0,
        called_times=[t0 + timedelta(seconds=30)],
        service_started_at=t0 + timedelta(seconds=60),
        completed_at=t0 + timedelta(seconds=300),
        start_counter=cnts[0],
        complete_counter=cnts[1],
        token_seq=1,
    )
    db_session.add(
        QueueEvent(
            id=uuid.uuid4(),
            queue_session_id=qs.id,
            facility_id=loc.id,
            service_id=svc.id,
            counter_id=cnts[1].id,
            event_type=QueueEventType.SESSION_HANDED_OFF,
            event_time=t0 + timedelta(seconds=120),
            previous_status=QueueSessionStatus.IN_SERVICE,
            new_status=QueueSessionStatus.IN_SERVICE,
            event_metadata={
                "source_counter_id": "not-a-valid-uuid",
                "destination_counter_id": "also-invalid",
            },
        )
    )
    await db_session.commit()

    resp = await client.get(
        f"/api/v1/operations/facilities/{loc.id}/reports/counters",
        params={"start_date": d.isoformat(), "end_date": d.isoformat()},
    )
    assert resp.status_code == 200
    by_id = {item["counter_id"]: item for item in resp.json()["items"]}
    # Invalid destination_counter_id falls back to event.counter_id (cnts[1]) safely.
    assert by_id[str(cnts[1].id)]["handoffs_in"] == 1
    assert by_id[str(cnts[1].id)]["completed_sessions"] == 1
