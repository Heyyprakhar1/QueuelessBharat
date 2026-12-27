"""Phase 2D integration, security, concurrency & retention tests.

Covers:
- Admin-only partnership onboarding, mass-assignment protection, readiness evaluation,
  and explicit lifecycle transitions.
- Suspension blocking new admissions/calls while preserving and draining existing sessions.
- Facility-scoped counter lifecycle (`active`, `paused`, `maintenance`, `inactive`) and moves.
- Service operational availability (`paused` stops admissions, honest unavailable estimates).
- Structured counter session handoff (RBAC, cross-service/busy rejections, preserved
  ServiceSession & token identity, revoked-operator recovery, idempotency).
- Minimal operational settings (timezone validation, future-only token prefix, advisory no-show).
- Bounded idempotency retention cleanup CLI (dry-run, min floor, terminal-only deletion).
- Real PostgreSQL concurrency (suspension vs check-in, handoff vs complete, shared-destination
  handoff contention / deadlock check).
"""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import (
    ValkeyRateLimitStore,
    get_rate_limit_store,
    set_rate_limit_store,
)
from app.db.session import async_session_factory
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    FacilityOwnership,
    FacilityRole,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    QueueEventType,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.exceptions import ConflictError
from app.domain.models import (
    Counter,
    CounterAssignment,
    DirectoryAuditLog,
    FacilityMembership,
    Location,
    QueueEvent,
    QueueIdempotencyKey,
    QueueSession,
    Service,
    ServiceSession,
    User,
)
from app.schemas.operations import (
    CounterStatusUpdateRequest,
    ServiceAvailabilityUpdateRequest,
    ServiceOperationalSettingsUpdate,
)
from app.services.operations_service import OperationsService
from app.services.partnership_service import PartnershipService
from app.services.queue_service import QueueService
from app.services.tenancy_service import TenancyService
from scripts.cleanup_idempotency import report_idempotency_retention


async def _make_real_facility_bundle(
    db: AsyncSession,
    *,
    partnership_status: PartnershipStatus = PartnershipStatus.UNPARTNERED,
    data_provenance: DataProvenance = DataProvenance.MANUALLY_MAINTAINED,
    publication_status: PublicationStatus = PublicationStatus.PUBLISHED,
    availability_status: ServiceAvailabilityStatus = ServiceAvailabilityStatus.AVAILABLE,
    counter_count: int = 2,
    city: str = "Jaipur",
) -> dict:
    city_code = city.lower().replace(" ", "-")
    loc = Location(
        slug=f"fac-{uuid.uuid4().hex[:8]}",
        name=f"Civic Test Centre {uuid.uuid4().hex[:4]}",
        category=LocationCategory.HOSPITAL.value,
        address="100 Station Road",
        city=city,
        city_code=city_code,
        state="Rajasthan",
        state_code="rajasthan",
        timezone="Asia/Kolkata",
        status=LocationStatus.ACTIVE.value,
        ownership_type=FacilityOwnership.GOVERNMENT.value,
        verification_status=VerificationStatus.UNVERIFIED.value,
        partnership_status=partnership_status.value,
        publication_status=publication_status.value,
        data_provenance=data_provenance.value,
        is_archived=False,
    )
    db.add(loc)
    await db.flush()

    svc = Service(
        location_id=loc.id,
        name="OPD Desk",
        token_prefix="OPD",
        status=ServiceStatus.ACTIVE.value,
        availability_status=availability_status.value,
        verification_status=VerificationStatus.UNVERIFIED.value,
        publication_status=publication_status.value,
        data_provenance=data_provenance.value,
        is_archived=False,
    )
    db.add(svc)
    await db.flush()

    counters = []
    for idx in range(1, counter_count + 1):
        c = Counter(
            service_id=svc.id,
            name=f"Counter {idx}",
            status=CounterStatus.ACTIVE.value,
        )
        db.add(c)
        counters.append(c)
    await db.commit()
    for c in counters:
        await db.refresh(c)
    await db.refresh(loc)
    await db.refresh(svc)
    return {"location": loc, "service": svc, "counters": counters}


async def _add_member(
    db: AsyncSession,
    *,
    user: User,
    location: Location,
    facility_role: FacilityRole,
    service: Service | None = None,
    counter: Counter | None = None,
) -> tuple[FacilityMembership, CounterAssignment | None]:
    fm = FacilityMembership(
        location_id=location.id,
        user_id=user.id,
        facility_role=facility_role.value,
        assigned_service_id=service.id if service else None,
        is_active=True,
    )
    db.add(fm)
    await db.flush()
    ca = None
    if counter is not None:
        ca = CounterAssignment(
            counter_id=counter.id,
            facility_membership_id=fm.id,
            user_id=user.id,
        )
        db.add(ca)
    await db.commit()
    await db.refresh(fm)
    if ca:
        await db.refresh(ca)
    return fm, ca


