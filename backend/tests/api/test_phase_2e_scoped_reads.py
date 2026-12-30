"""Phase 2E authorization boundary & contract tests for scoped operational read APIs."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_password_hash
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    FacilityOwnership,
    FacilityRole,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.models import (
    Counter,
    CounterAssignment,
    FacilityMembership,
    Location,
    PartnershipApplication,
    Service,
    User,
)


async def _login(client: AsyncClient, email: str, password: str = "Pass@12345") -> str:
    client.cookies.clear()
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    client.cookies.clear()
    return token


async def _seed_two_facilities(db: AsyncSession) -> dict[str, object]:
    suffix = uuid.uuid4().hex[:8]
    pwd = get_password_hash("Pass@12345")

    admin = User(
        email=f"admin-2e-{suffix}@example.org",
        hashed_password=pwd,
        full_name="Platform Admin 2E",
        role=UserRole.ADMIN,
        is_active=True,
    )
    mgr_a = User(
        email=f"mgr-a-{suffix}@example.org",
        hashed_password=pwd,
        full_name="Manager A",
        role=UserRole.OPERATOR,
        is_active=True,
    )
    op_a1 = User(
        email=f"op-a1-{suffix}@example.org",
        hashed_password=pwd,
        full_name="Operator A1",
        role=UserRole.OPERATOR,
        is_active=True,
    )
    op_b = User(
        email=f"op-b-{suffix}@example.org",
        hashed_password=pwd,
        full_name="Operator B",
        role=UserRole.OPERATOR,
        is_active=True,
    )
    citizen = User(
        email=f"cit-2e-{suffix}@example.org",
        hashed_password=pwd,
        full_name="Citizen 2E",
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db.add_all([admin, mgr_a, op_a1, op_b, citizen])
    await db.flush()

    fac_a = Location(
        name=f"Fictional Clinic A {suffix}",
        slug=f"fictional-clinic-a-{suffix}",
        category=LocationCategory.HOSPITAL,
        address="10 Test Avenue",
        city="TestCity",
        city_code="TST",
        state="TestState",
        state_code="TS",
        timezone="Asia/Kolkata",
        ownership_type=FacilityOwnership.PRIVATE,
        verification_status=VerificationStatus.UNVERIFIED,
        partnership_status=PartnershipStatus.UNPARTNERED,
        publication_status=PublicationStatus.DRAFT,
        data_provenance=DataProvenance.UNVERIFIED,
        is_archived=False,
    )
    fac_b = Location(
        name=f"Fictional Office B {suffix}",
        slug=f"fictional-office-b-{suffix}",
        category=LocationCategory.GOVERNMENT_OFFICE,
        address="20 Other Road",
        city="TestCity",
        city_code="TST",
        state="TestState",
        state_code="TS",
        timezone="Asia/Kolkata",
        ownership_type=FacilityOwnership.GOVERNMENT,
        verification_status=VerificationStatus.UNVERIFIED,
        partnership_status=PartnershipStatus.UNPARTNERED,
        publication_status=PublicationStatus.DRAFT,
        data_provenance=DataProvenance.UNVERIFIED,
        is_archived=False,
    )
    sim_fac = Location(
        name=f"Simulated Lab {suffix}",
        slug=f"simulated-lab-{suffix}",
        category=LocationCategory.DIAGNOSTIC_CENTRE,
        address="99 Demo Lane",
        city="DemoCity",
        city_code="DMO",
        state="DemoState",
        state_code="DM",
        timezone="Asia/Kolkata",
        ownership_type=FacilityOwnership.PRIVATE,
        verification_status=VerificationStatus.UNVERIFIED,
        partnership_status=PartnershipStatus.UNPARTNERED,
        publication_status=PublicationStatus.DRAFT,
        data_provenance=DataProvenance.SIMULATED,
        is_archived=False,
    )
    db.add_all([fac_a, fac_b, sim_fac])
    await db.flush()

    svc_a1 = Service(
        location_id=fac_a.id,
        name="General Intake",
        status=ServiceStatus.ACTIVE,
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        token_prefix="GI",
        data_provenance=DataProvenance.UNVERIFIED,
    )
    svc_a2 = Service(
        location_id=fac_a.id,
        name="Records Desk",
        status=ServiceStatus.ACTIVE,
        availability_status=ServiceAvailabilityStatus.PAUSED,
        token_prefix="RD",
        data_provenance=DataProvenance.UNVERIFIED,
    )
    svc_b1 = Service(
        location_id=fac_b.id,
        name="Permits",
        status=ServiceStatus.ACTIVE,
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        token_prefix="PM",
        data_provenance=DataProvenance.UNVERIFIED,
    )
    svc_sim = Service(
        location_id=sim_fac.id,
        name="Simulated Checkup",
        status=ServiceStatus.ACTIVE,
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        token_prefix="SM",
        data_provenance=DataProvenance.SIMULATED,
    )
    db.add_all([svc_a1, svc_a2, svc_b1, svc_sim])
    await db.flush()

    ctr_a1 = Counter(service_id=svc_a1.id, name="Counter A1", status=CounterStatus.ACTIVE)
    ctr_a2 = Counter(service_id=svc_a2.id, name="Counter A2", status=CounterStatus.PAUSED)
    ctr_b1 = Counter(service_id=svc_b1.id, name="Counter B1", status=CounterStatus.ACTIVE)
    db.add_all([ctr_a1, ctr_a2, ctr_b1])
    await db.flush()

    fm_mgr_a = FacilityMembership(
        location_id=fac_a.id,
        user_id=mgr_a.id,
        facility_role=FacilityRole.FACILITY_MANAGER.value,
        is_active=True,
        granted_by_user_id=admin.id,
    )
    fm_op_a1 = FacilityMembership(
        location_id=fac_a.id,
        user_id=op_a1.id,
        facility_role=FacilityRole.OPERATOR.value,
        assigned_service_id=svc_a1.id,
        is_active=True,
        granted_by_user_id=admin.id,
    )
    fm_op_b = FacilityMembership(
        location_id=fac_b.id,
        user_id=op_b.id,
        facility_role=FacilityRole.OPERATOR.value,
        assigned_service_id=svc_b1.id,
        is_active=True,
        granted_by_user_id=admin.id,
    )
    db.add_all([fm_mgr_a, fm_op_a1, fm_op_b])
    await db.flush()

    ca_a1 = CounterAssignment(
        counter_id=ctr_a1.id,
        facility_membership_id=fm_op_a1.id,
        user_id=op_a1.id,
        assigned_by_user_id=admin.id,
    )
    app_a = PartnershipApplication(
        location_id=fac_a.id,
        official_facility_name=fac_a.name,
        representative_name="Test Rep",
        work_email=f"rep-{suffix}@example.org",
        status="submitted",
        created_by_user_id=admin.id,
    )
    db.add_all([ca_a1, app_a])
    await db.commit()

    return {
        "admin": admin,
        "mgr_a": mgr_a,
        "op_a1": op_a1,
        "op_b": op_b,
        "citizen": citizen,
        "fac_a": fac_a,
        "fac_b": fac_b,
        "sim_fac": sim_fac,
        "svc_a1": svc_a1,
        "svc_a2": svc_a2,
        "svc_b1": svc_b1,
        "svc_sim": svc_sim,
        "ctr_a1": ctr_a1,
        "ctr_a2": ctr_a2,
        "ctr_b1": ctr_b1,
        "app_a": app_a,
    }


@pytest.mark.asyncio
async def test_operator_scope_and_isolation(client: AsyncClient, db_session: AsyncSession) -> None:
    fx = await _seed_two_facilities(db_session)
    mgr_tok = await _login(client, fx["mgr_a"].email)  # type: ignore[attr-defined]
    op_tok = await _login(client, fx["op_a1"].email)  # type: ignore[attr-defined]
    adm_tok = await _login(client, fx["admin"].email)  # type: ignore[attr-defined]
    cit_tok = await _login(client, fx["citizen"].email)  # type: ignore[attr-defined]

    # Citizen rejected
    r_cit = await client.get(
        "/api/v1/operations/me/scope", headers={"Authorization": f"Bearer {cit_tok}"}
    )
    assert r_cit.status_code == 403

    # Manager scope contains only fac_a with FACILITY_MANAGER and no admin_facilities
    r_mgr = await client.get(
        "/api/v1/operations/me/scope", headers={"Authorization": f"Bearer {mgr_tok}"}
    )
    assert r_mgr.status_code == 200
    d_mgr = r_mgr.json()
    assert d_mgr["is_admin"] is False
    assert d_mgr["admin_facilities"] == []
    assert [m["facility_id"] for m in d_mgr["memberships"]] == [str(fx["fac_a"].id)]  # type: ignore[attr-defined]
    assert d_mgr["memberships"][0]["facility_role"] == "FACILITY_MANAGER"

    # Operator scope includes assigned service & counter assignment, never FACILITY_MANAGER
    r_op = await client.get(
        "/api/v1/operations/me/scope", headers={"Authorization": f"Bearer {op_tok}"}
    )
    assert r_op.status_code == 200
    d_op = r_op.json()
    assert d_op["memberships"][0]["facility_role"] == "OPERATOR"
    assert d_op["memberships"][0]["assigned_service_id"] == str(fx["svc_a1"].id)  # type: ignore[attr-defined]
    assert (
        d_op["memberships"][0]["active_counter_assignment"]["counter_id"] == str(fx["ctr_a1"].id)  # type: ignore[attr-defined]
    )

    # Admin scope exposes admin_facilities selector list
    r_adm = await client.get(
        "/api/v1/operations/me/scope", headers={"Authorization": f"Bearer {adm_tok}"}
    )
    assert r_adm.status_code == 200
    d_adm = r_adm.json()
    assert d_adm["is_admin"] is True
    adm_ids = {f["facility_id"] for f in d_adm["admin_facilities"]}
    assert str(fx["fac_a"].id) in adm_ids  # type: ignore[attr-defined]
    assert str(fx["fac_b"].id) in adm_ids  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_facility_summary_services_counters_scoping_and_idor(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    fx = await _seed_two_facilities(db_session)
    mgr_tok = await _login(client, fx["mgr_a"].email)  # type: ignore[attr-defined]
    op_tok = await _login(client, fx["op_a1"].email)  # type: ignore[attr-defined]
    op_b_tok = await _login(client, fx["op_b"].email)  # type: ignore[attr-defined]

    fac_a_id = str(fx["fac_a"].id)  # type: ignore[attr-defined]
    fac_b_id = str(fx["fac_b"].id)  # type: ignore[attr-defined]

    # Manager sees full Facility A (2 services, 2 counters, staff count, readiness summary)
    r_mgr_sum = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/summary",
        headers={"Authorization": f"Bearer {mgr_tok}"},
    )
    assert r_mgr_sum.status_code == 200
    ms = r_mgr_sum.json()
    assert ms["can_manage_facility"] is True
    assert ms["services_total"] == 2
    assert ms["services_available"] == 1
    assert ms["services_paused"] == 1
    assert ms["counters_total"] == 2
    assert ms["counters_active"] == 1
    assert ms["counters_staffed"] == 1
    assert ms["counters_paused"] == 1
    assert ms["active_staff_count"] == 2
    assert ms["readiness_summary"] is not None
    assert ms["readiness_summary"]["ready_for_activation"] is False

    # Operator A1 sees ONLY assigned service (1 service, 1 counter, no staff count / readiness)
    r_op_sum = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/summary",
        headers={"Authorization": f"Bearer {op_tok}"},
    )
    assert r_op_sum.status_code == 200
    os_ = r_op_sum.json()
    assert os_["can_manage_facility"] is False
    assert os_["services_total"] == 1
    assert os_["counters_total"] == 1
    assert os_["active_staff_count"] is None
    assert os_["readiness_summary"] is None

    # Services list scoping
    r_mgr_svcs = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/services",
        headers={"Authorization": f"Bearer {mgr_tok}"},
    )
    assert r_mgr_svcs.status_code == 200
    assert len(r_mgr_svcs.json()) == 2

    r_op_svcs = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/services",
        headers={"Authorization": f"Bearer {op_tok}"},
    )
    assert r_op_svcs.status_code == 200
    assert [s["id"] for s in r_op_svcs.json()] == [str(fx["svc_a1"].id)]  # type: ignore[attr-defined]

    # Counters list scoping includes assigned operator name
    r_op_ctrs = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/counters",
        headers={"Authorization": f"Bearer {op_tok}"},
    )
    assert r_op_ctrs.status_code == 200
    assert len(r_op_ctrs.json()) == 1
    assert r_op_ctrs.json()[0]["assigned_operator"]["user_full_name"] == "Operator A1"

    # Readiness restricted to manager/ADMIN (OPERATOR gets 403)
    r_op_ready = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/readiness",
        headers={"Authorization": f"Bearer {op_tok}"},
    )
    assert r_op_ready.status_code == 403

    r_mgr_ready = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/readiness",
        headers={"Authorization": f"Bearer {mgr_tok}"},
    )
    assert r_mgr_ready.status_code == 200
    assert r_mgr_ready.json()["ready_for_activation"] is False

    # Cross-facility IDOR blocked across every read endpoint
    for path in (
        f"/api/v1/operations/facilities/{fac_b_id}/summary",
        f"/api/v1/operations/facilities/{fac_b_id}/services",
        f"/api/v1/operations/facilities/{fac_b_id}/counters",
        f"/api/v1/operations/facilities/{fac_b_id}/readiness",
    ):
        r_cross = await client.get(path, headers={"Authorization": f"Bearer {mgr_tok}"})
        assert r_cross.status_code == 403, f"Expected 403 for {path}, got {r_cross.status_code}"

    # Operator B cannot read Facility A
    r_cross_op = await client.get(
        f"/api/v1/operations/facilities/{fac_a_id}/summary",
        headers={"Authorization": f"Bearer {op_b_tok}"},
    )
    assert r_cross_op.status_code == 403


@pytest.mark.asyncio
async def test_admin_list_partnership_applications_rbac(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    fx = await _seed_two_facilities(db_session)
    adm_tok = await _login(client, fx["admin"].email)  # type: ignore[attr-defined]
    mgr_tok = await _login(client, fx["mgr_a"].email)  # type: ignore[attr-defined]
    op_tok = await _login(client, fx["op_a1"].email)  # type: ignore[attr-defined]

    # Non-ADMIN rejected
    assert (
        await client.get(
            "/api/v1/admin/partnerships/applications",
            headers={"Authorization": f"Bearer {mgr_tok}"},
        )
    ).status_code == 403
    assert (
        await client.get(
            "/api/v1/admin/partnerships/applications",
            headers={"Authorization": f"Bearer {op_tok}"},
        )
    ).status_code == 403

    # Admin sees enriched list item with facility name & partnership status
    r_adm = await client.get(
        f"/api/v1/admin/partnerships/applications?location_id={fx['fac_a'].id}",  # type: ignore[attr-defined]
        headers={"Authorization": f"Bearer {adm_tok}"},
    )
    assert r_adm.status_code == 200
    body = r_adm.json()
    assert body["total"] == 1
    item = body["items"][0]
    assert item["id"] == str(fx["app_a"].id)  # type: ignore[attr-defined]
    assert item["facility_name"] == fx["fac_a"].name  # type: ignore[attr-defined]
    assert item["facility_partnership_status"] == "unpartnered"
    assert item["representative_verified"] is False


@pytest.mark.asyncio
async def test_partnership_activation_rejected_when_readiness_incomplete(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Incomplete readiness strictly blocks activation (409), keeps state & writes no audit."""
    from sqlalchemy import select

    from app.domain.models import DirectoryAuditLog, Location

    fx = await _seed_two_facilities(db_session)
    adm_tok = await _login(client, fx["admin"].email)  # type: ignore[attr-defined]
    mgr_tok = await _login(client, fx["mgr_a"].email)  # type: ignore[attr-defined]
    fac_b_id = str(fx["fac_b"].id)  # type: ignore[attr-defined]

    # Create application on fac_b (has 1 active counter b1, 1 operator membership b,
    # NO counter assignment -> active_assigned_counter check MUST FAIL!)
    r_app = await client.post(
        "/api/v1/admin/partnerships/applications",
        headers={"Authorization": f"Bearer {adm_tok}"},
        json={
            "location_id": fac_b_id,
            "official_facility_name": fx["fac_b"].name,  # type: ignore[attr-defined]
            "representative_name": "Test Rep B",
            "work_email": "rep.b@example.org",
        },
    )
    assert r_app.status_code == 201
    app_id = r_app.json()["id"]

    # Verify rep & approve application
    assert (
        await client.post(
            f"/api/v1/admin/partnerships/applications/{app_id}/verify-representative",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"note": "Attested for test"},
        )
    ).status_code == 200
    assert (
        await client.patch(
            f"/api/v1/admin/partnerships/applications/{app_id}/status",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"status": "approved"},
        )
    ).status_code == 200

    # Directory verification never activates partnership
    fac_b_current = (
        await client.get(
            f"/api/v1/admin/directory/facilities/{fac_b_id}",
            headers={"Authorization": f"Bearer {adm_tok}"},
        )
    ).json()
    assert (
        await client.post(
            f"/api/v1/admin/directory/facilities/{fac_b_id}/review",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={
                "verification_status": "verified",
                "source_title": "Test Directory Source",
                "source_url": "https://example.org/test-source",
                "expected_updated_at": fac_b_current["updated_at"],
            },
        )
    ).status_code == 200
    loc_after_dir = (
        await db_session.execute(select(Location).where(Location.id == fx["fac_b"].id))  # type: ignore[attr-defined]
    ).scalar_one()
    assert loc_after_dir.partnership_status == PartnershipStatus.UNPARTNERED

    # Transition unpartnered -> partner_requested -> onboarding
    assert (
        await client.post(
            f"/api/v1/admin/partnerships/facilities/{fac_b_id}/transition",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"target_status": "partner_requested"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/admin/partnerships/facilities/{fac_b_id}/transition",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"target_status": "onboarding"},
        )
    ).status_code == 200

    # Facility manager cannot activate partnership (403)
    r_mgr_act = await client.post(
        f"/api/v1/admin/partnerships/facilities/{fac_b_id}/transition",
        headers={"Authorization": f"Bearer {mgr_tok}"},
        json={"target_status": "active_partner"},
    )
    assert r_mgr_act.status_code == 403

    # Direct API activation by Admin fails with 409 due to failing readiness checks
    r_ready = await client.get(
        f"/api/v1/admin/partnerships/facilities/{fac_b_id}/readiness",
        headers={"Authorization": f"Bearer {adm_tok}"},
    )
    assert r_ready.status_code == 200
    assert r_ready.json()["ready_for_activation"] is False
    assert "active_counter_and_assignment" in r_ready.json()["failed_checks"]

    r_act = await client.post(
        f"/api/v1/admin/partnerships/facilities/{fac_b_id}/transition",
        headers={"Authorization": f"Bearer {adm_tok}"},
        json={"target_status": "active_partner"},
    )
    assert r_act.status_code == 409, f"Expected 409, got {r_act.status_code}: {r_act.text}"
    assert "not ready" in r_act.json()["detail"].lower()
    assert "active_counter_and_assignment" in r_act.json()["detail"]

    # Verify DB state unchanged (`onboarding`) and ZERO activation audit rows written
    fac_b_uuid = uuid.UUID(fac_b_id)
    await db_session.rollback()
    loc_after = (
        await db_session.execute(select(Location).where(Location.id == fac_b_uuid))
    ).scalar_one()
    assert loc_after.partnership_status == PartnershipStatus.ONBOARDING

    act_audits = (
        (
            await db_session.execute(
                select(DirectoryAuditLog).where(
                    DirectoryAuditLog.entity_type == "partnership_status",
                    DirectoryAuditLog.entity_id == fac_b_uuid,
                    DirectoryAuditLog.action.like("%->active_partner"),
                )
            )
        )
        .scalars()
        .all()
    )
    assert act_audits == []


