"""Comprehensive Phase 2B security, isolation, concurrency, and RBAC tests."""

import asyncio
import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    PartnershipStatus,
    PublicationStatus,
    UserRole,
)
from app.domain.exceptions import OperationNotPermittedError
from app.domain.models import (
    CounterAssignment,
    DirectoryAuditLog,
    FacilityMembership,
    Location,
    QueueSession,
    Service,
    ServiceSession,
)
from app.services.access_scope_service import AccessScopeService


async def _setup_two_real_facilities(
    unauth_client: httpx.AsyncClient,
    admin_headers: dict[str, str],
    db_session: AsyncSession,
    make_user,
):
    """Creates two isolated real active-partner facilities with services, counters, and staff."""
    created: dict[str, dict] = {}
    for key, city in (("A", "AlphaCity"), ("B", "BetaCity")):
        fac = (
            await unauth_client.post(
                "/api/v1/admin/directory/facilities",
                json={
                    "name": f"Facility {key}",
                    "category": LocationCategory.HOSPITAL.value,
                    "address": f"10 {key} Avenue",
                    "city": city,
                    "state": "TestState",
                    "data_provenance": DataProvenance.MANUALLY_MAINTAINED.value,
                },
                headers=admin_headers,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/admin/directory/facilities/{fac['id']}/publication",
            json={"publication_status": PublicationStatus.PUBLISHED.value},
            headers=admin_headers,
        )
        # Set active_partner in DB strictly for testing operational tenancy enforcement
        loc = (
            await db_session.execute(select(Location).where(Location.id == uuid.UUID(fac["id"])))
        ).scalar_one()
        loc.partnership_status = PartnershipStatus.ACTIVE_PARTNER
        await db_session.commit()

        svc1 = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac['id']}/services",
                json={
                    "name": f"{key} Service 1",
                    "data_provenance": DataProvenance.MANUALLY_MAINTAINED.value,
                    "availability_status": "available",
                },
                headers=admin_headers,
            )
        ).json()
        svc2 = (
            await unauth_client.post(
                f"/api/v1/admin/directory/facilities/{fac['id']}/services",
                json={
                    "name": f"{key} Service 2",
                    "data_provenance": DataProvenance.MANUALLY_MAINTAINED.value,
                    "availability_status": "available",
                },
                headers=admin_headers,
            )
        ).json()
        for svc in (svc1, svc2):
            await unauth_client.post(
                f"/api/v1/admin/directory/services/{svc['id']}/publication",
                json={"publication_status": PublicationStatus.PUBLISHED.value},
                headers=admin_headers,
            )

        cnt1 = (
            await unauth_client.post(
                "/api/v1/counters",
                json={"service_id": svc1["id"], "name": f"{key}-C1"},
                headers=admin_headers,
            )
        ).json()
        cnt2 = (
            await unauth_client.post(
                "/api/v1/counters",
                json={"service_id": svc1["id"], "name": f"{key}-C2"},
                headers=admin_headers,
            )
        ).json()

        mgr_user, _, mgr_hdrs = await make_user(
            f"mgr.{key.lower()}@example.org",
            role=UserRole.OPERATOR,
            full_name=f"Manager {key}",
        )
        op_user, _, op_hdrs = await make_user(
            f"op.{key.lower()}@example.org",
            role=UserRole.OPERATOR,
            full_name=f"Operator {key}",
            assigned_service_id=uuid.UUID(svc1["id"]),
        )

        mgr_mem = (
            await unauth_client.post(
                f"/api/v1/facilities/{fac['id']}/memberships",
                json={"user_id": str(mgr_user.id), "facility_role": "FACILITY_MANAGER"},
                headers=admin_headers,
            )
        ).json()
        op_mem = (
            await unauth_client.post(
                f"/api/v1/facilities/{fac['id']}/memberships",
                json={
                    "user_id": str(op_user.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": svc1["id"],
                },
                headers=admin_headers,
            )
        ).json()
        ca = (
            await unauth_client.post(
                f"/api/v1/facilities/{fac['id']}/counter-assignments",
                json={"counter_id": cnt1["id"], "facility_membership_id": op_mem["id"]},
                headers=mgr_hdrs,
            )
        ).json()

        created[key] = {
            "fac": fac,
            "svc1": svc1,
            "svc2": svc2,
            "cnt1": cnt1,
            "cnt2": cnt2,
            "mgr_user": mgr_user,
            "mgr_hdrs": mgr_hdrs,
            "mgr_mem": mgr_mem,
            "op_user": op_user,
            "op_hdrs": op_hdrs,
            "op_mem": op_mem,
            "ca": ca,
        }
    return created["A"], created["B"]


class TestFacilityTenancyIsolation:
    """Validates cross-tenant isolation, least-privilege RBAC, and auditability."""

    async def test_cross_tenant_queues_staff_counters_and_scoped_lists(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
    ):
        _, _, adm_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        A, B = await _setup_two_real_facilities(unauth_client, adm_hdrs, db_session, make_user)

        # Citizen checks into Facility B Service 1
        sess_b = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": B["svc1"]["id"], "idempotency_key": f"b-{uuid.uuid4()}"},
                headers=cit_hdrs,
            )
        ).json()
        sess_a = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": A["svc1"]["id"], "idempotency_key": f"a-{uuid.uuid4()}"},
                headers=cit_hdrs,
            )
        ).json()

        # 1. Facility A operator CANNOT read or mutate Facility B queues
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{B['svc1']['id']}/waiting", headers=A["op_hdrs"]
            )
        ).status_code == 403
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{B['svc1']['id']}/desk", headers=A["op_hdrs"]
            )
        ).status_code == 403
        assert (
            await unauth_client.get(
                f"/api/v1/queue/operator/desk?service_id={B['svc1']['id']}",
                headers=A["op_hdrs"],
            )
        ).status_code == 403
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_b['id']}/start",
                json={"counter_id": B["cnt1"]["id"]},
                headers=A["op_hdrs"],
            )
        ).status_code == 403
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess_b['id']}/cancel", headers=A["op_hdrs"])
        ).status_code == 403
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": B["svc1"]["id"]},
                headers=A["op_hdrs"],
            )
        ).status_code == 403

        # 2. Facility A operator CANNOT use Facility B counter ID on Facility A session
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_a['id']}/start",
                json={"counter_id": B["cnt1"]["id"]},
                headers=A["op_hdrs"],
            )
        ).status_code == 403

        # 3. Same-facility WRONG service and WRONG counter rejected for Operator A
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{A['svc2']['id']}/waiting", headers=A["op_hdrs"]
            )
        ).status_code == 403
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_a['id']}/start",
                json={"counter_id": A["cnt2"]["id"]},  # Assigned to C1, not C2!
                headers=A["op_hdrs"],
            )
        ).status_code == 403

        # 4. Valid assigned counter C1 succeeds (real lifecycle: CALL -> START)
        ok_call = await unauth_client.post(
            f"/api/v1/queue/{sess_a['id']}/call",
            json={"counter_id": A["cnt1"]["id"]},
            headers=A["op_hdrs"],
        )
        assert ok_call.status_code == 200
        assert ok_call.json()["status"] == "CALLED"
        ok_start = await unauth_client.post(
            f"/api/v1/queue/{sess_a['id']}/start",
            json={"counter_id": A["cnt1"]["id"]},
            headers=A["op_hdrs"],
        )
        assert ok_start.status_code == 200
        assert ok_start.json()["status"] == "IN_SERVICE"

        # 5. Facility A manager CANNOT view or manage Facility B staff or counters
        assert (
            await unauth_client.get(
                f"/api/v1/facilities/{B['fac']['id']}/memberships", headers=A["mgr_hdrs"]
            )
        ).status_code == 403
        assert (
            await unauth_client.get(
                f"/api/v1/facilities/{B['fac']['id']}/counter-assignments", headers=A["mgr_hdrs"]
            )
        ).status_code == 403
        assert (
            await unauth_client.post(
                "/api/v1/counters",
                json={"service_id": B["svc1"]["id"], "name": "Rogue Counter"},
                headers=A["mgr_hdrs"],
            )
        ).status_code == 403
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships/{B['op_mem']['id']}/revoke",
                headers=A["mgr_hdrs"],
            )
        ).status_code == 404

        # 6. Plain operator CANNOT create counters even for own assigned service
        assert (
            await unauth_client.post(
                "/api/v1/counters",
                json={"service_id": A["svc1"]["id"], "name": "Unauthorized Counter"},
                headers=A["op_hdrs"],
            )
        ).status_code == 403

        # 7. Facility A manager CAN create counter for Facility A service & scoped lists exclude B
        cnt_a3 = await unauth_client.post(
            "/api/v1/counters",
            json={"service_id": A["svc1"]["id"], "name": "A-C3"},
            headers=A["mgr_hdrs"],
        )
        assert cnt_a3.status_code == 201

        list_a = (
            await unauth_client.get(
                f"/api/v1/facilities/{A['fac']['id']}/memberships", headers=A["mgr_hdrs"]
            )
        ).json()
        assert list_a["total"] == 2
        assert {m["user_id"] for m in list_a["items"]} == {
            str(A["mgr_user"].id),
            str(A["op_user"].id),
        }

        ca_list_a = (
            await unauth_client.get(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments", headers=A["mgr_hdrs"]
            )
        ).json()
        assert ca_list_a["total"] == 1
        assert ca_list_a["items"][0]["counter_id"] == A["cnt1"]["id"]

    async def test_membership_rbac_escalation_revocation_and_legacy_isolation(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        admin_user, _, adm_hdrs = admin_auth
        cit_user, _, cit_hdrs = citizen_auth
        A, B = await _setup_two_real_facilities(unauth_client, adm_hdrs, db_session, make_user)

        # 1. Anonymous & Citizen rejected
        assert (
            await unauth_client.get(f"/api/v1/facilities/{A['fac']['id']}/memberships")
        ).status_code == 401
        assert (
            await unauth_client.get(
                f"/api/v1/facilities/{A['fac']['id']}/memberships", headers=cit_hdrs
            )
        ).status_code == 403

        # 2. Cannot attach ADMIN or CITIZEN to facility membership
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={"user_id": str(admin_user.id), "facility_role": "FACILITY_MANAGER"},
                headers=adm_hdrs,
            )
        ).status_code == 403
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={
                    "user_id": str(cit_user.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": A["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).status_code == 403

        # 3. Facility manager CANNOT grant ADMIN governance, promote self, or create managers
        assert (
            await unauth_client.get("/api/v1/admin/directory/facilities", headers=A["mgr_hdrs"])
        ).status_code == 403
        assert (
            await unauth_client.patch(
                f"/api/v1/facilities/{A['fac']['id']}/memberships/{A['mgr_mem']['id']}",
                json={"note": "self edit"},
                headers=A["mgr_hdrs"],
            )
        ).status_code == 403
        extra_op, _, extra_op_hdrs = await make_user(
            "extra.op@example.org",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(A["svc1"]["id"]),
        )
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={"user_id": str(extra_op.id), "facility_role": "FACILITY_MANAGER"},
                headers=A["mgr_hdrs"],
            )
        ).status_code == 403

        # 4. Legacy assigned_service_id on REAL resource MUST FAIL CLOSED without membership
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{A['svc1']['id']}/waiting", headers=extra_op_hdrs
            )
        ).status_code == 403
        assert (
            await unauth_client.get("/api/v1/queue/operator/desk", headers=extra_op_hdrs)
        ).status_code == 403

        # 5. Revoking Operator A's membership IMMEDIATELY blocks access (even with valid JWT
        #    and legacy assigned_service_id!) AND releases active counter assignment
        rev = await unauth_client.post(
            f"/api/v1/facilities/{A['fac']['id']}/memberships/{A['op_mem']['id']}/revoke",
            json={"note": "Shift ended permanently"},
            headers=A["mgr_hdrs"],
        )
        assert rev.status_code == 200
        assert rev.json()["is_active"] is False
        assert rev.json()["revoked_at"] is not None

        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{A['svc1']['id']}/waiting", headers=A["op_hdrs"]
            )
        ).status_code == 403
        assert (
            await unauth_client.get("/api/v1/queue/operator/desk", headers=A["op_hdrs"])
        ).status_code == 403

        ca_db = (
            await db_session.execute(
                select(CounterAssignment).where(CounterAssignment.id == uuid.UUID(A["ca"]["id"]))
            )
        ).scalar_one()
        assert ca_db.released_at is not None

        # Historical released assignment remains traceable via include_released=true
        ca_hist = (
            await unauth_client.get(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments?include_released=true",
                headers=A["mgr_hdrs"],
            )
        ).json()
        assert ca_hist["total"] == 1
        assert ca_hist["items"][0]["released_at"] is not None

        # 6. Simulated legacy fallback works ONLY in dev/test when NO membership row exists
        sim_fac = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Sim Legacy Facility",
                    "category": "hospital",
                    "address": "1 Sim St",
                    "city": "SimCity",
                    "state": "SimState",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()
        sim_svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={
                    "location_id": sim_fac["id"],
                    "name": "Sim OPD",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()
        sim_op, _, sim_op_hdrs = await make_user(
            "sim.legacy@example.org",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(sim_svc["id"]),
        )
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/waiting", headers=sim_op_hdrs
            )
        ).status_code == 200

        # Once a membership row exists and is revoked, simulated fallback MUST NOT apply!
        sim_mem = (
            await unauth_client.post(
                f"/api/v1/facilities/{sim_fac['id']}/memberships",
                json={
                    "user_id": str(sim_op.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": sim_svc["id"],
                },
                headers=adm_hdrs,
            )
        ).json()
        await unauth_client.post(
            f"/api/v1/facilities/{sim_fac['id']}/memberships/{sim_mem['id']}/revoke",
            headers=adm_hdrs,
        )
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/waiting", headers=sim_op_hdrs
            )
        ).status_code == 403

        # And in staging/production, fallback is disabled unconditionally
        no_mem_op, _, no_mem_hdrs = await make_user(
            "sim.staging@example.org",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(sim_svc["id"]),
        )
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/waiting", headers=no_mem_hdrs
            )
        ).status_code == 200
        monkeypatch.setattr(get_settings(), "ENVIRONMENT", "staging")
        # Both simulation isolation (404 at HTTP layer) AND policy fallback denial apply:
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/waiting", headers=no_mem_hdrs
            )
        ).status_code == 404
        with pytest.raises(OperationNotPermittedError):
            await AccessScopeService(db_session).require_service_access(
                no_mem_op, uuid.UUID(sim_svc["id"])
            )

    async def test_data_integrity_concurrent_assignments_and_audit_history(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        db_session: AsyncSession,
        make_user,
    ):
        _, _, adm_hdrs = admin_auth
        A, B = await _setup_two_real_facilities(unauth_client, adm_hdrs, db_session, make_user)

        # Duplicate membership -> 409
        dup = await unauth_client.post(
            f"/api/v1/facilities/{A['fac']['id']}/memberships",
            json={
                "user_id": str(A["op_user"].id),
                "facility_role": "OPERATOR",
                "assigned_service_id": A["svc1"]["id"],
            },
            headers=adm_hdrs,
        )
        assert dup.status_code == 409

        # Cross-facility service assignment -> 403
        op2, _, _ = await make_user("op2.a@example.org", role=UserRole.OPERATOR)
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={
                    "user_id": str(op2.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": B["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).status_code == 403

        # Cross-facility counter assignment -> 403
        op2_mem = (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={
                    "user_id": str(op2.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": A["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).json()
        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments",
                json={"counter_id": B["cnt1"]["id"], "facility_membership_id": op2_mem["id"]},
                headers=adm_hdrs,
            )
        ).status_code == 403

        # Concurrent double assignment to the SAME counter A-C2 -> exactly one 201 and one 409!
        op3, _, _ = await make_user("op3.a@example.org", role=UserRole.OPERATOR)
        op3_mem = (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={
                    "user_id": str(op3.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": A["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).json()

        r1, r2 = await asyncio.gather(
            unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments",
                json={"counter_id": A["cnt2"]["id"], "facility_membership_id": op2_mem["id"]},
                headers=adm_hdrs,
            ),
            unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments",
                json={"counter_id": A["cnt2"]["id"], "facility_membership_id": op3_mem["id"]},
                headers=adm_hdrs,
            ),
        )
        assert sorted([r1.status_code, r2.status_code]) == [201, 409]

        # Immutable audit trail records membership and counter assignment events without secrets
        logs = (
            (
                await db_session.execute(
                    select(DirectoryAuditLog).where(
                        DirectoryAuditLog.entity_type.in_(
                            ("facility_membership", "counter_assignment", "counter")
                        )
                    )
                )
            )
            .scalars()
            .all()
        )
        actions = {log.action for log in logs}
        assert {
            "facility_membership.created",
            "counter_assignment.created",
            "counter.created",
        }.issubset(actions)
        for log in logs:
            payload = str(log.changes)
            assert "password" not in payload.lower()
            assert "token" not in payload.lower()

        # Verify FacilityMembership record still exists (non-destructive)
        mem_count = len((await db_session.execute(select(FacilityMembership))).scalars().all())
        assert mem_count >= 5

    async def test_counter_bound_auth_omitted_wrong_and_released_counter(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
        make_user,
    ):
        """Enforces counter-level authorization on start/complete for real facilities."""
        _, _, adm_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        A, _ = await _setup_two_real_facilities(unauth_client, adm_hdrs, db_session, make_user)

        # Second operator in SAME service assigned to Counter 2
        op2, _, op2_hdrs = await make_user(
            "op2.counter@example.org",
            role=UserRole.OPERATOR,
            full_name="Operator A2",
        )
        op2_mem = (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={
                    "user_id": str(op2.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": A["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).json()
        ca2 = (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments",
                json={"counter_id": A["cnt2"]["id"], "facility_membership_id": op2_mem["id"]},
                headers=A["mgr_hdrs"],
            )
        ).json()
        assert ca2["counter_id"] == A["cnt2"]["id"]

        # Unassigned same-service operator (active membership, NO active counter assignment)
        unassigned_op, _, unassigned_hdrs = await make_user(
            "op.nocounter@example.org",
            role=UserRole.OPERATOR,
            full_name="Unassigned Counter Op",
        )
        await unauth_client.post(
            f"/api/v1/facilities/{A['fac']['id']}/memberships",
            json={
                "user_id": str(unassigned_op.id),
                "facility_role": "OPERATOR",
                "assigned_service_id": A["svc1"]["id"],
            },
            headers=adm_hdrs,
        )

        # Ordinary facility-scoped read & walk-in check-in remain allowed without counter assignment
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{A['svc1']['id']}/waiting", headers=unassigned_hdrs
            )
        ).status_code == 200
        walkin = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": A["svc1"]["id"], "user_id": "Walk-in Counter Check"},
            headers=unassigned_hdrs,
        )
        assert walkin.status_code == 201
        sess1_id = walkin.json()["id"]

        # 1. Operator WITHOUT active counter CANNOT start (omitted OR supplied counter_id)
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess1_id}/start", headers=unassigned_hdrs)
        ).status_code == 403
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess1_id}/start",
                json={"counter_id": A["cnt1"]["id"]},
                headers=unassigned_hdrs,
            )
        ).status_code == 403

        # 2. Assigned Operator A1 supplying WRONG counter (Counter 2) -> 403
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess1_id}/start",
                json={"counter_id": A["cnt2"]["id"]},
                headers=A["op_hdrs"],
            )
        ).status_code == 403

        # 3. Assigned Operator A1 OMITTING counter_id -> server resolves Counter 1 & persists it!
        call_resp = await unauth_client.post(f"/api/v1/queue/{sess1_id}/call", headers=A["op_hdrs"])
        assert call_resp.status_code == 200
        assert call_resp.json()["active_counter_id"] == A["cnt1"]["id"]
        start_resp = await unauth_client.post(
            f"/api/v1/queue/{sess1_id}/start", headers=A["op_hdrs"]
        )
        assert start_resp.status_code == 200
        assert start_resp.json()["status"] == "IN_SERVICE"
        ss_row = (
            await db_session.execute(
                select(ServiceSession).where(
                    ServiceSession.queue_session_id == uuid.UUID(sess1_id),
                    ServiceSession.completed_at.is_(None),
                )
            )
        ).scalar_one()
        assert str(ss_row.counter_id) == A["cnt1"]["id"]

        # 4. Same-service Operator A2 (Counter 2) & unassigned op CANNOT complete C1's session
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess1_id}/complete", headers=op2_hdrs)
        ).status_code == 403
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess1_id}/complete", headers=unassigned_hdrs)
        ).status_code == 403

        # 5. Releasing Operator A1's counter assignment blocks completion immediately;
        #    active citizen session is NOT cancelled/completed automatically!
        rel = await unauth_client.post(
            f"/api/v1/facilities/{A['fac']['id']}/counter-assignments/{A['ca']['id']}/release",
            headers=A["mgr_hdrs"],
        )
        assert rel.status_code == 200
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess1_id}/complete", headers=A["op_hdrs"])
        ).status_code == 403
        sess_still_active = await unauth_client.get(
            f"/api/v1/queue/{sess1_id}", headers=A["mgr_hdrs"]
        )
        assert sess_still_active.status_code == 200
        assert sess_still_active.json()["status"] == "IN_SERVICE"

        # 6. Released operator can still view waiting list (non-counter-bound read)
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{A['svc1']['id']}/waiting", headers=A["op_hdrs"]
            )
        ).status_code == 200

        # 7. Facility manager CAN recover & complete Counter 1's orphaned IN_SERVICE session
        mgr_comp = await unauth_client.post(
            f"/api/v1/queue/{sess1_id}/complete", headers=A["mgr_hdrs"]
        )
        assert mgr_comp.status_code == 200
        assert mgr_comp.json()["status"] == "COMPLETED"

        # 8. Real operational facility forbids ADMIN starting without a valid counter (403);
        #    and a legacy IN_SERVICE session with NULL counter CANNOT be completed by scoped
        #    OPERATOR, but CAN be recovered by FACILITY_MANAGER.
        sess2 = (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": A["svc1"]["id"], "idempotency_key": f"nullc-{uuid.uuid4()}"},
                headers=cit_hdrs,
            )
        ).json()
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess2['id']}/call", headers=adm_hdrs)
        ).status_code == 403
        qs2_db = (
            await db_session.execute(
                select(QueueSession).where(QueueSession.id == uuid.UUID(sess2["id"]))
            )
        ).scalar_one()
        qs2_db.status = "IN_SERVICE"
        qs2_db.active_counter_id = None
        db_session.add(
            ServiceSession(
                queue_session_id=qs2_db.id,
                service_id=qs2_db.service_id,
                counter_id=None,
                started_at=qs2_db.checked_in_at,
            )
        )
        await db_session.commit()
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess2['id']}/complete", headers=op2_hdrs)
        ).status_code == 403
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess2['id']}/complete", headers=A["mgr_hdrs"])
        ).status_code == 200

    async def test_multi_facility_memberships_user_level_active_counter_uniqueness(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        db_session: AsyncSession,
        make_user,
    ):
        """One operator with memberships in two facilities may hold only ONE active counter."""
        _, _, adm_hdrs = admin_auth
        A, B = await _setup_two_real_facilities(unauth_client, adm_hdrs, db_session, make_user)

        shared_op, _, _ = await make_user(
            "shared.multi@example.org",
            role=UserRole.OPERATOR,
            full_name="Shared Multi-Facility Op",
        )
        mem_a = (
            await unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/memberships",
                json={
                    "user_id": str(shared_op.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": A["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).json()
        mem_b = (
            await unauth_client.post(
                f"/api/v1/facilities/{B['fac']['id']}/memberships",
                json={
                    "user_id": str(shared_op.id),
                    "facility_role": "OPERATOR",
                    "assigned_service_id": B["svc1"]["id"],
                },
                headers=adm_hdrs,
            )
        ).json()
        assert mem_a["id"] != mem_b["id"]

        # Concurrent assignments across Facility A (Counter 2) and Facility B (Counter 2)
        # MUST yield exactly one 201 and one 409 (enforced by User lock + partial unique index).
        res_a, res_b = await asyncio.gather(
            unauth_client.post(
                f"/api/v1/facilities/{A['fac']['id']}/counter-assignments",
                json={"counter_id": A["cnt2"]["id"], "facility_membership_id": mem_a["id"]},
                headers=adm_hdrs,
            ),
            unauth_client.post(
                f"/api/v1/facilities/{B['fac']['id']}/counter-assignments",
                json={"counter_id": B["cnt2"]["id"], "facility_membership_id": mem_b["id"]},
                headers=adm_hdrs,
            ),
        )
        assert sorted([res_a.status_code, res_b.status_code]) == [201, 409]

        # Releasing the winning assignment allows assigning the operator to the other facility
        if res_a.status_code == 201:
            winner_fac, winner_id = A["fac"]["id"], res_a.json()["id"]
            loser_fac, loser_cnt, loser_mem = B["fac"]["id"], B["cnt2"]["id"], mem_b["id"]
        else:
            winner_fac, winner_id = B["fac"]["id"], res_b.json()["id"]
            loser_fac, loser_cnt, loser_mem = A["fac"]["id"], A["cnt2"]["id"], mem_a["id"]

        assert (
            await unauth_client.post(
                f"/api/v1/facilities/{winner_fac}/counter-assignments/{winner_id}/release",
                headers=adm_hdrs,
            )
        ).status_code == 200
        reassigned = await unauth_client.post(
            f"/api/v1/facilities/{loser_fac}/counter-assignments",
            json={"counter_id": loser_cnt, "facility_membership_id": loser_mem},
            headers=adm_hdrs,
        )
        assert reassigned.status_code == 201

    async def test_legacy_fallback_allowlist_and_mixed_provenance_fail_closed(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        db_session: AsyncSession,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Legacy fallback requires explicit dev/test env AND both facility+service simulated."""
        _, _, adm_hdrs = admin_auth

        # Mixed provenance 1: SIMULATED facility + UNVERIFIED service -> MUST fail closed
        sim_loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Mixed Sim Loc",
                    "category": "hospital",
                    "address": "10 Mix St",
                    "city": "MixCity",
                    "state": "MixState",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()
        unv_svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={
                    "location_id": sim_loc["id"],
                    "name": "Unverified Under Sim",
                    "data_provenance": "unverified",
                },
                headers=adm_hdrs,
            )
        ).json()
        sim_svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={
                    "location_id": sim_loc["id"],
                    "name": "Simulated Under Sim",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()

        _, _, mixed_hdrs1 = await make_user(
            "mixed.op1@example.org",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(unv_svc["id"]),
        )
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{unv_svc['id']}/waiting", headers=mixed_hdrs1
            )
        ).status_code == 403

        # Mixed provenance 2: REAL (manually_maintained) facility + SIMULATED service -> 403
        real_loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Mixed Real Loc",
                    "category": "hospital",
                    "address": "11 Mix St",
                    "city": "MixCity",
                    "state": "MixState",
                    "data_provenance": "manually_maintained",
                },
                headers=adm_hdrs,
            )
        ).json()
        # API rejects attaching a simulated service to a real facility (403)
        api_mixed = await unauth_client.post(
            "/api/v1/services",
            json={
                "location_id": real_loc["id"],
                "name": "Sim Under Real",
                "data_provenance": "simulated",
            },
            headers=adm_hdrs,
        )
        assert api_mixed.status_code == 403
        # Even if a legacy mixed-provenance row exists directly in DB, access MUST fail closed:
        sim_under_real_obj = Service(
            location_id=uuid.UUID(real_loc["id"]),
            name="Sim Under Real Legacy",
            status="active",
            data_provenance=DataProvenance.SIMULATED.value,
        )
        db_session.add(sim_under_real_obj)
        await db_session.commit()
        await db_session.refresh(sim_under_real_obj)
        _, _, mixed_hdrs2 = await make_user(
            "mixed.op2@example.org",
            role=UserRole.OPERATOR,
            assigned_service_id=sim_under_real_obj.id,
        )
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_under_real_obj.id}/waiting", headers=mixed_hdrs2
            )
        ).status_code == 403

        # Fully simulated fixture works in allowlisted 'test' and 'development' envs...
        pure_sim_op, _, pure_sim_hdrs = await make_user(
            "pure.sim@example.org",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(sim_svc["id"]),
        )
        assert (
            await unauth_client.get(
                f"/api/v1/queue/services/{sim_svc['id']}/waiting", headers=pure_sim_hdrs
            )
        ).status_code == 200

        # ...but fails closed for 'staging', 'production', '', and unknown/invalid env strings!
        for env_val in ("staging", "production", "", "qa", "preprod", "invalid-env"):
            monkeypatch.setattr(get_settings(), "ENVIRONMENT", env_val)
            with pytest.raises(OperationNotPermittedError):
                await AccessScopeService(db_session).require_service_access(
                    pure_sim_op, uuid.UUID(sim_svc["id"])
                )
            with pytest.raises(OperationNotPermittedError):
                await AccessScopeService(db_session).resolve_operator_default_service_id(
                    pure_sim_op
                )