@pytest.mark.asyncio
async def test_partnership_onboarding_rbac_readiness_and_lifecycle(
    client: AsyncClient, db_session: AsyncSession, make_user
) -> None:
    _, _, admin_hdr = await make_user(f"admin-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    mgr, _, mgr_hdr = await make_user(f"mgr-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)
    op, _, op_hdr = await make_user(f"op-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)
    _, _, cit_hdr = await make_user(f"cit-{uuid.uuid4().hex[:6]}@example.org", UserRole.CITIZEN)

    bundle = await _make_real_facility_bundle(db_session, counter_count=1)
    loc, svc, cnt = bundle["location"], bundle["service"], bundle["counters"][0]
    await _add_member(
        db_session, user=mgr, location=loc, facility_role=FacilityRole.FACILITY_MANAGER
    )

    # Mass assignment protection on generic directory update
    mass_res = await client.patch(
        f"/api/v1/admin/directory/facilities/{loc.id}",
        headers=admin_hdr,
        json={"partnership_status": "active_partner"},
    )
    assert mass_res.status_code in (200, 422)
    await db_session.refresh(loc)
    assert loc.partnership_status == PartnershipStatus.UNPARTNERED.value

    # Non-admin roles strictly denied on partnership onboarding & transitions
    for hdr in (cit_hdr, op_hdr, mgr_hdr):
        r1 = await client.get(
            f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=hdr
        )
        assert r1.status_code == 403
        r2 = await client.post(
            f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
            headers=hdr,
            json={"target_status": "partner_requested"},
        )
        assert r2.status_code == 403

    # Simulated facility cannot initiate onboarding or become active partner
    sim_bundle = await _make_real_facility_bundle(
        db_session, data_provenance=DataProvenance.SIMULATED, counter_count=1
    )
    sim_app = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers=admin_hdr,
        json={
            "location_id": str(sim_bundle["location"].id),
            "official_facility_name": "Sim Clinic",
            "representative_name": "Demo Rep",
            "work_email": "demo@example.org",
        },
    )
    assert sim_app.status_code == 409

    # Reject skipped transitions (UNPARTNERED -> ACTIVE_PARTNER)
    skip_res = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "active_partner"},
    )
    assert skip_res.status_code == 409

    # UNPARTNERED -> PARTNER_REQUESTED -> ONBOARDING
    t1 = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "partner_requested", "reason": "Initial inquiry"},
    )
    assert t1.status_code == 200
    t2 = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "onboarding", "reason": "Review started"},
    )
    assert t2.status_code == 200

    # Readiness initially fails (no verified rep, no active counter assignment)
    rd1 = await client.get(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=admin_hdr
    )
    assert rd1.status_code == 200
    body1 = rd1.json()
    assert body1["ready_for_activation"] is False
    assert "verified_representative" in body1["failed_checks"]
    assert "active_counter_and_assignment" in body1["failed_checks"]

    # Activation rejected while readiness fails
    bad_act = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "active_partner"},
    )
    assert bad_act.status_code == 409

    # Create application; cannot approve before rep verification
    app_res = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers=admin_hdr,
        json={
            "location_id": str(loc.id),
            "official_facility_name": loc.name,
            "representative_name": "Anita Sharma",
            "work_email": "anita@example.org",
            "evidence_reference": "ref-board-letter-2026-01",
        },
    )
    assert app_res.status_code == 201
    app_id = app_res.json()["id"]

    premature_approve = await client.patch(
        f"/api/v1/admin/partnerships/applications/{app_id}/status",
        headers=admin_hdr,
        json={"status": "approved"},
    )
    assert premature_approve.status_code == 409

    # Verify rep, approve application, and assign operator to counter
    ver = await client.post(
        f"/api/v1/admin/partnerships/applications/{app_id}/verify-representative",
        headers=admin_hdr,
        json={"evidence_reference": "ref-signed-auth-01", "note": "Verified via official email"},
    )
    assert ver.status_code == 200 and ver.json()["representative_verified"] is True

    appr = await client.patch(
        f"/api/v1/admin/partnerships/applications/{app_id}/status",
        headers=admin_hdr,
        json={"status": "approved"},
    )
    assert appr.status_code == 200 and appr.json()["status"] == "approved"

    await _add_member(
        db_session,
        user=op,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=cnt,
    )

    # Readiness now passes, yet facility is STILL onboarding (no auto-activation!)
    rd2 = await client.get(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=admin_hdr
    )
    assert rd2.status_code == 200
    assert rd2.json()["ready_for_activation"] is True
    assert rd2.json()["partnership_status"] == "onboarding"

    # Explicit ADMIN activation succeeds and logs immutable audit row
    act = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "active_partner", "reason": "All onboarding checks verified"},
    )
    assert act.status_code == 200
    assert act.json()["new_status"] == "active_partner"

    audit_count = (
        await db_session.execute(
            select(func.count(DirectoryAuditLog.id)).where(
                DirectoryAuditLog.entity_type == "partnership_status",
                DirectoryAuditLog.entity_id == loc.id,
            )
        )
    ).scalar_one()
    assert audit_count == 3


@pytest.mark.asyncio
async def test_suspension_blocks_new_admissions_and_drains_safely(
    client: AsyncClient, db_session: AsyncSession, make_user
) -> None:
    _, _, admin_hdr = await make_user(f"admin-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    op, _, op_hdr = await make_user(f"op-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)
    _, _, cit_hdr = await make_user(f"cit-{uuid.uuid4().hex[:6]}@example.org", UserRole.CITIZEN)

    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=1
    )
    loc, svc, cnt = bundle["location"], bundle["service"], bundle["counters"][0]
    await _add_member(
        db_session,
        user=op,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=cnt,
    )

    # Check in two citizens: s1 will be IN_SERVICE, s2 stays WAITING
    c1 = await client.post(
        "/api/v1/queue/check-in",
        headers=cit_hdr,
        json={"service_id": str(svc.id), "idempotency_key": "sus-c1"},
    )
    assert c1.status_code == 201
    s1_id = c1.json()["id"]

    c2 = await client.post(
        "/api/v1/queue/check-in",
        headers=op_hdr,
        json={"service_id": str(svc.id), "user_id": "Walk-in 2", "idempotency_key": "sus-c2"},
    )
    assert c2.status_code == 201
    s2_id = c2.json()["id"]

    called = await client.post(
        f"/api/v1/queue/services/{svc.id}/call-next",
        headers=op_hdr,
        json={"idempotency_key": "sus-call-1"},
    )
    assert called.status_code == 200 and called.json()["id"] == s1_id

    started = await client.post(
        f"/api/v1/queue/{s1_id}/start",
        headers=op_hdr,
        json={"idempotency_key": "sus-start-1"},
    )
    assert started.status_code == 200 and started.json()["status"] == "IN_SERVICE"

    # Suspend requires reason
    no_reason = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "suspended"},
    )
    assert no_reason.status_code == 400

    sus = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "suspended", "reason": "Scheduled compliance review"},
    )
    assert sus.status_code == 200

    # New check-in, walk-in, call-next, and direct call are immediately blocked
    assert (
        await client.post(
            "/api/v1/queue/check-in",
            headers=cit_hdr,
            json={"service_id": str(svc.id), "idempotency_key": "sus-blocked-cit"},
        )
    ).status_code == 403
    assert (
        await client.post(
            "/api/v1/queue/check-in",
            headers=op_hdr,
            json={"service_id": str(svc.id), "user_id": "Walk-in", "idempotency_key": "sus-wi"},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/queue/services/{svc.id}/call-next",
            headers=op_hdr,
            json={"idempotency_key": "sus-cn-blocked"},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/queue/{s2_id}/call",
            headers=op_hdr,
            json={"idempotency_key": "sus-call-blocked"},
        )
    ).status_code == 403

    # Existing sessions are preserved: citizen can view & cancel s2; operator can complete s1
    assert (await client.get(f"/api/v1/queue/{s2_id}/status", headers=op_hdr)).status_code == 200
    assert (
        await client.post(
            f"/api/v1/queue/{s2_id}/cancel",
            headers=op_hdr,
            json={"reason": "Leaving early", "idempotency_key": "sus-cancel-s2"},
        )
    ).status_code == 200
    done = await client.post(
        f"/api/v1/queue/{s1_id}/complete",
        headers=op_hdr,
        json={"idempotency_key": "sus-complete-s1"},
    )
    assert done.status_code == 200 and done.json()["status"] == "COMPLETED"

    # Reactivation fails without verified rep, succeeds once verified
    bad_react = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "active_partner"},
    )
    assert bad_react.status_code == 409

    app_res = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers=admin_hdr,
        json={
            "location_id": str(loc.id),
            "official_facility_name": loc.name,
            "representative_name": "Rep Two",
            "work_email": "rep2@example.org",
        },
    )
    await client.post(
        f"/api/v1/admin/partnerships/applications/{app_res.json()['id']}/verify-representative",
        headers=admin_hdr,
        json={"note": "Re-verified"},
    )
    ok_react = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "active_partner", "reason": "Review passed"},
    )
    assert ok_react.status_code == 200