@pytest.mark.asyncio
async def test_handoff_transfers_operator_control(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """After handoff Ctr1->Ctr2, Op2 controls session and Op1 is rejected (403)."""
    from app.domain.models import Counter, CounterAssignment, FacilityMembership

    fx = await _seed_two_facilities(db_session)
    adm_tok = await _login(client, fx["admin"].email)  # type: ignore[attr-defined]
    mgr_tok = await _login(client, fx["mgr_a"].email)  # type: ignore[attr-defined]
    op1_tok = await _login(client, fx["op_a1"].email)  # type: ignore[attr-defined]

    # Add second active counter on svc_a1 + second operator assigned to it
    ctr2 = Counter(
        service_id=fx["svc_a1"].id,  # type: ignore[attr-defined]
        name="Counter A1-B",
        status=CounterStatus.ACTIVE,
    )
    op2 = User(
        email=f"op-a2-{uuid.uuid4().hex[:8]}@example.org",
        full_name="Operator A2",
        hashed_password=get_password_hash("Pass@12345"),
        role=UserRole.OPERATOR,
        is_active=True,
    )
    db_session.add_all([ctr2, op2])
    await db_session.flush()
    fm2 = FacilityMembership(
        location_id=fx["fac_a"].id,  # type: ignore[attr-defined]
        user_id=op2.id,
        facility_role=FacilityRole.OPERATOR.value,
        assigned_service_id=fx["svc_a1"].id,  # type: ignore[attr-defined]
        is_active=True,
        granted_by_user_id=fx["admin"].id,  # type: ignore[attr-defined]
    )
    db_session.add(fm2)
    await db_session.flush()
    ca2 = CounterAssignment(
        counter_id=ctr2.id,
        facility_membership_id=fm2.id,
        user_id=op2.id,
        assigned_by_user_id=fx["admin"].id,  # type: ignore[attr-defined]
    )
    db_session.add(ca2)
    await db_session.commit()

    # Complete onboarding on fac_a legitimately so real queue check-in/call/handoff apply
    app_a_id = str(fx["app_a"].id)  # type: ignore[attr-defined]
    fac_a_id = str(fx["fac_a"].id)  # type: ignore[attr-defined]
    await client.post(
        f"/api/v1/admin/partnerships/applications/{app_a_id}/verify-representative",
        headers={"Authorization": f"Bearer {adm_tok}"},
        json={},
    )
    await client.patch(
        f"/api/v1/admin/partnerships/applications/{app_a_id}/status",
        headers={"Authorization": f"Bearer {adm_tok}"},
        json={"status": "approved"},
    )
    for st in ("partner_requested", "onboarding", "active_partner"):
        r_tr = await client.post(
            f"/api/v1/admin/partnerships/facilities/{fac_a_id}/transition",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"target_status": st},
        )
        assert r_tr.status_code == 200, r_tr.text

    # Op1 checks in, calls, starts on Counter A1
    r_ci = await client.post(
        "/api/v1/queue/check-in",
        headers={"Authorization": f"Bearer {op1_tok}"},
        json={"service_id": str(fx["svc_a1"].id), "user_id": "Handoff Guest"},  # type: ignore[attr-defined]
    )
    assert r_ci.status_code == 201
    sid = r_ci.json()["id"]
    assert (
        await client.post(
            f"/api/v1/queue/services/{fx['svc_a1'].id}/call-next",  # type: ignore[attr-defined]
            headers={"Authorization": f"Bearer {op1_tok}"},
            json={},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/queue/{sid}/start",
            headers={"Authorization": f"Bearer {op1_tok}"},
            json={},
        )
    ).status_code == 200

    # Manager hands off session to Counter A1-B (Op2)
    r_ho = await client.post(
        f"/api/v1/queue/{sid}/handoff",
        headers={"Authorization": f"Bearer {mgr_tok}"},
        json={"destination_counter_id": str(ctr2.id), "reason": "Test handoff"},
    )
    assert r_ho.status_code == 200, r_ho.text

    # Op1 can NO LONGER complete the handed-off session (403)
    assert (
        await client.post(
            f"/api/v1/queue/{sid}/complete",
            headers={"Authorization": f"Bearer {op1_tok}"},
            json={},
        )
    ).status_code == 403

    # Op2 CAN complete the handed-off session (200)
    op2_tok = await _login(client, op2.email)
    assert (
        await client.post(
            f"/api/v1/queue/{sid}/complete",
            headers={"Authorization": f"Bearer {op2_tok}"},
            json={},
        )
    ).status_code == 200
