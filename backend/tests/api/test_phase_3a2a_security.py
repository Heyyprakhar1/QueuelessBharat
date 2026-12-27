"""Phase 3A.2A security regression tests: M-01, M-02, M-03."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import (
    InMemoryRateLimitStore,
    RateLimitBackendUnavailableError,
    reset_fallback_rate_limit_store,
    set_rate_limit_store,
)
from app.domain.enums import FacilityRole, QueueSessionStatus, UserRole
from app.domain.models import QueueSession, ServiceSession, WaitObservation


async def _create_sim_facility_service(
    client: httpx.AsyncClient,
    admin_headers: dict[str, str],
    *,
    name: str = "Phase 3A.2A Facility",
    service_name: str = "Citizen Desk",
    with_counter: bool = True,
) -> tuple[dict, dict, dict | None]:
    loc = (
        await client.post(
            "/api/v1/locations",
            json={
                "name": name,
                "category": "government_office",
                "address": "10 Civic Road",
                "city": "Pune",
                "state": "Maharashtra",
                "data_provenance": "simulated",
            },
            headers=admin_headers,
        )
    ).json()
    svc = (
        await client.post(
            "/api/v1/services",
            json={"location_id": loc["id"], "name": service_name},
            headers=admin_headers,
        )
    ).json()
    cnt = None
    if with_counter:
        cnt = (
            await client.post(
                "/api/v1/counters",
                json={"service_id": svc["id"], "name": "Counter 1", "status": "active"},
                headers=admin_headers,
            )
        ).json()
    return loc, svc, cnt


@pytest.mark.database
class TestM01QueueAbusePrevention:
    """Enforces at most one active citizen session per service without breaking walk-ins."""

    async def test_concurrent_duplicate_citizen_checkins_allow_exactly_one(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        db_session: AsyncSession,
    ):
        _, _, admin_hdrs = admin_auth
        cit_user, _, cit_hdrs = citizen_auth
        _, svc, _ = await _create_sim_facility_service(unauth_client, admin_hdrs)

        async def _attempt(i: int) -> httpx.Response:
            return await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc["id"], "idempotency_key": f"race-{i}-{uuid.uuid4()}"},
                headers=cit_hdrs,
            )

        responses = await asyncio.gather(*[_attempt(i) for i in range(6)])
        statuses = [r.status_code for r in responses]
        assert statuses.count(201) == 1
        assert statuses.count(409) == 5

        active_rows = list(
            (
                await db_session.execute(
                    select(QueueSession).where(
                        QueueSession.service_id == uuid.UUID(svc["id"]),
                        QueueSession.user_uuid == cit_user.id,
                        QueueSession.status == QueueSessionStatus.WAITING.value,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(active_rows) == 1

        # Token sequence should remain 1 (failed concurrent inserts rolled back sequence bump)
        seq = (
            await db_session.execute(
                text("SELECT last_sequence FROM daily_token_sequences WHERE service_id = :sid"),
                {"sid": uuid.UUID(svc["id"])},
            )
        ).scalar_one()
        assert seq == 1

    async def test_idempotent_replay_rejoin_after_terminal_and_cross_service(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
    ):
        _, _, admin_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        loc, svc_a, cnt_a = await _create_sim_facility_service(
            unauth_client, admin_hdrs, service_name="Service A"
        )
        svc_b = (
            await unauth_client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Service B"},
                headers=admin_hdrs,
            )
        ).json()

        idem_key = f"idem-{uuid.uuid4()}"
        r1 = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_a["id"], "idempotency_key": idem_key},
            headers=cit_hdrs,
        )
        assert r1.status_code == 201
        sess_a_id = r1.json()["id"]

        # Exact idempotency replay still returns the original session (NOT 409)
        r_replay = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_a["id"], "idempotency_key": idem_key},
            headers=cit_hdrs,
        )
        assert r_replay.status_code == 201
        assert r_replay.json()["id"] == sess_a_id

        # Different idempotency key while WAITING -> 409
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc_a["id"], "idempotency_key": f"other-{uuid.uuid4()}"},
                headers=cit_hdrs,
            )
        ).status_code == 409

        # Same citizen CAN hold an active booking in a different service (no global restriction)
        r_b = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_b["id"]},
            headers=cit_hdrs,
        )
        assert r_b.status_code == 201

        # Move session A to CALLED -> still blocked from rejoining
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_a_id}/call",
                json={"counter_id": cnt_a["id"]},
                headers=admin_hdrs,
            )
        ).status_code == 200
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc_a["id"]},
                headers=cit_hdrs,
            )
        ).status_code == 409

        # Move session A to IN_SERVICE -> still blocked
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_a_id}/start",
                json={"counter_id": cnt_a["id"]},
                headers=admin_hdrs,
            )
        ).status_code == 200
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc_a["id"]},
                headers=cit_hdrs,
            )
        ).status_code == 409

        # Complete session A -> rejoin is now allowed
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_a_id}/complete",
                headers=admin_hdrs,
            )
        ).status_code == 200
        r_rejoin = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_a["id"]},
            headers=cit_hdrs,
        )
        assert r_rejoin.status_code == 201
        sess_a2 = r_rejoin.json()["id"]
        assert sess_a2 != sess_a_id

        # Cancel -> rejoin allowed again
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess_a2}/cancel", headers=cit_hdrs)
        ).status_code == 200
        r_rejoin2 = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc_a["id"]},
            headers=cit_hdrs,
        )
        assert r_rejoin2.status_code == 201
        sess_a3 = r_rejoin2.json()["id"]

        # Mark NO_SHOW -> rejoin allowed again
        assert (
            await unauth_client.post(
                f"/api/v1/queue/{sess_a3}/call",
                json={"counter_id": cnt_a["id"]},
                headers=admin_hdrs,
            )
        ).status_code == 200
        assert (
            await unauth_client.post(f"/api/v1/queue/{sess_a3}/no-show", headers=admin_hdrs)
        ).status_code == 200
        assert (
            await unauth_client.post(
                "/api/v1/queue/check-in",
                json={"service_id": svc_a["id"]},
                headers=cit_hdrs,
            )
        ).status_code == 201

    async def test_operator_walkins_remain_allowed_multiple_times(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        make_user,
    ):
        _, _, admin_hdrs = admin_auth
        loc, svc, _ = await _create_sim_facility_service(unauth_client, admin_hdrs)
        op_user, _, op_hdrs = await make_user(
            f"op-{uuid.uuid4().hex[:6]}@example.test",
            role=UserRole.OPERATOR,
        )
        # Create active facility membership for operator on this service
        mgr_res = await unauth_client.post(
            f"/api/v1/facilities/{loc['id']}/memberships",
            json={
                "user_id": str(op_user.id),
                "facility_role": FacilityRole.OPERATOR.value,
                "assigned_service_id": svc["id"],
            },
            headers=admin_hdrs,
        )
        assert mgr_res.status_code == 201

        w1 = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Walk-in Guest"},
            headers=op_hdrs,
        )
        w2 = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Walk-in Guest"},
            headers=op_hdrs,
        )
        assert w1.status_code == 201
        assert w2.status_code == 201
        assert w1.json()["user_uuid"] is None
        assert w2.json()["user_uuid"] is None


@pytest.mark.database
class TestM02ObservationPoisoningPrevention:
    """Enforces authenticated ownership, field bounds, deduped median advisory, and DB trust."""

    async def test_observation_auth_ownership_and_validation(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        make_user,
        db_session: AsyncSession,
    ):
        _, _, admin_hdrs = admin_auth
        cit_user, _, cit_hdrs = citizen_auth
        _, _, op_hdrs = await make_user(
            f"op-obs-{uuid.uuid4().hex[:6]}@example.test", role=UserRole.OPERATOR
        )
        _, svc, _ = await _create_sim_facility_service(
            unauth_client, admin_hdrs, with_counter=False
        )

        payload = {"people_ahead": 4, "active_counters": 2, "reported_wait_minutes": 10.0}

        # Unauthenticated -> 401
        assert (
            await unauth_client.post(f"/api/v1/services/{svc['id']}/observations", json=payload)
        ).status_code == 401

        # Operator -> 403 (citizen/admin only)
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations", json=payload, headers=op_hdrs
            )
        ).status_code == 403

        # Spoof SYSTEM source -> 403
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={**payload, "source": "SYSTEM"},
                headers=cit_hdrs,
            )
        ).status_code == 403

        # Extra ownership field injection -> 422
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={**payload, "submitted_by_user_id": str(uuid.uuid4())},
                headers=cit_hdrs,
            )
        ).status_code == 422

        # NaN, Infinity, and -Infinity floats must return JSON 422 (never 500) with 0 DB rows.
        for bad_literal in ("NaN", "Infinity", "-Infinity"):
            nan_resp = await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                content=(
                    '{"people_ahead": 1, "active_counters": 1, '
                    f'"reported_wait_minutes": {bad_literal}}}'
                ),
                headers={**cit_hdrs, "Content-Type": "application/json"},
            )
            assert nan_resp.status_code == 422, f"{bad_literal} returned {nan_resp.status_code}"
            assert "traceback" not in nan_resp.text.lower()
            assert nan_resp.json()  # strictly valid RFC-compliant JSON
        assert (
            await db_session.execute(
                select(WaitObservation).where(WaitObservation.service_id == uuid.UUID(svc["id"]))
            )
        ).scalars().all() == []

        # Valid citizen submission persists server-derived owner & omits user ID from response
        ok = await unauth_client.post(
            f"/api/v1/services/{svc['id']}/observations", json=payload, headers=cit_hdrs
        )
        assert ok.status_code == 201
        body = ok.json()
        assert "submitted_by_user_id" not in body
        row = (
            await db_session.execute(
                select(WaitObservation).where(WaitObservation.id == uuid.UUID(body["id"]))
            )
        ).scalar_one()
        assert row.submitted_by_user_id == cit_user.id

    async def test_repeated_citizen_submissions_cannot_outvote_median_advisory(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        make_user,
        db_session: AsyncSession,
    ):
        _, _, admin_hdrs = admin_auth
        _, svc, _ = await _create_sim_facility_service(
            unauth_client, admin_hdrs, with_counter=False
        )
        svc_uuid = uuid.UUID(svc["id"])
        u1, _, h1 = await make_user(f"obs1-{uuid.uuid4().hex[:6]}@example.test")
        u2, _, h2 = await make_user(f"obs2-{uuid.uuid4().hex[:6]}@example.test")
        u3, _, h3 = await make_user(f"obs3-{uuid.uuid4().hex[:6]}@example.test")

        # Citizen 1 submits inflated value twice; citizens 2 and 3 submit 2 counters
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 99, "reported_wait_minutes": 900.0},
                headers=h1,
            )
        ).status_code == 201
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 100, "reported_wait_minutes": 1000.0},
                headers=h1,
            )
        ).status_code == 201
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 2, "reported_wait_minutes": 10.0},
                headers=h2,
            )
        ).status_code == 201
        assert (
            await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 2, "reported_wait_minutes": 12.0},
                headers=h3,
            )
        ).status_code == 201

        # Seed fresh completed session history — unmanaged service must still refuse 0m/verified
        now = datetime.now(UTC)
        qs = QueueSession(
            service_id=svc_uuid,
            user_id="Historical",
            token_code="H-001",
            status=QueueSessionStatus.COMPLETED.value,
            checked_in_at=now - timedelta(minutes=6),
            service_started_at=now - timedelta(minutes=5),
            completed_at=now - timedelta(minutes=1),
        )
        db_session.add(qs)
        await db_session.flush()
        db_session.add(
            ServiceSession(
                queue_session_id=qs.id,
                service_id=svc_uuid,
                started_at=now - timedelta(minutes=5),
                completed_at=now - timedelta(minutes=1),
                duration_seconds=240,
            )
        )
        await db_session.commit()

        status_data = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        # Median of [100, 2, 2] = 2 (attacker's repeat submission collapsed to 1 vote!)
        assert status_data["active_counters"] == 2
        assert status_data["operational_status"]["status"] == "COUNTER_AVAILABILITY_UNVERIFIED"
        assert status_data["operational_status"]["counter_capacity_verified"] is False
        assert status_data["estimated_wait"]["is_available"] is False
        advisory = status_data["estimated_wait"]["supporting_signals"]["observation_advisory"]
        assert advisory["verified"] is False
        assert advisory["distinct_reporters"] == 3
        assert advisory["raw_sample_count"] == 4
        assert advisory["median_active_counters"] == 2


class _FailingRateLimitStore:
    async def consume(self, key: str, max_requests: int, window_seconds: int):
        raise RateLimitBackendUnavailableError("Simulated Valkey outage")

    async def check(self, key: str, max_requests: int, window_seconds: int):
        raise RateLimitBackendUnavailableError("Simulated Valkey outage")

    async def record_hit(self, key: str, window_seconds: int, *, max_entries: int = 50):
        raise RateLimitBackendUnavailableError("Simulated Valkey outage")

    async def reset(self, key: str):
        raise RateLimitBackendUnavailableError("Simulated Valkey outage")

    async def ping(self) -> bool:
        return False

    async def close(self) -> None:
        return None


@pytest.mark.database
class TestM03ComprehensiveRateLimiting:
    """Verifies endpoint quotas, Retry-After, spoofed XFF defense, and Valkey outage behavior."""

    async def test_public_directory_and_operator_endpoints_enforce_429(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        monkeypatch,
    ):
        settings = get_settings()
        _, _, admin_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        loc, svc, _ = await _create_sim_facility_service(unauth_client, admin_hdrs)

        store = InMemoryRateLimitStore()
        set_rate_limit_store(store)
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_DIRECTORY_SEARCH_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_DIRECTORY_PUBLIC_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_OBSERVATION_SERVICE_USER_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_OPERATOR_QUEUE_MUTATION_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_GOOGLE_CONFIG_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_AUTH_ME_MAX", 2)

        try:
            # Spoofed X-Forwarded-For must NOT bypass IP limit when TRUST_PROXY_HEADERS=False
            monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", False)
            r1 = await unauth_client.get(
                "/api/v1/directory/facilities", headers={"X-Forwarded-For": "198.51.100.1"}
            )
            r2 = await unauth_client.get(
                "/api/v1/directory/facilities", headers={"X-Forwarded-For": "198.51.100.2"}
            )
            r3 = await unauth_client.get(
                "/api/v1/directory/facilities", headers={"X-Forwarded-For": "198.51.100.3"}
            )
            assert r1.status_code == 200
            assert r2.status_code == 200
            assert r3.status_code == 429
            assert "Retry-After" in r3.headers

            # Locations catalog rate limited
            assert (await unauth_client.get("/api/v1/locations")).status_code == 200
            assert (await unauth_client.get("/api/v1/locations")).status_code == 200
            loc_429 = await unauth_client.get("/api/v1/locations")
            assert loc_429.status_code == 429
            assert "Retry-After" in loc_429.headers

            # Observation per-(service, user) quota returns 429
            obs_payload = {"people_ahead": 1, "active_counters": 1}
            assert (
                await unauth_client.post(
                    f"/api/v1/services/{svc['id']}/observations",
                    json=obs_payload,
                    headers=cit_hdrs,
                )
            ).status_code == 201
            assert (
                await unauth_client.post(
                    f"/api/v1/services/{svc['id']}/observations",
                    json=obs_payload,
                    headers=cit_hdrs,
                )
            ).status_code == 201
            obs_429 = await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json=obs_payload,
                headers=cit_hdrs,
            )
            assert obs_429.status_code == 429
            assert "Retry-After" in obs_429.headers

            # Operator queue mutation quota (call-next) returns 429
            assert (
                await unauth_client.post(
                    f"/api/v1/queue/services/{svc['id']}/call-next", headers=admin_hdrs
                )
            ).status_code == 200
            assert (
                await unauth_client.post(
                    f"/api/v1/queue/services/{svc['id']}/call-next", headers=admin_hdrs
                )
            ).status_code == 200
            q_429 = await unauth_client.post(
                f"/api/v1/queue/services/{svc['id']}/call-next", headers=admin_hdrs
            )
            assert q_429.status_code == 429
            assert "Retry-After" in q_429.headers

            # /auth/google/config & /auth/me rate limited
            assert (await unauth_client.get("/api/v1/auth/google/config")).status_code == 200
            assert (await unauth_client.get("/api/v1/auth/google/config")).status_code == 200
            assert (await unauth_client.get("/api/v1/auth/google/config")).status_code == 429

            assert (await unauth_client.get("/api/v1/auth/me", headers=cit_hdrs)).status_code == 200
            assert (await unauth_client.get("/api/v1/auth/me", headers=cit_hdrs)).status_code == 200
            assert (await unauth_client.get("/api/v1/auth/me", headers=cit_hdrs)).status_code == 429

            # Health endpoint remains exempt
            for _ in range(5):
                assert (await unauth_client.get("/api/v1/health")).status_code == 200

            # Cross-facility manager isolation still enforced on tenancy list
            assert (
                await unauth_client.get(
                    f"/api/v1/facilities/{loc['id']}/memberships", headers=cit_hdrs
                )
            ).status_code == 403
        finally:
            set_rate_limit_store(None)

    async def test_valkey_outage_fails_closed_on_mutations_but_preserves_logout(
        self,
        unauth_client: httpx.AsyncClient,
        admin_auth,
        citizen_auth,
        monkeypatch,
    ):
        settings = get_settings()
        _, _, admin_hdrs = admin_auth
        _, _, cit_hdrs = citizen_auth
        loc, svc, _ = await _create_sim_facility_service(unauth_client, admin_hdrs)

        reset_fallback_rate_limit_store()
        set_rate_limit_store(_FailingRateLimitStore())
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_FAIL_CLOSED_PUBLIC", True)

        try:
            # Mutations fail closed with HTTP 503 + Retry-After
            obs_503 = await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 1, "active_counters": 1},
                headers=cit_hdrs,
            )
            assert obs_503.status_code == 503
            assert "Retry-After" in obs_503.headers

            tenancy_503 = await unauth_client.post(
                f"/api/v1/facilities/{loc['id']}/memberships",
                json={"user_id": str(uuid.uuid4()), "facility_role": "OPERATOR"},
                headers=admin_hdrs,
            )
            assert tenancy_503.status_code == 503
            assert "Retry-After" in tenancy_503.headers

            # Logout MUST still succeed even when Valkey is down AND fail_closed_public=True
            logout_resp = await unauth_client.post("/api/v1/auth/logout", headers=cit_hdrs)
            assert logout_resp.status_code == 200
            assert logout_resp.json()["status"] == "ok"

            # Revoked session token must immediately be rejected 401
            assert (await unauth_client.get("/api/v1/auth/me", headers=cit_hdrs)).status_code == 401

            # Health remains 200
            assert (await unauth_client.get("/api/v1/health")).status_code == 200
        finally:
            set_rate_limit_store(None)
            reset_fallback_rate_limit_store()
