"""Integration API tests for Smart Visit Planner endpoint."""

import uuid
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import QueueSessionStatus
from app.domain.models import QueueSession, ServiceSession


class TestPlannerAPIIntegration:
    """Verifies HTTP behavior, responses, and validation for /services/{id}/visit-plan."""

    async def test_get_visit_plan_not_found(self, unauth_client: httpx.AsyncClient):
        """Querying a non-existent service ID returns 404 Not Found."""
        random_id = uuid.uuid4()
        response = await unauth_client.get(f"/api/v1/services/{random_id}/visit-plan")
        assert response.status_code == 404
        data = response.json()
        assert "detail" in data
        assert "Service" in data["detail"]

    async def test_get_visit_plan_verified_service(self, client: httpx.AsyncClient):
        """Creates location, service, and tests /visit-plan endpoint response contract."""
        # 1. Create Location
        loc_resp = await client.post(
            "/api/v1/locations",
            json={
                "name": "Pune Regional Transport Office",
                "category": "rto",
                "address": "Alandi Road, Pune",
                "city": "Pune",
                "state": "Maharashtra",
                "data_provenance": "simulated",
                "timezone": "Asia/Kolkata",
            },
        )
        assert loc_resp.status_code == 201
        loc_id = loc_resp.json()["id"]

        # 2. Create Driving Licence Renewal Service
        svc_resp = await client.post(
            "/api/v1/services",
            json={
                "location_id": loc_id,
                "name": "Driving Licence Renewal & Biometrics",
                "description": "Smart Card DL Renewal Desk",
            },
        )
        assert svc_resp.status_code == 201
        svc_id = svc_resp.json()["id"]

        # 3. Call visit-plan endpoint
        plan_resp = await client.get(f"/api/v1/services/{svc_id}/visit-plan")
        assert plan_resp.status_code == 200
        plan = plan_resp.json()

        assert plan["service_id"] == svc_id
        assert plan["service_name"] == "Driving Licence Renewal & Biometrics"
        assert plan["location_name"] == "Pune Regional Transport Office"
        assert plan["city"] == "Pune"
        assert "arrival_window" in plan
        assert "document_checklist" in plan

        # Check checklist contract
        checklist = plan["document_checklist"]
        assert checklist["has_verified_checklist"] is True
        assert checklist["verification_status"] == "VERIFIED"
        assert "Sarathi" in checklist["source_title"]
        assert checklist["verification_date"] == "2026-10-12"
        assert len(checklist["items"]) == 4

        # Since no counters/sessions are active, arrival window should be is_recommended: False
        arrival = plan["arrival_window"]
        assert arrival["is_recommended"] is False
        assert arrival["reason"] is not None

    async def test_get_visit_plan_unverified_service(self, client: httpx.AsyncClient):
        """Verifies unverified service returns truthful has_verified_checklist: False."""
        # 1. Create Location
        loc_resp = await client.post(
            "/api/v1/locations",
            json={
                "name": "Pune General Clinic",
                "category": "hospital",
                "address": "Camp Area, Pune",
                "city": "Pune",
                "state": "Maharashtra",
                "data_provenance": "simulated",
            },
        )
        assert loc_resp.status_code == 201
        loc_id = loc_resp.json()["id"]

        # 2. Create Service
        svc_resp = await client.post(
            "/api/v1/services",
            json={
                "location_id": loc_id,
                "name": "General Blood Test Phlebotomy",
                "description": "Routine blood draws",
            },
        )
        assert svc_resp.status_code == 201
        svc_id = svc_resp.json()["id"]

        # 3. Call visit-plan endpoint
        plan_resp = await client.get(f"/api/v1/services/{svc_id}/visit-plan")
        assert plan_resp.status_code == 200
        plan = plan_resp.json()

        assert plan["document_checklist"]["has_verified_checklist"] is False
        assert len(plan["document_checklist"]["items"]) == 0
        assert "not yet available" in plan["document_checklist"]["disclaimer"]

    async def test_get_visit_plan_zero_samples_with_active_counter_no_fabrication(
        self, client: httpx.AsyncClient
    ):
        """Empty queue with open counters and 0 completed sessions must not fabricate
        an arrival window, duration assumption, or confidence score.
        """
        loc_resp = await client.post(
            "/api/v1/locations",
            json={
                "name": "Zero Sample RTO",
                "category": "rto",
                "address": "Station Road, Pune",
                "city": "Pune",
                "state": "Maharashtra",
                "data_provenance": "simulated",
            },
        )
        assert loc_resp.status_code == 201
        loc_id = loc_resp.json()["id"]

        svc_resp = await client.post(
            "/api/v1/services",
            json={
                "location_id": loc_id,
                "name": "Driving Licence Renewal",
                "description": "Renewal Counter",
            },
        )
        assert svc_resp.status_code == 201
        svc_id = svc_resp.json()["id"]

        cnt_resp = await client.post(
            "/api/v1/counters",
            json={
                "service_id": svc_id,
                "name": "Counter 1",
                "status": "active",
            },
        )
        assert cnt_resp.status_code == 201

        plan_resp = await client.get(f"/api/v1/services/{svc_id}/visit-plan")
        assert plan_resp.status_code == 200
        plan = plan_resp.json()

        # Preserve honest simulation indicator while refusing fabricated projections
        assert plan["is_simulated"] is True
        assert plan["document_checklist"]["has_verified_checklist"] is True

        arrival = plan["arrival_window"]
        assert arrival["is_recommended"] is False
        assert arrival["confidence"] is None
        assert arrival["window_start_minutes"] is None
        assert arrival["window_end_minutes"] is None
        assert arrival["suggested_arrival_text"] is None
        assert arrival["data_freshness_seconds"] is None
        assert arrival["assumptions"] == []
        assert "no completed service sessions" in arrival["reason"].lower()

    async def test_get_visit_plan_empty_queue_with_fresh_history_surfaces_throughput(
        self,
        client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Empty queue with valid fresh history includes empirical throughput in visit-plan."""
        loc_resp = await client.post(
            "/api/v1/locations",
            json={
                "name": "Fresh Empty Queue RTO",
                "category": "rto",
                "address": "Law College Road",
                "city": "Pune",
                "state": "Maharashtra",
                "data_provenance": "simulated",
            },
        )
        assert loc_resp.status_code == 201
        loc_id = loc_resp.json()["id"]

        svc_resp = await client.post(
            "/api/v1/services",
            json={
                "location_id": loc_id,
                "name": "Driving Licence Renewal",
                "description": "Renewal Counter",
            },
        )
        assert svc_resp.status_code == 201
        svc_id = svc_resp.json()["id"]
        svc_uuid = uuid.UUID(svc_id)

        cnt_resp = await client.post(
            "/api/v1/counters",
            json={"service_id": svc_id, "name": "Counter 1", "status": "active"},
        )
        assert cnt_resp.status_code == 201

        now = datetime.now(UTC)
        for i in range(8):
            completed_time = now - timedelta(minutes=2 + i)
            started_time = completed_time - timedelta(seconds=240)
            qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Past Citizen {i}",
                token_code=f"PLN-C{i:03d}",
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

        plan_resp = await client.get(f"/api/v1/services/{svc_id}/visit-plan")
        assert plan_resp.status_code == 200
        arrival = plan_resp.json()["arrival_window"]
        assert arrival["is_recommended"] is True
        assert arrival["confidence"] == "HIGH"
        assert arrival["window_start_minutes"] == 5
        assert arrival["window_end_minutes"] == 15
        assert any(
            "empirical service throughput" in a and "4.0" in a for a in arrival["assumptions"]
        )

    async def test_visit_plan_rejects_unverified_and_unsupported_zero_wait_scenarios(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
        db_session: AsyncSession,
    ):
        """Planner never recommends immediate arrival from crowd-only counters, occupied
        zero-sample counters, or over-capacity states, while occupied verified capacity
        with history uses non-zero turnover estimates.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Planner Guard RTO",
                    "category": "rto",
                    "address": "Baner",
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

        now = datetime.now(UTC)
        for i in range(8):
            completed_time = now - timedelta(minutes=2 + i)
            started_time = completed_time - timedelta(seconds=240)
            qs = QueueSession(
                service_id=svc_uuid,
                user_id=f"Past {i}",
                token_code=f"PLN-P{i:03d}",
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

        # 1. Crowd observation only (unregistered counters) -> refuse recommendation
        await unauth_client.post(
            f"/api/v1/services/{svc['id']}/observations",
            json={"people_ahead": 0, "active_counters": 2, "reported_wait_minutes": 0.0},
        )
        unverified_plan = (
            await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")
        ).json()
        assert unverified_plan["arrival_window"]["is_recommended"] is False
        assert unverified_plan["arrival_window"]["confidence"] is None

        # 2. Register 1 active counter + 1 IN_SERVICE -> occupied counter turnover wait (not 0m)
        cnt = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
            )
        ).json()
        seated1 = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Seated 1"},
            )
        ).json()
        await client.post(
            f"/api/v1/queue/{seated1['id']}/start",
            json={"counter_id": cnt["id"]},
        )

        occupied_plan = (await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")).json()
        assert occupied_plan["arrival_window"]["is_recommended"] is True
        assert occupied_plan["arrival_window"]["confidence"] == "MEDIUM"
        assert any(
            "currently occupied" in a.lower()
            for a in occupied_plan["arrival_window"]["assumptions"]
        )

        # 3. Over-capacity (2 IN_SERVICE on 1 active counter) -> refuse recommendation
        over_qs = QueueSession(
            service_id=svc_uuid,
            user_id="Seated 2",
            token_code="PLN-OVR1",
            status=QueueSessionStatus.IN_SERVICE.value,
            checked_in_at=now - timedelta(minutes=2),
            service_started_at=now - timedelta(minutes=1),
        )
        db_session.add(over_qs)
        await db_session.commit()

        over_plan = (await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")).json()
        assert over_plan["arrival_window"]["is_recommended"] is False
        assert over_plan["arrival_window"]["confidence"] is None
        assert over_plan["arrival_window"]["assumptions"] == []

    async def test_visit_plan_and_queue_zero_samples_all_counters_occupied(
        self,
        client: httpx.AsyncClient,
        unauth_client: httpx.AsyncClient,
    ):
        """With 0 completed samples and all active counters occupied, neither public
        queue-status, citizen pos #1, nor visit-plan returns a prediction or 0m claim.
        """
        loc = (
            await client.post(
                "/api/v1/locations",
                json={
                    "name": "Zero-Sample Occupied Clinic",
                    "category": "hospital",
                    "address": "Aundh",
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
        cnt = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
            )
        ).json()

        seated = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Seated Zero Sample"},
            )
        ).json()
        await client.post(
            f"/api/v1/queue/{seated['id']}/start",
            json={"counter_id": cnt["id"]},
        )

        # Public empty waiting queue, occupied counter, 0 completed samples
        qs = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        assert qs["operational_status"]["status"] == "ALL_COUNTERS_OCCUPIED"
        assert qs["operational_status"]["immediate_service_possible"] is False
        assert qs["estimated_wait"]["is_available"] is False
        assert qs["estimated_wait"]["confidence"] is None
        assert qs["estimated_wait"]["freshness_seconds"] is None

        # Citizen at position #1, occupied counter, 0 completed samples
        cit = (
            await client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "user_id": "Pos 1 Zero Sample"},
            )
        ).json()
        cit_st = (await client.get(f"/api/v1/queue/{cit['id']}/status")).json()
        assert cit_st["position"] == 1
        assert cit_st["operational_status"]["status"] == "ALL_COUNTERS_OCCUPIED"
        assert cit_st["operational_status"]["immediate_service_possible"] is False
        assert cit_st["estimated_wait"]["is_available"] is False
        assert cit_st["estimated_wait"]["confidence"] is None
        assert cit_st["estimated_wait"]["freshness_seconds"] is None

        # Smart Visit Planner refuses recommendation
        plan = (await unauth_client.get(f"/api/v1/services/{svc['id']}/visit-plan")).json()
        assert plan["arrival_window"]["is_recommended"] is False
        assert plan["arrival_window"]["confidence"] is None
        assert plan["arrival_window"]["data_freshness_seconds"] is None
        assert plan["arrival_window"]["assumptions"] == []