@pytest.mark.asyncio
async def test_counter_lifecycle_service_availability_and_handoff(
    client: AsyncClient, db_session: AsyncSession, make_user
) -> None:
    mgr, _, mgr_hdr = await make_user(f"mgr-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)
    op1, _, op1_hdr = await make_user(f"op1-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)
    op2, _, op2_hdr = await make_user(f"op2-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)
    _, _, cit_hdr = await make_user(f"cit-{uuid.uuid4().hex[:6]}@example.org", UserRole.CITIZEN)
    other_mgr, _, other_mgr_hdr = await make_user(
        f"omgr-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR
    )

    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=2
    )
    other_bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=1
    )
    loc, svc = bundle["location"], bundle["service"]
    c1, c2 = bundle["counters"][0], bundle["counters"][1]
    other_cnt = other_bundle["counters"][0]

    await _add_member(
        db_session, user=mgr, location=loc, facility_role=FacilityRole.FACILITY_MANAGER
    )
    await _add_member(
        db_session,
        user=other_mgr,
        location=other_bundle["location"],
        facility_role=FacilityRole.FACILITY_MANAGER,
    )
    fm1, ca1 = await _add_member(
        db_session,
        user=op1,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=c1,
    )
    await _add_member(
        db_session,
        user=op2,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=c2,
    )

    # Check in, call to Counter 1, start service
    chk = await client.post(
        "/api/v1/queue/check-in",
        headers=cit_hdr,
        json={"service_id": str(svc.id), "idempotency_key": "ho-chk-1"},
    )
    assert chk.status_code == 201
    qs_id = chk.json()["id"]
    token_code = chk.json()["token_code"]
    checked_in_at = chk.json()["checked_in_at"]

    await client.post(
        f"/api/v1/queue/services/{svc.id}/call-next",
        headers=op1_hdr,
        json={"idempotency_key": "ho-cn-1"},
    )
    st = await client.post(
        f"/api/v1/queue/{qs_id}/start",
        headers=op1_hdr,
        json={"idempotency_key": "ho-st-1"},
    )
    assert st.status_code == 200
    started_at = st.json()["service_started_at"]

    # Counter maintenance/inactive rejected while occupied; pause allowed!
    assert (
        await client.patch(
            f"/api/v1/counters/{c1.id}/status",
            headers=mgr_hdr,
            json={"status": "maintenance"},
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"/api/v1/counters/{c1.id}/status",
            headers=mgr_hdr,
            json={"status": "inactive"},
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"/api/v1/counters/{c1.id}/status",
            headers=op1_hdr,
            json={"status": "paused"},
        )
    ).status_code == 403
    assert (
        await client.patch(
            f"/api/v1/counters/{c1.id}/status",
            headers=other_mgr_hdr,
            json={"status": "paused"},
        )
    ).status_code == 403

    paused_res = await client.patch(
        f"/api/v1/counters/{c1.id}/status",
        headers=mgr_hdr,
        json={"status": "paused", "reason": "Printer jam"},
    )
    assert paused_res.status_code == 200 and paused_res.json()["status"] == "paused"

    # Paused counter excluded from active_counters in estimator
    q_status = await client.get(f"/api/v1/services/{svc.id}/queue-status")
    assert q_status.status_code == 200
    assert q_status.json()["active_counters"] == 1

    # Cross-facility counter move forbidden
    assert (
        await client.patch(
            f"/api/v1/counters/{c1.id}",
            headers=mgr_hdr,
            json={"service_id": str(other_bundle["service"].id)},
        )
    ).status_code == 403

    # Moving occupied counter to same-facility second service rejected
    svc2 = Service(
        location_id=loc.id,
        name="Records",
        status=ServiceStatus.ACTIVE.value,
        availability_status=ServiceAvailabilityStatus.AVAILABLE.value,
        publication_status=PublicationStatus.PUBLISHED.value,
        data_provenance=DataProvenance.MANUALLY_MAINTAINED.value,
    )
    db_session.add(svc2)
    await db_session.commit()
    assert (
        await client.patch(
            f"/api/v1/counters/{c1.id}",
            headers=mgr_hdr,
            json={"service_id": str(svc2.id)},
        )
    ).status_code == 409

    # Revoke op1's membership; session survives and manager can hand off to Counter 2
    fm1.is_active = False
    fm1.revoked_at = datetime.now(UTC)
    if ca1:
        ca1.released_at = datetime.now(UTC)
    await db_session.commit()

    # RBAC: operator & cross-facility manager cannot hand off
    assert (
        await client.post(
            f"/api/v1/queue/{qs_id}/handoff",
            headers=op2_hdr,
            json={"destination_counter_id": str(c2.id)},
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/queue/{qs_id}/handoff",
            headers=other_mgr_hdr,
            json={"destination_counter_id": str(c2.id)},
        )
    ).status_code == 403
    # Cross-service destination rejected
    assert (
        await client.post(
            f"/api/v1/queue/{qs_id}/handoff",
            headers=mgr_hdr,
            json={"destination_counter_id": str(other_cnt.id)},
        )
    ).status_code == 403

    # Valid idempotent handoff C1 -> C2
    ho1 = await client.post(
        f"/api/v1/queue/{qs_id}/handoff",
        headers=mgr_hdr,
        json={
            "destination_counter_id": str(c2.id),
            "reason": "Printer jam recovery",
            "idempotency_key": "ho-key-1",
        },
    )
    assert ho1.status_code == 200
    body = ho1.json()
    assert body["active_counter_id"] == str(c2.id)
    assert body["token_code"] == token_code
    assert body["checked_in_at"] == checked_in_at
    assert body["service_started_at"] == started_at
    assert body["status"] == "IN_SERVICE"

    # Idempotent replay yields identical result, single event, single ServiceSession
    ho_replay = await client.post(
        f"/api/v1/queue/{qs_id}/handoff",
        headers=mgr_hdr,
        json={
            "destination_counter_id": str(c2.id),
            "reason": "Printer jam recovery",
            "idempotency_key": "ho-key-1",
        },
    )
    assert ho_replay.status_code == 200
    assert ho_replay.json()["id"] == qs_id

    ev_count = (
        await db_session.execute(
            select(func.count(QueueEvent.id)).where(
                QueueEvent.queue_session_id == uuid.UUID(qs_id),
                QueueEvent.event_type == QueueEventType.SESSION_HANDED_OFF.value,
            )
        )
    ).scalar_one()
    assert ev_count == 1

    ss_count = (
        await db_session.execute(
            select(func.count(ServiceSession.id)).where(
                ServiceSession.queue_session_id == uuid.UUID(qs_id)
            )
        )
    ).scalar_one()
    assert ss_count == 1

    # Revoked op1 still denied; op2 (assigned to C2) can complete!
    assert (
        await client.post(f"/api/v1/queue/{qs_id}/complete", headers=op1_hdr)
    ).status_code == 403
    comp = await client.post(
        f"/api/v1/queue/{qs_id}/complete",
        headers=op2_hdr,
        json={"idempotency_key": "ho-complete-2"},
    )
    assert comp.status_code == 200 and comp.json()["status"] == "COMPLETED"

    # Now Counter 1 is empty and can move to maintenance
    maint = await client.patch(
        f"/api/v1/counters/{c1.id}/status",
        headers=mgr_hdr,
        json={"status": "maintenance", "reason": "Repairing printer"},
    )
    assert maint.status_code == 200 and maint.json()["status"] == "maintenance"

    # Service availability: PAUSED blocks new check-ins, yields honest unavailable estimate
    p_svc = await client.patch(
        f"/api/v1/operations/services/{svc.id}/availability",
        headers=mgr_hdr,
        json={"availability_status": "paused", "reason": "Lunch break"},
    )
    assert p_svc.status_code == 200 and p_svc.json()["availability_status"] == "paused"
    assert (
        await client.post(
            "/api/v1/queue/check-in",
            headers=cit_hdr,
            json={"service_id": str(svc.id), "idempotency_key": "paused-blk"},
        )
    ).status_code == 403
    paused_qs = await client.get(f"/api/v1/services/{svc.id}/queue-status")
    assert paused_qs.status_code == 200
    assert paused_qs.json()["estimated_wait"]["is_available"] is False
    assert "paused" in paused_qs.json()["estimated_wait"]["reason"].lower()

    # Operational settings: invalid timezone rejected; valid prefix applies to future tokens only
    bad_tz = await client.patch(
        f"/api/v1/operations/facilities/{loc.id}/settings",
        headers=mgr_hdr,
        json={"timezone": "Mars/Olympus"},
    )
    assert bad_tz.status_code == 422

    ok_set = await client.patch(
        f"/api/v1/operations/facilities/{loc.id}/settings",
        headers=mgr_hdr,
        json={
            "timezone": "Asia/Kolkata",
            "advisory_no_show_minutes": 10,
            "operating_hours": {"mon": [{"open": "09:00", "close": "17:00"}]},
            "operational_support_contact": "desk@example.org",
        },
    )
    assert ok_set.status_code == 200
    assert ok_set.json()["advisory_no_show_minutes"] == 10

    pref_res = await client.patch(
        f"/api/v1/operations/services/{svc.id}/settings",
        headers=mgr_hdr,
        json={"token_prefix": "GEN"},
    )
    assert pref_res.status_code == 200 and pref_res.json()["token_prefix"] == "GEN"

    # Existing completed session kept original immutable OPD-* token code
    orig = await client.get(f"/api/v1/queue/{qs_id}", headers=cit_hdr)
    assert orig.json()["token_code"] == token_code


@pytest.mark.asyncio
async def test_cleanup_idempotency_retention_safety(
    client: AsyncClient, db_session: AsyncSession, make_user
) -> None:
    actor, _, actor_hdr = await make_user(
        f"clean-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN
    )
    _, _, cit_hdr = await make_user(f"ccit-{uuid.uuid4().hex[:6]}@example.org", UserRole.CITIZEN)
    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=1
    )
    svc, cnt = bundle["service"], bundle["counters"][0]
    now = datetime.now(UTC)

    # 1. Expired terminal session key
    s_done = QueueSession(
        service_id=svc.id,
        token_code="OPD-001",
        status=QueueSessionStatus.COMPLETED.value,
        checked_in_at=now - timedelta(days=40),
    )
    # 2. Expired WAITING (non-terminal) session key
    s_wait = QueueSession(
        service_id=svc.id,
        token_code="OPD-002",
        status=QueueSessionStatus.WAITING.value,
        checked_in_at=now - timedelta(days=40),
    )
    # 3. Fresh terminal session key
    s_fresh = QueueSession(
        service_id=svc.id,
        token_code="OPD-003",
        status=QueueSessionStatus.COMPLETED.value,
        checked_in_at=now - timedelta(days=2),
    )
    db_session.add_all([s_done, s_wait, s_fresh])
    await db_session.flush()

    ev = QueueEvent(
        queue_session_id=s_done.id,
        event_type=QueueEventType.SERVICE_COMPLETED.value,
        event_time=now - timedelta(days=40),
        event_metadata={},
    )
    k_old_done = QueueIdempotencyKey(
        scope_key="a" * 64,
        actor_user_id=actor.id,
        operation="complete_service",
        resource_id=s_done.id,
        idempotency_key="k1",
        request_fingerprint="f" * 64,
        queue_session_id=s_done.id,
        response_snapshot={},
        created_at=now - timedelta(days=40),
    )
    k_old_wait = QueueIdempotencyKey(
        scope_key="b" * 64,
        actor_user_id=actor.id,
        operation="check_in",
        resource_id=svc.id,
        idempotency_key="k2",
        request_fingerprint="f" * 64,
        queue_session_id=s_wait.id,
        response_snapshot={},
        created_at=now - timedelta(days=40),
    )
    k_fresh_done = QueueIdempotencyKey(
        scope_key="c" * 64,
        actor_user_id=actor.id,
        operation="complete_service",
        resource_id=s_fresh.id,
        idempotency_key="k3",
        request_fingerprint="f" * 64,
        queue_session_id=s_fresh.id,
        response_snapshot={},
        created_at=now - timedelta(days=2),
    )
    db_session.add_all([ev, k_old_done, k_old_wait, k_fresh_done])
    await db_session.commit()

    # Rejects <1 day retention
    with pytest.raises(ValueError):
        await report_idempotency_retention(db_session, retention_days=0)

    # Destructive deletion is strictly disabled until durable replay tombstones exist
    with pytest.raises(RuntimeError, match="disabled"):
        await report_idempotency_retention(db_session, retention_days=30, execute=True, now=now)

    # Read-only report accurately counts aged keys without deleting any row or queue_event
    rep = await report_idempotency_retention(db_session, retention_days=30, execute=False, now=now)
    assert rep["destructive_cleanup_enabled"] is False
    assert rep["total_keys"] == 3
    assert rep["older_terminal_keys"] == 1
    assert rep["older_non_terminal_keys"] == 1
    assert rep["deleted_count"] == 0

    remaining_keys = {
        r
        for r in (await db_session.execute(select(QueueIdempotencyKey.idempotency_key)))
        .scalars()
        .all()
    }
    assert remaining_keys == {"k1", "k2", "k3"}
    assert (
        await db_session.execute(select(func.count(QueueEvent.id)).where(QueueEvent.id == ev.id))
    ).scalar_one() == 1

    # Verify call-next idempotency replay safety: retrying same key NEVER calls a second citizen
    c_a = await client.post(
        "/api/v1/queue/check-in",
        headers=cit_hdr,
        json={"service_id": str(svc.id), "idempotency_key": "idem-cn-a"},
    )
    c_b = await client.post(
        "/api/v1/queue/check-in",
        headers=actor_hdr,
        json={"service_id": str(svc.id), "user_id": "Walk-in B", "idempotency_key": "idem-cn-b"},
    )
    assert c_a.status_code == 201 and c_b.status_code == 201

    cn1 = await client.post(
        f"/api/v1/queue/services/{svc.id}/call-next",
        headers=actor_hdr,
        json={"counter_id": str(cnt.id), "idempotency_key": "idem-call-next-1"},
    )
    cn2 = await client.post(
        f"/api/v1/queue/services/{svc.id}/call-next",
        headers=actor_hdr,
        json={"counter_id": str(cnt.id), "idempotency_key": "idem-call-next-1"},
    )
    assert cn1.status_code == 200 and cn2.status_code == 200
    # s_wait (checked in 40 days ago) is earliest FIFO; retry returns s_wait, never c_a/c_b
    assert cn1.json()["id"] == str(s_wait.id)
    assert cn2.json()["id"] == str(s_wait.id)
    s_a_after = await client.get(f"/api/v1/queue/{c_a.json()['id']}", headers=cit_hdr)
    s_b_after = await client.get(f"/api/v1/queue/{c_b.json()['id']}", headers=actor_hdr)
    assert s_a_after.json()["status"] == "WAITING"
    assert s_b_after.json()["status"] == "WAITING"


