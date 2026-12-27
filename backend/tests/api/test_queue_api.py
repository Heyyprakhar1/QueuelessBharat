import uuid
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import CounterStatus, QueueSessionStatus, UserRole
from app.domain.models import Counter, Estimate, QueueSession, ServiceSession


class TestQueueAPIIntegration:
    """Verifies complete HTTP endpoint behavior, validation, status codes, and error semantics."""

    async def test_complete_queue_lifecycle(self, client: httpx.AsyncClient):
        """Tests complete citizen journey: location -> service -> counter -> queue lifecycle."""
        # 1. Create Location
        loc_resp = await client.post(
            "/api/v1/locations",
            json={
                "name": "District Hospital Civil Lines",
                "category": "hospital",
                "address": "Civil Lines Ward 4",
                "city": "Bhopal",
                "state": "Madhya Pradesh",
                "data_provenance": "simulated",
                "timezone": "Asia/Kolkata",
                "latitude": 23.2599,
                "longitude": 77.4126,
            },
        )
        assert loc_resp.status_code == 201
        loc_data = loc_resp.json()
        loc_id = loc_data["id"]
        assert loc_data["name"] == "District Hospital Civil Lines"

        # 2. List Locations
        list_loc_resp = await client.get("/api/v1/locations")
        assert list_loc_resp.status_code == 200
        assert len(list_loc_resp.json()) == 1

        # 3. Get Location by ID
        get_loc_resp = await client.get(f"/api/v1/locations/{loc_id}")
        assert get_loc_resp.status_code == 200
        assert get_loc_resp.json()["id"] == loc_id

        # 4. Create Service under Location
        svc_resp = await client.post(
            "/api/v1/services",
            json={
                "location_id": loc_id,
                "name": "OPD Registration",
                "description": "General Patient Intake Counter",
            },
        )
        assert svc_resp.status_code == 201
        svc_data = svc_resp.json()
        svc_id = svc_data["id"]

        # 5. List Services
        list_svc_resp = await client.get(f"/api/v1/services?location_id={loc_id}")
        assert list_svc_resp.status_code == 200
        assert len(list_svc_resp.json()) == 1

        # 6. Create Counter
        counter_resp = await client.post(
            "/api/v1/counters",
            json={
                "service_id": svc_id,
                "name": "Counter 1 - General",
            },
        )
        assert counter_resp.status_code == 201
        counter_id = counter_resp.json()["id"]

        # 7. List Counters
        list_cnt_resp = await client.get(f"/api/v1/counters?service_id={svc_id}")
        assert list_cnt_resp.status_code == 200
        assert len(list_cnt_resp.json()) == 1

        # 8. Check In to Queue
        checkin_resp = await client.post(
            "/api/v1/queue/check-in",
            json={
                "service_id": svc_id,
                "user_id": "citizen_42",
                "idempotency_key": "idem_checkin_001",
            },
        )
        assert checkin_resp.status_code == 201
        session_data = checkin_resp.json()
        session_id = session_data["id"]
        assert session_data["status"] == "WAITING"
        assert session_data["user_id"] == "citizen_42"

        # 9. Get Queue Session
        get_sess_resp = await client.get(f"/api/v1/queue/{session_id}")
        assert get_sess_resp.status_code == 200
        assert get_sess_resp.json()["id"] == session_id

        # 10. Check Queue Status (Estimator Unavailable initially because no completed sessions)
        status_resp = await client.get(f"/api/v1/services/{svc_id}/queue-status")
        assert status_resp.status_code == 200
        status_data = status_resp.json()
        assert status_data["people_ahead"] == 1
        assert status_data["active_counters"] == 1
        # Explicitly unavailable, NOT fake 0 minutes!
        assert status_data["estimated_wait"]["is_available"] is False
        assert "Insufficient sample data" in status_data["estimated_wait"]["reason"]

        # 11. Start Service
        start_resp = await client.post(
            f"/api/v1/queue/{session_id}/start",
            json={
                "counter_id": counter_id,
                "idempotency_key": "idem_start_001",
            },
        )
        assert start_resp.status_code == 200
        assert start_resp.json()["status"] == "IN_SERVICE"
        assert start_resp.json()["service_started_at"] is not None

        # 12. Complete Service
        complete_resp = await client.post(
            f"/api/v1/queue/{session_id}/complete",
            json={
                "idempotency_key": "idem_comp_001",
            },
        )
        assert complete_resp.status_code == 200
        assert complete_resp.json()["status"] == "COMPLETED"
        assert complete_resp.json()["completed_at"] is not None

        # 13. Now check in citizen 2 and check queue status with now 1 completed sample!
        checkin_2_resp = await client.post(
            "/api/v1/queue/check-in",
            json={
                "service_id": svc_id,
                "user_id": "citizen_43",
            },
        )
        assert checkin_2_resp.status_code == 201

        status_2_resp = await client.get(f"/api/v1/services/{svc_id}/queue-status")
        assert status_2_resp.status_code == 200
        status_2_data = status_2_resp.json()
        assert status_2_data["people_ahead"] == 1
        assert status_2_data["active_counters"] == 1
        # Now estimate IS available because we have completed service session throughput!
        assert status_2_data["estimated_wait"]["is_available"] is True
        assert status_2_data["estimated_wait"]["sample_size"] == 1
        assert status_2_data["estimated_wait"]["lower_minutes"] is not None
        assert status_2_data["estimated_wait"]["upper_minutes"] is not None
        assert (
            status_2_data["estimated_wait"]["lower_minutes"]
            <= status_2_data["estimated_wait"]["upper_minutes"]
        )

    async def test_queue_cancellation_flow(self, client: httpx.AsyncClient):
        """Verifies cancellation of a waiting queue session."""
        # Create service
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "RTO West Zone",
                    "category": "rto",
                    "address": "Sector 5",
                    "city": "Mumbai",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Driving Licence"},
            )
        ).json()

        session = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"]},
            )
        ).json()

        cancel_resp = await client.post(
            f"/api/v1/queue/{session['id']}/cancel",
            json={"reason": "Emergency call", "idempotency_key": "cancel_key_1"},
        )
        assert cancel_resp.status_code == 200
        assert cancel_resp.json()["status"] == "CANCELLED"
        assert cancel_resp.json()["cancelled_at"] is not None

    async def test_invalid_state_transitions(self, client: httpx.AsyncClient):
        """Verifies 400 Bad Request on invalid queue transitions."""
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "SDM Office",
                    "category": "government_office",
                    "address": "Court Complex",
                    "city": "Jaipur",
                    "state": "Rajasthan",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Caste Certificate"},
            )
        ).json()

        session = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"]},
            )
        ).json()

        # Cannot complete directly from WAITING -> 400 Bad Request
        resp_bad_complete = await client.post(f"/api/v1/queue/{session['id']}/complete")
        assert resp_bad_complete.status_code == 400
        assert "Invalid queue session transition" in resp_bad_complete.json()["detail"]

        # Cancel session
        await client.post(f"/api/v1/queue/{session['id']}/cancel")

        # CANCELLED cannot start -> 400 Bad Request
        resp_cancelled_start = await client.post(f"/api/v1/queue/{session['id']}/start")
        assert resp_cancelled_start.status_code == 400

    async def test_duplicate_requests_idempotency(self, client: httpx.AsyncClient):
        """Verifies repeated check-in with same idempotency key returns same session."""
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "District Hospital",
                    "category": "hospital",
                    "address": "Ring Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Radiology"},
            )
        ).json()

        key = "unique-key-xyz-999"
        res1 = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "idempotency_key": key},
        )
        assert res1.status_code == 201

        res2 = await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "idempotency_key": key},
        )
        # Should return existing session
        assert res2.status_code == 201
        assert res1.json()["id"] == res2.json()["id"]

    async def test_wait_observation_submission_and_retrieval(self, client: httpx.AsyncClient):
        """Verifies submitting crowd observation reflects in queue status."""
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Civil Hospital",
                    "category": "hospital",
                    "address": "Station Road",
                    "city": "Surat",
                    "state": "Gujarat",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Laboratory"},
            )
        ).json()

        # Submit observation
        obs_resp = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={
                "people_ahead": 14,
                "reported_wait_minutes": 25.0,
                "active_counters": 3,
                "source": "USER_REPORTED",
            },
        )
        assert obs_resp.status_code == 201
        obs_data = obs_resp.json()
        assert obs_data["people_ahead"] == 14
        assert obs_data["active_counters"] == 3

        # Invalid observation with negative values -> 422
        bad_obs = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={
                "people_ahead": -1,
                "active_counters": 1,
            },
        )
        assert bad_obs.status_code == 422

        # Boundary violation: people_ahead exceeds 5000 -> 422
        bad_people = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 5001, "active_counters": 1},
        )
        assert bad_people.status_code == 422

        # Boundary violation: active_counters exceeds 100 -> 422
        bad_counters = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 10, "active_counters": 101},
        )
        assert bad_counters.status_code == 422

        # Boundary violation: reported_wait_minutes exceeds 1440.0 -> 422
        bad_wait = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 10, "active_counters": 2, "reported_wait_minutes": 1441.0},
        )
        assert bad_wait.status_code == 422

        # Valid observation at boundary values -> 201
        valid_boundary = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 5000, "active_counters": 100, "reported_wait_minutes": 1440.0},
        )
        assert valid_boundary.status_code == 201

    async def test_observation_submission_rate_limiting(
        self, client: httpx.AsyncClient, monkeypatch
    ):
        """Verifies observation submissions are subject to rate limiting (HTTP 429)."""
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_OBSERVATION_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_OBSERVATION_WINDOW", 60)

        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Rate Limit Observation Facility",
                    "category": "hospital",
                    "address": "123 Limit St",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Limit OPD"},
            )
        ).json()

        payload = {"people_ahead": 5, "active_counters": 2}
        r1 = await client.post(f"/api/v1/services/{svc['id']}/observations", json=payload)
        r2 = await client.post(f"/api/v1/services/{svc['id']}/observations", json=payload)
        assert r1.status_code == 201
        assert r2.status_code == 201

        r3 = await client.post(f"/api/v1/services/{svc['id']}/observations", json=payload)
        assert r3.status_code == 429
        assert "Retry-After" in r3.headers

    async def test_not_found_handling(self, client: httpx.AsyncClient):
        """Verifies 404 for non-existent entities."""
        random_id = uuid.uuid4()
        assert (await client.get(f"/api/v1/locations/{random_id}")).status_code == 404
        assert (await client.get(f"/api/v1/services/{random_id}")).status_code == 404
        assert (await client.get(f"/api/v1/queue/{random_id}")).status_code == 404
        assert (await client.get(f"/api/v1/services/{random_id}/queue-status")).status_code == 404

    async def test_operator_desk_waiting_tokens_and_visibility(
        self,
        client: httpx.AsyncClient,
        make_user,
        unauth_client: httpx.AsyncClient,
    ):
        """Verifies operator desk fetches waiting tokens and active seated participant
        for assigned service.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Fergusson College Campus Office",
                    "category": "college",
                    "address": "FC Road, Shivajinagar",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={
                    "location_id": loc["id"],
                    "name": "Admissions & Merit List Verification",
                    "data_provenance": "simulated",
                },
            )
        ).json()

        # Create operator assigned to this service
        _, _, op_headers = await make_user(
            "operator_pune@queless.gov.in",
            role=UserRole.OPERATOR,
            full_name="Pune Desk Operator",
            assigned_service_id=uuid.UUID(svc["id"]),
        )

        # Check-in 2 citizens
        cit1 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Citizen Alpha"},
            )
        ).json()
        cit2 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Citizen Beta"},
            )
        ).json()

        # Operator fetches waiting sessions
        wait_resp = await unauth_client.get(
            f"/api/v1/queue/services/{svc['id']}/waiting",
            headers=op_headers,
        )
        assert wait_resp.status_code == 200
        waiting_list = wait_resp.json()
        assert len(waiting_list) == 2
        assert waiting_list[0]["id"] == cit1["id"]
        assert waiting_list[0]["position"] == 1
        assert waiting_list[1]["id"] == cit2["id"]
        assert waiting_list[1]["position"] == 2

        # Operator fetches desk state
        desk_resp = await unauth_client.get(
            f"/api/v1/queue/services/{svc['id']}/desk",
            headers=op_headers,
        )
        assert desk_resp.status_code == 200
        desk_data = desk_resp.json()
        assert desk_data["service"]["id"] == svc["id"]
        assert desk_data["active_session"] is None
        assert desk_data["waiting_count"] == 2
        assert len(desk_data["waiting_sessions"]) == 2

        # Operator starts service on first citizen
        start_resp = await unauth_client.post(
            f"/api/v1/queue/{cit1['id']}/start",
            headers=op_headers,
        )
        assert start_resp.status_code == 200

        # Verify desk reflects active seated participant and remaining waiting
        desk_resp_2 = await unauth_client.get(
            "/api/v1/queue/operator/desk",
            headers=op_headers,
        )
        assert desk_resp_2.status_code == 200
        desk_data_2 = desk_resp_2.json()
        assert desk_data_2["active_session"] is not None
        assert desk_data_2["active_session"]["id"] == cit1["id"]
        assert desk_data_2["active_session"]["status"] == "IN_SERVICE"
        assert desk_data_2["waiting_count"] == 1
        assert desk_data_2["waiting_sessions"][0]["id"] == cit2["id"]

    async def test_operator_service_assignment_consistency_and_bola(
        self,
        client: httpx.AsyncClient,
        make_user,
        unauth_client: httpx.AsyncClient,
    ):
        """Verifies operator assigned to Service A cannot query or operate Service B
        (BOLA protection).
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "District Complex",
                    "category": "government_office",
                    "address": "Collectorate",
                    "city": "Mumbai",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svcA = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Income Certificate"},
            )
        ).json()
        svcB = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Domicile Certificate"},
            )
        ).json()

        # Operator assigned strictly to svcA
        _, _, op_headers = await make_user(
            "op_svca@queless.gov.in",
            role=UserRole.OPERATOR,
            assigned_service_id=uuid.UUID(svcA["id"]),
        )

        # Check in citizen to svcB
        citB = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svcB["id"], "user_id": "Citizen B"},
            )
        ).json()

        # Operator svcA attempts to view waiting tokens for svcB -> 403 Forbidden
        resp_b_wait = await unauth_client.get(
            f"/api/v1/queue/services/{svcB['id']}/waiting",
            headers=op_headers,
        )
        assert resp_b_wait.status_code == 403
        assert "active facility membership is required" in resp_b_wait.json()["detail"].lower()

        # Operator svcA attempts to view desk for svcB -> 403 Forbidden
        resp_b_desk = await unauth_client.get(
            f"/api/v1/queue/services/{svcB['id']}/desk",
            headers=op_headers,
        )
        assert resp_b_desk.status_code == 403

        # Operator svcA attempts to start token on svcB -> 403 Forbidden
        resp_b_start = await unauth_client.post(
            f"/api/v1/queue/{citB['id']}/start",
            headers=op_headers,
        )
        assert resp_b_start.status_code == 403
        assert "active facility membership is required" in resp_b_start.json()["detail"].lower()

    async def test_citizen_role_forbidden_on_operator_desk_endpoints(
        self,
        client: httpx.AsyncClient,
        citizen_auth,
        unauth_client: httpx.AsyncClient,
    ):
        """Verifies citizens are rejected with 403 Forbidden on operator queue endpoints."""
        _, _, cit_headers = citizen_auth
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "RTO East",
                    "category": "rto",
                    "address": "East Highway",
                    "city": "Bengaluru",
                    "state": "Karnataka",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "LL Test"},
            )
        ).json()

        resp_wait = await unauth_client.get(
            f"/api/v1/queue/services/{svc['id']}/waiting",
            headers=cit_headers,
        )
        assert resp_wait.status_code == 403
        assert "lacks permission for this action" in resp_wait.json()["detail"]

        resp_desk = await unauth_client.get(
            f"/api/v1/queue/services/{svc['id']}/desk",
            headers=cit_headers,
        )
        assert resp_desk.status_code == 403
        assert "lacks permission for this action" in resp_desk.json()["detail"]

    async def test_get_queue_status_does_not_persist_estimates(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Repeated GET queue-status requests must create zero Estimate rows."""
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Read-Only Telemetry Hospital",
                    "category": "hospital",
                    "address": "MG Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "OPD Desk"},
            )
        ).json()
        svc_uuid = uuid.UUID(svc["id"])

        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
        )

        # Create 1 completed service session so estimator produces an active estimate
        now = datetime.now(UTC)
        completed_qs = QueueSession(
            service_id=svc_uuid,
            user_id="Completed Citizen",
            token_code="TST-C01",
            status=QueueSessionStatus.COMPLETED.value,
            checked_in_at=now - timedelta(minutes=10),
            service_started_at=now - timedelta(minutes=6),
            completed_at=now - timedelta(minutes=2),
        )
        db_session.add(completed_qs)
        await db_session.flush()
        db_session.add(
            ServiceSession(
                queue_session_id=completed_qs.id,
                service_id=svc_uuid,
                started_at=now - timedelta(minutes=6),
                completed_at=now - timedelta(minutes=2),
                duration_seconds=240,
            )
        )
        await db_session.commit()

        # Check in one waiting citizen so queue-status runs full estimation path
        cit_chk = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Waiting Citizen"},
            )
        ).json()

        # Poll public queue-status repeatedly + user status + visit-plan
        for _ in range(5):
            qs_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")
            assert qs_resp.status_code == 200
            qs_data = qs_resp.json()
            assert qs_data["estimated_wait"]["is_available"] is True
            assert qs_data["is_simulated"] is True

        user_st_resp = await client.get(f"/api/v1/queue/{cit_chk['id']}/status")
        assert user_st_resp.status_code == 200
        assert user_st_resp.json()["estimated_wait"]["is_available"] is True

        plan_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")
        assert plan_resp.status_code == 200

        # Confirm zero Estimate rows were inserted by GET endpoints
        count_stmt = (
            select(func.count()).select_from(Estimate).where(Estimate.service_id == svc_uuid)
        )
        estimate_count = (await db_session.execute(count_stmt)).scalar()
        assert estimate_count == 0

    async def test_anonymous_observation_cannot_refresh_stale_service_history(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Anonymous crowd observations must not refresh stale ServiceSession history
        freshness or restore HIGH confidence / visit-plan recommendations.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Freshness Guard RTO",
                    "category": "rto",
                    "address": "Sangam Bridge",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Driving Licence Renewal"},
            )
        ).json()
        svc_uuid = uuid.UUID(svc["id"])

        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
        )

        # Seed 8 stable completed ServiceSessions from 2 hours ago (stale > 2700s / 1800s)
        now = datetime.now(UTC)
        stale_completed_at = now - timedelta(hours=2)
        for i in range(8):
            completed_time = stale_completed_at - timedelta(minutes=i * 3)
            started_time = completed_time - timedelta(seconds=300)
            qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Past Citizen {i}",
                token_code=f"TST-P{i:03d}",
                status=QueueSessionStatus.COMPLETED.value,
                checked_in_at=started_time - timedelta(minutes=2),
                service_started_at=started_time,
                completed_at=completed_time,
            )
            db_session.add(qs)
            await db_session.flush()
            db_session.add(
                ServiceSession(
                    queue_session_id=qs.id,
                    service_id=svc_uuid,
                    started_at=started_time,
                    completed_at=completed_time,
                    duration_seconds=300,
                )
            )
        await db_session.commit()

        # Check in 2 waiting citizens so both service and user status are waiting
        await client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Waiting 1"},
        )
        cit2 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Waiting 2"},
            )
        ).json()

        # Baseline stale check before observation
        before_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")
        assert before_resp.status_code == 200
        before_est = before_resp.json()["estimated_wait"]
        assert before_est["freshness_seconds"] >= 7100
        assert before_est["confidence"] == "LOW"

        # Unauthenticated caller is rejected (M-02: citizen/admin auth required)
        unauth_obs = await unauth_client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 2, "active_counters": 1, "source": "USER_REPORTED"},
        )
        assert unauth_obs.status_code == 401

        # Authenticated caller cannot spoof SYSTEM source on public observations endpoint
        spoof_resp = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 2, "active_counters": 1, "source": "SYSTEM"},
        )
        assert spoof_resp.status_code == 403

        # Authenticated caller submits valid USER_REPORTED observation right now
        obs_resp = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={
                "people_ahead": 2,
                "active_counters": 1,
                "reported_wait_minutes": 5.0,
                "source": "USER_REPORTED",
            },
        )
        assert obs_resp.status_code == 201
        assert obs_resp.json()["source"] == "USER_REPORTED"

        # Service queue-status freshness must remain ~2 hours stale, confidence LOW
        after_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")
        assert after_resp.status_code == 200
        after_est = after_resp.json()["estimated_wait"]
        assert after_est["freshness_seconds"] >= 7100
        assert after_est["confidence"] == "LOW"
        assert after_resp.json()["is_simulated"] is True

        # User queue-status freshness must also remain ~2 hours stale, confidence LOW
        user_resp = await client.get(f"/api/v1/queue/{cit2['id']}/status")
        assert user_resp.status_code == 200
        user_est = user_resp.json()["estimated_wait"]
        assert user_est["freshness_seconds"] >= 7100
        assert user_est["confidence"] == "LOW"

        # Visit planner must reject stale service history instead of treating observation as fresh
        plan_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")
        assert plan_resp.status_code == 200
        arrival = plan_resp.json()["arrival_window"]
        assert arrival["is_recommended"] is False
        assert arrival["confidence"] is None
        assert arrival["data_freshness_seconds"] >= 7100
        assert "stale" in arrival["reason"].lower()

    async def test_anonymous_observation_without_completed_sessions_does_not_fabricate_freshness(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
    ):
        """When zero completed sessions exist, a fresh crowd observation must not produce
        a synthetic freshness timestamp or enable visit-plan recommendations.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Cold Start Civic Office",
                    "category": "government_office",
                    "address": "Main Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Driving Licence Renewal"},
            )
        ).json()
        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
        )

        # Unauthenticated caller is rejected (M-02)
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 1, "reported_wait_minutes": 1.0},
            )
        ).status_code == 401

        obs_resp = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 0, "active_counters": 1, "reported_wait_minutes": 1.0},
        )
        assert obs_resp.status_code == 201

        qs_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")
        assert qs_resp.status_code == 200
        qs_data = qs_resp.json()
        assert qs_data["operational_status"]["status"] == "IMMEDIATE_SERVICE_AVAILABLE"
        assert qs_data["estimated_wait"]["is_available"] is False
        assert qs_data["estimated_wait"]["confidence"] is None
        assert qs_data["estimated_wait"]["expected_minutes"] is None
        assert qs_data["estimated_wait"]["freshness_seconds"] is None

        plan_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")
        assert plan_resp.status_code == 200
        arrival = plan_resp.json()["arrival_window"]
        assert arrival["is_recommended"] is False
        assert arrival["confidence"] is None
        assert arrival["data_freshness_seconds"] is None
        assert arrival["assumptions"] == []

    async def test_empty_queue_with_sparse_history_computes_throughput_without_high_confidence(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Empty queue with only 1 fresh sample calculates empirical throughput
        signals without upgrading confidence to HIGH or allowing visit-plan projections.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Sparse Sample RTO",
                    "category": "rto",
                    "address": "FC Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Driving Licence Renewal"},
            )
        ).json()
        svc_uuid = uuid.UUID(svc["id"])
        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
        )

        now = datetime.now(UTC)
        qs = QueueSession(
            service_id=svc_uuid,
            user_id="Single Past Citizen",
            token_code="TST-S01",
            status=QueueSessionStatus.COMPLETED.value,
            checked_in_at=now - timedelta(minutes=8),
            service_started_at=now - timedelta(minutes=6),
            completed_at=now - timedelta(minutes=2),
        )
        db_session.add(qs)
        await db_session.flush()
        db_session.add(
            ServiceSession(
                queue_session_id=qs.id,
                service_id=svc_uuid,
                started_at=now - timedelta(minutes=6),
                completed_at=now - timedelta(minutes=2),
                duration_seconds=240,
            )
        )
        await db_session.commit()

        qs_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")
        assert qs_resp.status_code == 200
        qs_data = qs_resp.json()
        assert qs_data["operational_status"]["status"] == "IMMEDIATE_SERVICE_AVAILABLE"
        est = qs_data["estimated_wait"]
        assert est["is_available"] is True
        assert est["expected_minutes"] == 0.0
        assert est["confidence"] == "LOW"
        assert est["sample_size"] == 1
        assert est["supporting_signals"]["avg_service_time_minutes"] == 4.0
        assert est["supporting_signals"]["service_rate_per_hour"] == 15.0
        assert est["supporting_signals"]["status"] == "queue_empty_counter_open"

        # Planner must reject recommendation on LOW confidence despite empty queue
        plan_resp = await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")
        assert plan_resp.status_code == 200
        arrival = plan_resp.json()["arrival_window"]
        assert arrival["is_recommended"] is False
        assert arrival["confidence"] == "LOW"

    async def test_zero_sample_alignment_across_public_citizen_and_planner(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
    ):
        """Public queue-status, position #1 citizen status, and Smart Visit Planner
        all refuse statistical confidence and predictions when 0 completed sessions exist.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Zero Sample Alignment Civic Desk",
                    "category": "rto",
                    "address": "Shivajinagar",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Driving Licence Renewal"},
            )
        ).json()
        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
        )
        cit = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "First Citizen"},
            )
        ).json()

        svc_status = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        cit_status = (await client.get(f"/api/v1/queue/{cit['id']}/status")).json()
        plan = (await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")).json()

        # Public service queue has 1 waiting citizen, zero historical samples
        assert svc_status["operational_status"]["status"] == "QUEUE_ACTIVE"
        assert svc_status["estimated_wait"]["is_available"] is False
        assert svc_status["estimated_wait"]["confidence"] is None
        assert svc_status["estimated_wait"]["freshness_seconds"] is None

        # Citizen at position #1 gets honest immediate operational readiness without fake prediction
        assert cit_status["position"] == 1
        assert cit_status["operational_status"]["status"] == "IMMEDIATE_SERVICE_AVAILABLE"
        assert cit_status["operational_status"]["immediate_service_possible"] is True
        assert cit_status["estimated_wait"]["is_available"] is False
        assert cit_status["estimated_wait"]["confidence"] is None
        assert cit_status["estimated_wait"]["freshness_seconds"] is None
        assert cit_status["estimated_wait"]["supporting_signals"]["is_simulated"] is True

        # Visit planner matches with null confidence & freshness and empty assumptions
        assert plan["arrival_window"]["is_recommended"] is False
        assert plan["arrival_window"]["confidence"] is None
        assert plan["arrival_window"]["data_freshness_seconds"] is None
        assert plan["arrival_window"]["assumptions"] == []

    async def test_operational_availability_distinguishes_free_occupied_and_pos1_capacity(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Verifies empty queue & position #1 behavior under free vs occupied counters."""
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Capacity Separation Hospital",
                    "category": "hospital",
                    "address": "Tilak Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "General OPD"},
            )
        ).json()
        svc_uuid = uuid.UUID(svc["id"])

        cnt1 = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
            )
        ).json()

        # Seed 8 fresh completed sessions (~240s = 4.0 min)
        now = datetime.now(UTC)
        for i in range(8):
            completed_time = now - timedelta(minutes=2 + i)
            started_time = completed_time - timedelta(seconds=240)
            qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Completed Citizen {i}",
                token_code=f"TST-CC{i:03d}",
                status=QueueSessionStatus.COMPLETED.value,
                checked_in_at=started_time - timedelta(minutes=1),
                service_started_at=started_time,
                completed_at=completed_time,
            )
            db_session.add(qs)
            await db_session.flush()
            db_session.add(
                ServiceSession(
                    queue_session_id=qs.id,
                    service_id=svc_uuid,
                    started_at=started_time,
                    completed_at=completed_time,
                    duration_seconds=240,
                )
            )
        await db_session.commit()

        # 1. Empty queue with demonstrably available counter capacity (1 open, 0 occupied)
        free_qs = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        assert free_qs["operational_status"]["status"] == "IMMEDIATE_SERVICE_AVAILABLE"
        assert free_qs["operational_status"]["open_counters"] == 1
        assert free_qs["operational_status"]["occupied_counters"] == 0
        assert free_qs["operational_status"]["available_counters"] == 1
        assert free_qs["operational_status"]["counter_capacity_verified"] is True
        assert free_qs["operational_status"]["immediate_service_possible"] is True
        assert free_qs["estimated_wait"]["is_available"] is True
        assert free_qs["estimated_wait"]["expected_minutes"] == 0.0
        assert free_qs["estimated_wait"]["confidence"] == "HIGH"

        # Seat 1 citizen into service -> now ALL 1 counters occupied, waiting queue empty
        seat_chk = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Seated Citizen"},
            )
        ).json()
        await client.post(
            f"/api/v1/queue/{seat_chk['id']}/start",
            json={"counter_id": cnt1["id"]},
        )

        # 2. Empty waiting queue with all counters occupied -> no 0-min immediate claim
        busy_qs = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        assert busy_qs["people_ahead"] == 0
        assert busy_qs["operational_status"]["status"] == "ALL_COUNTERS_OCCUPIED"
        assert busy_qs["operational_status"]["open_counters"] == 1
        assert busy_qs["operational_status"]["occupied_counters"] == 1
        assert busy_qs["operational_status"]["available_counters"] == 0
        assert busy_qs["operational_status"]["immediate_service_possible"] is False
        assert busy_qs["estimated_wait"]["is_available"] is True
        assert busy_qs["estimated_wait"]["expected_minutes"] > 0.0
        assert busy_qs["estimated_wait"]["confidence"] == "MEDIUM"
        assert busy_qs["estimated_wait"]["supporting_signals"]["status"] == "all_counters_occupied"

        # 3. Citizen at position #1 with all counters occupied
        pos1_chk = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Waiting First"},
            )
        ).json()
        pos1_busy = (await client.get(f"/api/v1/queue/{pos1_chk['id']}/status")).json()
        assert pos1_busy["position"] == 1
        assert pos1_busy["people_ahead"] == 0
        assert pos1_busy["operational_status"]["status"] == "ALL_COUNTERS_OCCUPIED"
        assert pos1_busy["operational_status"]["available_counters"] == 0
        assert pos1_busy["operational_status"]["immediate_service_possible"] is False
        assert pos1_busy["estimated_wait"]["is_available"] is True
        assert pos1_busy["estimated_wait"]["expected_minutes"] > 0.0
        assert pos1_busy["estimated_wait"]["confidence"] == "MEDIUM"

        # 4. Open Counter 2 -> position #1 now has demonstrably free capacity (1 of 2 free)
        await client.post(
            "/api/v1/counters",
            json={"service_id": svc["id"], "name": "Counter 2", "status": "active"},
        )
        pos1_free = (await client.get(f"/api/v1/queue/{pos1_chk['id']}/status")).json()
        assert pos1_free["position"] == 1
        assert pos1_free["people_ahead"] == 0
        assert pos1_free["operational_status"]["status"] == "IMMEDIATE_SERVICE_AVAILABLE"
        assert pos1_free["operational_status"]["open_counters"] == 2
        assert pos1_free["operational_status"]["occupied_counters"] == 1
        assert pos1_free["operational_status"]["available_counters"] == 1
        assert pos1_free["operational_status"]["immediate_service_possible"] is True
        assert pos1_free["estimated_wait"]["expected_minutes"] == 0.0
        assert pos1_free["estimated_wait"]["confidence"] == "HIGH"

    async def test_occupancy_exceeding_active_counters_and_halted_counters(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Verifies conservative handling when occupancy > active counters or halted."""
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Over-Capacity Guard Clinic",
                    "category": "hospital",
                    "address": "JM Road",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "OPD"},
            )
        ).json()
        svc_uuid = uuid.UUID(svc["id"])

        cnt1 = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
            )
        ).json()

        now = datetime.now(UTC)
        for i in range(8):
            completed_time = now - timedelta(minutes=2 + i)
            started_time = completed_time - timedelta(seconds=300)
            qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Past {i}",
                token_code=f"TST-O{i:03d}",
                status=QueueSessionStatus.COMPLETED.value,
                checked_in_at=started_time - timedelta(minutes=1),
                service_started_at=started_time,
                completed_at=completed_time,
            )
            db_session.add(qs)
            await db_session.flush()
            db_session.add(
                ServiceSession(
                    queue_session_id=qs.id,
                    service_id=svc_uuid,
                    started_at=started_time,
                    completed_at=completed_time,
                    duration_seconds=300,
                )
            )

        # Create 2 concurrent IN_SERVICE sessions with only 1 active counter (over-capacity)
        for i in range(2):
            active_qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Concurrent In-Service {i}",
                token_code=f"TST-A{i:03d}",
                status=QueueSessionStatus.IN_SERVICE.value,
                checked_in_at=now - timedelta(minutes=3),
                service_started_at=now - timedelta(minutes=1),
            )
            db_session.add(active_qs)
            await db_session.flush()
            db_session.add(
                ServiceSession(
                    queue_session_id=active_qs.id,
                    service_id=svc_uuid,
                    started_at=now - timedelta(minutes=1),
                )
            )
        await db_session.commit()

        # Check public status: over-capacity refuses speculative prediction
        over_qs = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        assert over_qs["operational_status"]["status"] == "ALL_COUNTERS_OCCUPIED"
        assert over_qs["operational_status"]["open_counters"] == 1
        assert over_qs["operational_status"]["occupied_counters"] == 2
        assert over_qs["operational_status"]["available_counters"] == 0
        assert over_qs["operational_status"]["immediate_service_possible"] is False
        est = over_qs["estimated_wait"]
        assert est["is_available"] is False
        assert est["confidence"] is None
        assert est["expected_minutes"] is None
        assert "exceed" in est["reason"].lower()
        assert est["supporting_signals"]["status"] == "occupancy_exceeds_active_counters"
        assert est["supporting_signals"]["avg_service_time_minutes"] == 5.0

        # Check waiting citizen at position #1 under over-capacity
        pos1 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Waiting Over Cap"},
            )
        ).json()
        cit_over = (await client.get(f"/api/v1/queue/{pos1['id']}/status")).json()
        assert cit_over["position"] == 1
        assert cit_over["operational_status"]["status"] == "ALL_COUNTERS_OCCUPIED"
        assert cit_over["estimated_wait"]["is_available"] is False
        assert cit_over["estimated_wait"]["confidence"] is None

        # Deactivate Counter 1 -> all counters halted (preserving empirical avg duration)
        counter_obj = await db_session.get(Counter, uuid.UUID(cnt1["id"]))
        assert counter_obj is not None
        counter_obj.status = CounterStatus.MAINTENANCE.value
        await db_session.commit()

        halted_qs = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        assert halted_qs["operational_status"]["status"] == "COUNTERS_HALTED"
        assert halted_qs["operational_status"]["is_counter_open"] is False
        assert halted_qs["operational_status"]["open_counters"] == 0
        assert halted_qs["operational_status"]["available_counters"] == 0
        assert halted_qs["estimated_wait"]["is_available"] is False
        assert halted_qs["estimated_wait"]["confidence"] is None
        assert halted_qs["estimated_wait"]["supporting_signals"]["service_rate_per_hour"] == 0.0

    async def test_community_observation_cannot_establish_immediate_availability(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Unmanaged services inferring active_counters from crowd observations must never
        report IMMEDIATE_SERVICE_AVAILABLE or fabricate a 0-minute wait estimate.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Unmanaged Civic Office",
                    "category": "government_office",
                    "address": "Kothrud",
                    "city": "Pune",
                    "state": "Maharashtra",
                    "data_provenance": "simulated",
                },
            )
        ).json()
        svc = (
            await client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Certificate Desk"},
            )
        ).json()
        svc_uuid = uuid.UUID(svc["id"])

        # Seed 8 fresh completed sessions, but NO registered DB counters
        now = datetime.now(UTC)
        for i in range(8):
            completed_time = now - timedelta(minutes=2 + i)
            started_time = completed_time - timedelta(seconds=300)
            qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Past Citizen {i}",
                token_code=f"TST-PC{i:03d}",
                status=QueueSessionStatus.COMPLETED.value,
                checked_in_at=started_time - timedelta(minutes=1),
                service_started_at=started_time,
                completed_at=completed_time,
            )
            db_session.add(qs)
            await db_session.flush()
            db_session.add(
                ServiceSession(
                    queue_session_id=qs.id,
                    service_id=svc_uuid,
                    started_at=started_time,
                    completed_at=completed_time,
                    duration_seconds=300,
                )
            )
        await db_session.commit()

        # Unauthenticated caller is rejected (M-02)
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 2, "reported_wait_minutes": 0.0},
            )
        ).status_code == 401

        obs_resp = await client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 0, "active_counters": 2, "reported_wait_minutes": 0.0},
        )
        assert obs_resp.status_code == 201

        qs_data = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        assert qs_data["active_counters"] == 2
        assert qs_data["operational_status"]["status"] == "COUNTER_AVAILABILITY_UNVERIFIED"
        assert qs_data["operational_status"]["available_counters"] is None
        assert qs_data["operational_status"]["counter_capacity_verified"] is False
        assert qs_data["operational_status"]["immediate_service_possible"] is False
        est = qs_data["estimated_wait"]
        assert est["is_available"] is False
        assert est["expected_minutes"] is None
        assert est["confidence"] is None
        assert est["supporting_signals"]["status"] == "counter_availability_unverified"
        assert est["supporting_signals"]["is_simulated"] is True