@pytest.mark.asyncio
async def test_concurrency_suspension_race_handoff_complete_and_deadlock_safety(
    db_session: AsyncSession, make_user
) -> None:
    admin, _, _ = await make_user(f"conc-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=3
    )
    loc, svc = bundle["location"], bundle["service"]
    c1, c2, c3 = bundle["counters"]

    # 1. Concurrent suspension vs check-in (serialized via Location FOR UPDATE / FOR SHARE)
    async def do_suspend():
        async with async_session_factory() as s:
            await PartnershipService(s).transition_partnership(
                facility_id=loc.id,
                target_status=PartnershipStatus.SUSPENDED,
                reason="Concurrent suspend",
                actor=admin,
            )
            return "suspended"

    async def do_checkin():
        async with async_session_factory() as s:
            try:
                qs = await QueueService(s).check_in(
                    service_id=svc.id, user_id="Racer", actor_user_id=admin.id
                )
                return ("checked_in", qs.id)
            except Exception:
                return ("blocked", None)

    res_s, res_c = await asyncio.gather(do_suspend(), do_checkin())
    assert res_s == "suspended"
    if res_c[0] == "checked_in":
        async with async_session_factory() as s:
            qs = await s.get(QueueSession, res_c[1])
            assert qs is not None and qs.status == QueueSessionStatus.WAITING.value

    # Reactivate directly in DB (do_suspend ran on a separate session so identity map was stale)
    await db_session.execute(
        update(Location)
        .where(Location.id == loc.id)
        .values(partnership_status=PartnershipStatus.ACTIVE_PARTNER.value)
    )
    await db_session.commit()
    await db_session.refresh(loc)

    # 2. Concurrent handoff vs complete on the same IN_SERVICE session
    qs_a = await QueueService(db_session).check_in(
        service_id=svc.id, user_id="A", actor_user_id=admin.id
    )
    await QueueService(db_session).call_session(qs_a.id, counter_id=c1.id, actor_user_id=admin.id)
    await QueueService(db_session).start_service(qs_a.id, counter_id=c1.id, actor_user_id=admin.id)

    async def do_handoff_a():
        async with async_session_factory() as s:
            try:
                await QueueService(s).handoff_session(
                    qs_a.id, destination_counter_id=c2.id, actor_user_id=admin.id
                )
                return "handed_off"
            except ConflictError:
                return "conflict"

    async def do_complete_a():
        async with async_session_factory() as s:
            try:
                await QueueService(s).complete_service(qs_a.id, actor_user_id=admin.id)
                return "completed"
            except Exception:
                return "conflict"

    ho_res, comp_res = await asyncio.gather(do_handoff_a(), do_complete_a())
    assert "completed" in (ho_res, comp_res)
    async with async_session_factory() as s:
        final_a = await s.get(QueueSession, qs_a.id)
        assert final_a is not None and final_a.status == QueueSessionStatus.COMPLETED.value
        ss_cnt = (
            await s.execute(
                select(func.count(ServiceSession.id)).where(
                    ServiceSession.queue_session_id == qs_a.id
                )
            )
        ).scalar_one()
        assert ss_cnt == 1

    # 3. Shared-destination handoff race (one wins, one 409 Conflict, zero deadlocks)
    qs_x = await QueueService(db_session).check_in(
        service_id=svc.id, user_id="X", actor_user_id=admin.id
    )
    qs_y = await QueueService(db_session).check_in(
        service_id=svc.id, user_id="Y", actor_user_id=admin.id
    )
    await QueueService(db_session).call_session(qs_x.id, counter_id=c1.id, actor_user_id=admin.id)
    await QueueService(db_session).call_session(qs_y.id, counter_id=c2.id, actor_user_id=admin.id)

    async def race_c1_c3():
        async with async_session_factory() as s:
            try:
                await QueueService(s).handoff_session(
                    qs_x.id, destination_counter_id=c3.id, actor_user_id=admin.id
                )
                return "ok"
            except ConflictError:
                return "conflict"

    async def race_c2_c3():
        async with async_session_factory() as s:
            try:
                await QueueService(s).handoff_session(
                    qs_y.id, destination_counter_id=c3.id, actor_user_id=admin.id
                )
                return "ok"
            except ConflictError:
                return "conflict"

    r1, r2 = await asyncio.gather(race_c1_c3(), race_c2_c3())
    assert sorted([r1, r2]) == ["conflict", "ok"]

    # 4. Concurrent counter pause vs call-next on an empty waiting queue / active counter
    c4 = Counter(service_id=svc.id, name="Counter 4", status=CounterStatus.ACTIVE.value)
    db_session.add(c4)
    await db_session.commit()
    await db_session.refresh(c4)
    qs_p = await QueueService(db_session).check_in(
        service_id=svc.id, user_id="PauseRacer", actor_user_id=admin.id
    )

    async def do_pause():
        async with async_session_factory() as s:
            await OperationsService(s).update_counter_status(
                counter_id=c4.id,
                data=CounterStatusUpdateRequest(status=CounterStatus.PAUSED, reason="Break"),
                actor=admin,
            )
            return "paused"

    async def do_call_next():
        async with async_session_factory() as s:
            try:
                res = await QueueService(s).call_next(
                    svc.id, counter_id=c4.id, actor_user_id=admin.id
                )
                return ("called", res.id if res else None)
            except Exception:
                return ("blocked", None)

    p_res, cn_res = await asyncio.gather(do_pause(), do_call_next())
    assert p_res == "paused"
    async with async_session_factory() as s:
        c4_final = await s.get(Counter, c4.id)
        assert c4_final is not None and c4_final.status == CounterStatus.PAUSED.value
        qs_p_final = await s.get(QueueSession, qs_p.id)
        assert qs_p_final is not None
        if cn_res[0] == "called":
            assert qs_p_final.status == QueueSessionStatus.CALLED.value
            assert qs_p_final.active_counter_id == c4.id
        else:
            assert qs_p_final.status == QueueSessionStatus.WAITING.value


@pytest.mark.asyncio
async def test_called_and_in_service_handoff_operator_lifecycle_and_history(
    client: AsyncClient, db_session: AsyncSession, make_user
) -> None:
    _, _, admin_hdr = await make_user(f"hoadm-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    mgr, _, mgr_hdr = await make_user(
        f"homgr-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR
    )
    op1, _, op1_hdr = await make_user(
        f"hoop1-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR
    )
    op2, _, op2_hdr = await make_user(
        f"hoop2-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR
    )
    op3, _, op3_hdr = await make_user(
        f"hoop3-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR
    )
    _, _, cit_hdr = await make_user(f"hocit-{uuid.uuid4().hex[:6]}@example.org", UserRole.CITIZEN)

    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=4
    )
    loc, svc = bundle["location"], bundle["service"]
    c1, c2, c3, c4 = bundle["counters"]
    await _add_member(
        db_session, user=mgr, location=loc, facility_role=FacilityRole.FACILITY_MANAGER
    )
    await _add_member(
        db_session,
        user=op1,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=c1,
    )
    await _add_member(
        db_session,
        user=op2,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=c2,
    )
    fm3, ca3 = await _add_member(
        db_session,
        user=op3,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=c3,
    )

    # Check in two participants: s1 will traverse CALLED handoff C1->C2 then IN_SERVICE C2->C3
    chk1 = await client.post(
        "/api/v1/queue/check-in",
        headers=cit_hdr,
        json={"service_id": str(svc.id), "idempotency_key": "hl-c1"},
    )
    chk2 = await client.post(
        "/api/v1/queue/check-in",
        headers=op1_hdr,
        json={"service_id": str(svc.id), "user_id": "Walk-in H2", "idempotency_key": "hl-c2"},
    )
    assert chk1.status_code == 201 and chk2.status_code == 201
    s1_id, s2_id = chk1.json()["id"], chk2.json()["id"]

    # Call s1 to Counter 1
    assert (
        await client.post(
            f"/api/v1/queue/services/{svc.id}/call-next",
            headers=op1_hdr,
            json={"idempotency_key": "hl-call-1"},
        )
    ).status_code == 200

    # Paused & inactive destination counters rejected
    assert (
        await client.patch(
            f"/api/v1/counters/{c4.id}/status",
            headers=mgr_hdr,
            json={"status": "paused", "reason": "Test pause"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/queue/{s1_id}/handoff",
            headers=mgr_hdr,
            json={"destination_counter_id": str(c4.id)},
        )
    ).status_code == 409
    assert (
        await client.patch(
            f"/api/v1/counters/{c4.id}/status",
            headers=mgr_hdr,
            json={"status": "inactive", "reason": "Retired"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/queue/{s1_id}/handoff",
            headers=mgr_hdr,
            json={"destination_counter_id": str(c4.id)},
        )
    ).status_code == 409

    # CALLED handoff: C1 -> C2
    ho_called = await client.post(
        f"/api/v1/queue/{s1_id}/handoff",
        headers=mgr_hdr,
        json={
            "destination_counter_id": str(c2.id),
            "reason": "Counter 1 offline",
            "idempotency_key": "hl-ho-called",
        },
    )
    assert ho_called.status_code == 200
    assert ho_called.json()["status"] == "CALLED"
    assert ho_called.json()["active_counter_id"] == str(c2.id)

    # Previous operator op1 denied; destination operator op2 can START
    assert (await client.post(f"/api/v1/queue/{s1_id}/start", headers=op1_hdr)).status_code == 403
    started = await client.post(
        f"/api/v1/queue/{s1_id}/start",
        headers=op2_hdr,
        json={"idempotency_key": "hl-start-op2"},
    )
    assert started.status_code == 200 and started.json()["status"] == "IN_SERVICE"
    orig_started_at = started.json()["service_started_at"]

    # IN_SERVICE handoff: C2 -> C3 (historical ServiceSession.counter_id stays c2!)
    ho_in_svc = await client.post(
        f"/api/v1/queue/{s1_id}/handoff",
        headers=mgr_hdr,
        json={
            "destination_counter_id": str(c3.id),
            "reason": "Specialist transfer",
            "idempotency_key": "hl-ho-insvc",
        },
    )
    assert ho_in_svc.status_code == 200
    assert ho_in_svc.json()["active_counter_id"] == str(c3.id)
    assert ho_in_svc.json()["service_started_at"] == orig_started_at

    # Previous operator op2 denied
    assert (
        await client.post(f"/api/v1/queue/{s1_id}/complete", headers=op2_hdr)
    ).status_code == 403

    # Revoking destination assignment blocks op3 completion until restored
    ca3.released_at = datetime.now(UTC)  # type: ignore[union-attr]
    await db_session.commit()
    assert (
        await client.post(f"/api/v1/queue/{s1_id}/complete", headers=op3_hdr)
    ).status_code == 403

    # Restore op3 assignment & complete
    new_ca3 = CounterAssignment(
        counter_id=c3.id,
        facility_membership_id=fm3.id,
        user_id=op3.id,
    )
    db_session.add(new_ca3)
    await db_session.commit()
    comp = await client.post(
        f"/api/v1/queue/{s1_id}/complete",
        headers=op3_hdr,
        json={"idempotency_key": "hl-comp-op3"},
    )
    assert comp.status_code == 200 and comp.json()["status"] == "COMPLETED"

    # Historical ServiceSession keeps original counter_id=c2 and count == 1
    ss_rows = list(
        (
            await db_session.execute(
                select(ServiceSession).where(ServiceSession.queue_session_id == uuid.UUID(s1_id))
            )
        )
        .scalars()
        .all()
    )
    assert len(ss_rows) == 1
    assert ss_rows[0].counter_id == c2.id

    # Both SESSION_HANDED_OFF audit events recorded truthfully with exact counters/operators
    ho_events = list(
        (
            await db_session.execute(
                select(QueueEvent)
                .where(
                    QueueEvent.queue_session_id == uuid.UUID(s1_id),
                    QueueEvent.event_type == QueueEventType.SESSION_HANDED_OFF.value,
                )
                .order_by(QueueEvent.event_time.asc())
            )
        )
        .scalars()
        .all()
    )
    assert len(ho_events) == 2
    assert ho_events[0].event_metadata["source_counter_id"] == str(c1.id)
    assert ho_events[0].event_metadata["destination_counter_id"] == str(c2.id)
    assert ho_events[1].event_metadata["source_counter_id"] == str(c2.id)
    assert ho_events[1].event_metadata["destination_counter_id"] == str(c3.id)

    # Suspend facility and verify WAITING session CANNOT be handed off to bypass suspension
    sus = await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "suspended", "reason": "Compliance check"},
    )
    assert sus.status_code == 200
    assert (
        await client.post(
            f"/api/v1/queue/{s2_id}/handoff",
            headers=mgr_hdr,
            json={"destination_counter_id": str(c1.id)},
        )
    ).status_code == 409


@pytest.mark.asyncio
async def test_superseded_and_pre_termination_attestation_rejected(
    client: AsyncClient, db_session: AsyncSession, make_user
) -> None:
    _, _, admin_hdr = await make_user(f"attadm-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    op, _, _ = await make_user(f"attop-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)

    bundle = await _make_real_facility_bundle(db_session, counter_count=1)
    loc, svc, cnt = bundle["location"], bundle["service"], bundle["counters"][0]
    await _add_member(
        db_session,
        user=op,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=cnt,
    )

    # Cycle 1: onboard -> verify app1 -> activate -> suspend -> terminate (-> unpartnered)
    await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "partner_requested"},
    )
    await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "onboarding"},
    )
    app1 = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers=admin_hdr,
        json={
            "location_id": str(loc.id),
            "official_facility_name": loc.name,
            "representative_name": "Old Rep",
            "work_email": "old@example.org",
        },
    )
    await client.post(
        f"/api/v1/admin/partnerships/applications/{app1.json()['id']}/verify-representative",
        headers=admin_hdr,
        json={"note": "Old attestation"},
    )
    assert (
        await client.post(
            f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
            headers=admin_hdr,
            json={"target_status": "active_partner"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
            headers=admin_hdr,
            json={"target_status": "suspended", "reason": "Audit"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
            headers=admin_hdr,
            json={"target_status": "unpartnered", "reason": "Terminated"},
        )
    ).status_code == 200

    # Cycle 2: stale pre-termination app1 MUST NOT satisfy new onboarding readiness
    await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "partner_requested"},
    )
    await client.post(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/transition",
        headers=admin_hdr,
        json={"target_status": "onboarding"},
    )
    rd_stale = await client.get(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=admin_hdr
    )
    assert rd_stale.json()["ready_for_activation"] is False
    assert "verified_representative" in rd_stale.json()["failed_checks"]

    # New app2 verified -> passes; then unverified app3 supersedes app2 -> fails again!
    app2 = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers=admin_hdr,
        json={
            "location_id": str(loc.id),
            "official_facility_name": loc.name,
            "representative_name": "Rep Two",
            "work_email": "two@example.org",
        },
    )
    await client.post(
        f"/api/v1/admin/partnerships/applications/{app2.json()['id']}/verify-representative",
        headers=admin_hdr,
        json={"note": "Fresh attestation"},
    )
    rd_ok = await client.get(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=admin_hdr
    )
    assert rd_ok.json()["ready_for_activation"] is True

    app3 = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers=admin_hdr,
        json={
            "location_id": str(loc.id),
            "official_facility_name": loc.name,
            "representative_name": "Rep Three",
            "work_email": "three@example.org",
        },
    )
    rd_sup = await client.get(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=admin_hdr
    )
    assert rd_sup.json()["ready_for_activation"] is False
    assert "verified_representative" in rd_sup.json()["failed_checks"]

    # Rejecting app3 keeps readiness failed (does not fall back to superseded app2)
    await client.patch(
        f"/api/v1/admin/partnerships/applications/{app3.json()['id']}/status",
        headers=admin_hdr,
        json={"status": "rejected", "note": "Invalid authority"},
    )
    rd_rej = await client.get(
        f"/api/v1/admin/partnerships/facilities/{loc.id}/readiness", headers=admin_hdr
    )
    assert rd_rej.json()["ready_for_activation"] is False


@pytest.mark.asyncio
async def test_concurrency_activation_pause_prefix_and_repeated_deadlock_stress(
    db_session: AsyncSession, make_user
) -> None:
    admin, _, _ = await make_user(f"stradm-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    op, _, _ = await make_user(f"strop-{uuid.uuid4().hex[:6]}@example.org", UserRole.OPERATOR)

    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ONBOARDING, counter_count=3
    )
    loc, svc = bundle["location"], bundle["service"]
    c1, c2, c3 = bundle["counters"]
    fm, ca = await _add_member(
        db_session,
        user=op,
        location=loc,
        facility_role=FacilityRole.OPERATOR,
        service=svc,
        counter=c1,
    )

    from app.schemas.partnerships import PartnershipApplicationCreate, VerifyRepresentativeRequest

    app_row = await PartnershipService(db_session).create_application(
        data=PartnershipApplicationCreate(
            location_id=loc.id,
            official_facility_name=loc.name,
            representative_name="Stress Rep",
            work_email="stress@example.org",
        ),
        actor=admin,
    )
    await PartnershipService(db_session).verify_representative(
        app_id=app_row.id,
        data=VerifyRepresentativeRequest(note="Verified"),
        actor=admin,
    )

    # 1. Activation vs concurrent service pause (Location FOR UPDATE + Service FOR SHARE)
    async def do_activate():
        async with async_session_factory() as s:
            try:
                await PartnershipService(s).transition_partnership(
                    facility_id=loc.id,
                    target_status=PartnershipStatus.ACTIVE_PARTNER,
                    reason="Activate race",
                    actor=admin,
                )
                return "activated"
            except ConflictError:
                return "blocked"

    async def do_pause_svc():
        async with async_session_factory() as s:
            await OperationsService(s).update_service_availability(
                service_id=svc.id,
                data=ServiceAvailabilityUpdateRequest(
                    availability_status=ServiceAvailabilityStatus.PAUSED, reason="Pause race"
                ),
                actor=admin,
            )
            return "paused"

    act_res, pause_res = await asyncio.gather(do_activate(), do_pause_svc())
    assert pause_res == "paused"
    assert act_res in ("activated", "blocked")

    # Restore active partner + available service for pause-vs-checkin & prefix races
    await db_session.execute(
        update(Location)
        .where(Location.id == loc.id)
        .values(partnership_status=PartnershipStatus.ACTIVE_PARTNER.value)
    )
    await db_session.execute(
        update(Service)
        .where(Service.id == svc.id)
        .values(availability_status=ServiceAvailabilityStatus.AVAILABLE.value)
    )
    await db_session.commit()

    # 2. Service pause vs concurrent check-in
    async def do_ci():
        async with async_session_factory() as s:
            try:
                qs = await QueueService(s).check_in(
                    service_id=svc.id, user_id="PauseCI", actor_user_id=admin.id
                )
                return ("ok", qs.id)
            except Exception:
                return ("blocked", None)

    p_r, ci_r = await asyncio.gather(do_pause_svc(), do_ci())
    assert p_r == "paused"
    if ci_r[0] == "ok":
        async with async_session_factory() as s:
            qs = await s.get(QueueSession, ci_r[1])
            assert qs is not None and qs.status == QueueSessionStatus.WAITING.value

    await db_session.execute(
        update(Service)
        .where(Service.id == svc.id)
        .values(availability_status=ServiceAvailabilityStatus.AVAILABLE.value)
    )
    await db_session.commit()

    # 3. Token-prefix update vs concurrent token issuance
    async def update_prefix():
        async with async_session_factory() as s:
            await OperationsService(s).update_service_settings(
                service_id=svc.id,
                data=ServiceOperationalSettingsUpdate(token_prefix="GEN"),
                actor=admin,
            )

    async def issue_tok(idx: int):
        async with async_session_factory() as s:
            return await QueueService(s).check_in(
                service_id=svc.id, user_id=f"Tok{idx}", actor_user_id=admin.id
            )

    results = await asyncio.gather(update_prefix(), issue_tok(1), issue_tok(2), issue_tok(3))
    issued = results[1:]
    codes = {q.token_code for q in issued}
    assert len(codes) == 3
    for code in codes:
        assert code.startswith(("OPD-", "GEN-"))

    # 4. Repeated stress loop: handoff vs complete + revocation (3 iterations, 0 deadlocks)
    for idx in range(3):
        qs = await QueueService(db_session).check_in(
            service_id=svc.id, user_id=f"Loop{idx}", actor_user_id=admin.id
        )
        await QueueService(db_session).call_session(
            qs.id, counter_id=c1.id, actor_user_id=admin.id, allow_out_of_order=True
        )
        await QueueService(db_session).start_service(
            qs.id, counter_id=c1.id, actor_user_id=admin.id
        )

        async def _ho(sid: uuid.UUID = qs.id):
            async with async_session_factory() as s:
                try:
                    await QueueService(s).handoff_session(
                        sid, destination_counter_id=c2.id, actor_user_id=admin.id
                    )
                    return "ho"
                except ConflictError:
                    return "conflict"

        async def _comp(sid: uuid.UUID = qs.id):
            async with async_session_factory() as s:
                try:
                    await QueueService(s).complete_service(sid, actor_user_id=admin.id)
                    return "comp"
                except Exception:
                    return "conflict"

        async def _rel(i: int = idx):
            if i == 0 and ca is not None:
                async with async_session_factory() as s:
                    await TenancyService(s).release_counter_assignment(
                        facility_id=loc.id, assignment_id=ca.id, actor=admin
                    )

        outcomes = await asyncio.gather(_ho(), _comp(), _rel())
        assert "comp" in outcomes[:2]
        async with async_session_factory() as s:
            final_qs = await s.get(QueueSession, qs.id)
            assert final_qs is not None and final_qs.status == QueueSessionStatus.COMPLETED.value

    # Sanity check unused counter c3 stays active
    c3_ref = await db_session.get(Counter, c3.id)
    assert c3_ref is not None and c3_ref.status == CounterStatus.ACTIVE.value


@pytest.mark.asyncio
async def test_operations_rate_limiting_real_valkey_and_fail_closed(
    client: AsyncClient,
    db_session: AsyncSession,
    make_user,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import os

    valkey_url = os.environ.get("VALKEY_TEST_URL")
    if not valkey_url:
        pytest.fail("VALKEY_TEST_URL must be configured for Phase 2D real Valkey security test")

    _, _, admin_hdr = await make_user(f"rladm-{uuid.uuid4().hex[:6]}@example.org", UserRole.ADMIN)
    bundle = await _make_real_facility_bundle(
        db_session, partnership_status=PartnershipStatus.ACTIVE_PARTNER, counter_count=1
    )
    svc = bundle["service"]

    settings = get_settings()
    prev_store = get_rate_limit_store()
    prefix = f"qb:rl:test2d:{uuid.uuid4().hex[:8]}:"
    normalized_url = valkey_url.replace("valkey://", "redis://", 1).replace(
        "valkeys://", "rediss://", 1
    )
    valkey_store = ValkeyRateLimitStore(url=normalized_url, key_prefix=prefix)

    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    set_rate_limit_store(valkey_store)

    monkeypatch.setattr(settings, "RATE_LIMIT_OPERATIONS_MUTATION_MAX", 2)

    try:
        r1 = await client.patch(
            f"/api/v1/operations/services/{svc.id}/availability",
            headers=admin_hdr,
            json={"availability_status": "paused"},
        )
        r2 = await client.patch(
            f"/api/v1/operations/services/{svc.id}/availability",
            headers=admin_hdr,
            json={"availability_status": "available"},
        )
        r3 = await client.patch(
            f"/api/v1/operations/services/{svc.id}/availability",
            headers=admin_hdr,
            json={"availability_status": "paused"},
        )
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
        assert "Retry-After" in r3.headers

        # Verify fail-closed 503 when shared Valkey store is unreachable
        dead_store = ValkeyRateLimitStore(
            url="redis://127.0.0.1:1/0",
            key_prefix=prefix,
            socket_timeout=0.2,
            socket_connect_timeout=0.2,
        )
        set_rate_limit_store(dead_store)
        try:
            r_down = await client.patch(
                f"/api/v1/operations/services/{svc.id}/availability",
                headers=admin_hdr,
                json={"availability_status": "available"},
            )
            assert r_down.status_code == 503
            assert "Retry-After" in r_down.headers
        finally:
            await dead_store.close()
    finally:
        await valkey_store.close()
        set_rate_limit_store(prev_store)
