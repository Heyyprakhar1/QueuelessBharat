"""API integration tests for Sprint 0C.3 endpoint rate limiting and failure policies."""

import asyncio
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from redis.exceptions import ResponseError

from app.core.config import get_settings
from app.core.rate_limit import (
    InMemoryRateLimitStore,
    RateLimitBackendUnavailableError,
    ValkeyRateLimitStore,
    reset_fallback_rate_limit_store,
    set_rate_limit_store,
)
from app.domain.enums import UserRole
from app.domain.exceptions import DomainError
from app.services.auth_service import AuthService


class TestAuthAndEndpointRateLimiting:
    """Verifies HTTP 429/503 contracts, login failure throttling, and failure policies."""

    async def test_failed_password_login_throttle_and_enumeration_resistance(
        self,
        unauth_client: httpx.AsyncClient,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Existing and nonexistent accounts hit identical 429 + Retry-After after 5 failures."""
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_MAX", 50)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_MAX", 3)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_WINDOW", 60)
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
        monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["127.0.0.1"])
        set_rate_limit_store(InMemoryRateLimitStore())

        user, _, _ = await make_user(
            "rl.citizen@example.com", role=UserRole.CITIZEN, password="CorrectPassword123!"
        )

        # 1. Existing account: 3 wrong passwords -> 401, 4th -> 429 (even with right password!)
        for _ in range(3):
            r = await unauth_client.post(
                "/api/v1/auth/login",
                json={"email": user.email, "password": "WrongPassword123!"},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            assert r.status_code == 401

        blocked_existing = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "CorrectPassword123!"},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        assert blocked_existing.status_code == 429
        assert int(blocked_existing.headers["Retry-After"]) >= 1

        # 2. Same account from a DIFFERENT IP is NOT locked out and clears its own bucket on login
        ok_other_ip = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "CorrectPassword123!"},
            headers={"X-Forwarded-For": "203.0.113.20"},
        )
        assert ok_other_ip.status_code == 200
        unauth_client.cookies.clear()

        # 3. Nonexistent account hits the EXACT same 401 x3 -> 429 + detail message
        for _ in range(3):
            r = await unauth_client.post(
                "/api/v1/auth/login",
                json={"email": "nonexistent.user@example.com", "password": "WrongPassword123!"},
                headers={"X-Forwarded-For": "203.0.113.30"},
            )
            assert r.status_code == 401

        blocked_nonexistent = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": "NONEXISTENT.USER@example.com", "password": "WrongPassword123!"},
            headers={"X-Forwarded-For": "203.0.113.30"},
        )
        assert blocked_nonexistent.status_code == 429
        assert int(blocked_nonexistent.headers["Retry-After"]) >= 1
        assert (
            blocked_existing.json()["detail"].split("retry in")[0]
            == blocked_nonexistent.json()["detail"].split("retry in")[0]
        )

    async def test_csrf_register_and_login_enforce_quotas_and_503_fail_closed(
        self,
        unauth_client: httpx.AsyncClient,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Sensitive endpoints return 429 when exhausted and 503 when shared store is down."""
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_CSRF_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_REGISTER_MAX", 1)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_MAX", 1)
        set_rate_limit_store(InMemoryRateLimitStore())

        # CSRF quota
        assert (
            await unauth_client.get(
                "/api/v1/auth/csrf", headers={"Origin": "http://localhost:5173"}
            )
        ).status_code == 200
        assert (
            await unauth_client.get(
                "/api/v1/auth/csrf", headers={"Origin": "http://localhost:5173"}
            )
        ).status_code == 200
        csrf_429 = await unauth_client.get(
            "/api/v1/auth/csrf", headers={"Origin": "http://localhost:5173"}
        )
        assert csrf_429.status_code == 429
        assert int(csrf_429.headers["Retry-After"]) >= 1

        # Register quota
        assert (
            await unauth_client.post(
                "/api/v1/auth/register",
                json={
                    "email": "first.reg@example.com",
                    "password": "StrongPassword123!",
                    "full_name": "First Reg",
                },
            )
        ).status_code == 201
        reg_429 = await unauth_client.post(
            "/api/v1/auth/register",
            json={
                "email": "second.reg@example.com",
                "password": "StrongPassword123!",
                "full_name": "Second Reg",
            },
        )
        assert reg_429.status_code == 429
        assert int(reg_429.headers["Retry-After"]) >= 1

        # Shared-store failure -> 503 on sensitive auth routes, fail-open on public queue-status
        broken = AsyncMock()
        broken.consume.side_effect = RateLimitBackendUnavailableError("OOM")
        broken.check.side_effect = RateLimitBackendUnavailableError("OOM")
        set_rate_limit_store(broken)

        csrf_503 = await unauth_client.get(
            "/api/v1/auth/csrf", headers={"Origin": "http://localhost:5173"}
        )
        assert csrf_503.status_code == 503
        assert csrf_503.headers["Retry-After"] == "5"

        login_503 = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": "first.reg@example.com", "password": "StrongPassword123!"},
        )
        assert login_503.status_code == 503

        # Public read monitor uses bounded local fallback (max_requests // 2 = 1 here)
        # instead of unlimited DB polling during Valkey outage.
        reset_fallback_rate_limit_store()
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SERVICE_MAX", 2)
        pub_resp = await unauth_client.get(
            "/api/v1/services/00000000-0000-0000-0000-000000000001/queue-status"
        )
        assert pub_resp.status_code == 404
        pub_resp_limited = await unauth_client.get(
            "/api/v1/services/00000000-0000-0000-0000-000000000001/queue-status"
        )
        assert pub_resp_limited.status_code == 429
        assert int(pub_resp_limited.headers["Retry-After"]) >= 1
        reset_fallback_rate_limit_store()

    async def test_concurrent_login_bounds_bcrypt_and_prevents_toctou_bypass(
        self,
        unauth_client: httpx.AsyncClient,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """12 concurrent bad-password logins run auth verification at most 3 times."""
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_MAX", 50)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_MAX", 3)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_WINDOW", 60)
        set_rate_limit_store(InMemoryRateLimitStore())

        auth_calls = 0
        gate = asyncio.Event()

        async def slow_invalid_auth(self, email: str, password: str):
            nonlocal auth_calls
            auth_calls += 1
            await gate.wait()
            raise DomainError("Invalid email or password")

        with patch.object(AuthService, "authenticate_user_with_session", slow_invalid_auth):
            tasks = [
                asyncio.create_task(
                    unauth_client.post(
                        "/api/v1/auth/login",
                        json={"email": "burst.target@example.com", "password": "WrongPassword123!"},
                    )
                )
                for _ in range(12)
            ]
            # Wait briefly so all 12 reach the endpoint before releasing slow auth gate.
            await asyncio.sleep(0.15)
            gate.set()
            responses = await asyncio.gather(*tasks)

        statuses = [r.status_code for r in responses]
        assert auth_calls == 3
        assert statuses.count(401) == 3
        assert statuses.count(429) == 9
        assert all(int(r.headers["Retry-After"]) >= 1 for r in responses if r.status_code == 429)

    async def test_revoked_jwt_cannot_bypass_ip_bucket_on_public_or_auth_endpoints(
        self,
        unauth_client: httpx.AsyncClient,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Revoked JWTs are rejected 401 on auth routes and stay IP-bucketed on public routes."""
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SERVICE_MAX", 1)
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SERVICE_WINDOW", 60)
        set_rate_limit_store(InMemoryRateLimitStore())

        user, tok, hdrs = await make_user("revoked.rl@example.com", role=UserRole.CITIZEN)
        # Revoke session via logout
        logout_resp = await unauth_client.post("/api/v1/auth/logout", headers=hdrs)
        assert logout_resp.status_code == 200

        # Authenticated endpoint rejects revoked JWT with 401 (never grants u:<uuid> bucket)
        status_resp = await unauth_client.get(
            "/api/v1/queue/00000000-0000-0000-0000-000000000001/status",
            headers=hdrs,
        )
        assert status_resp.status_code == 401

        # Public endpoint buckets by IP even when a revoked JWT is supplied
        r1 = await unauth_client.get(
            "/api/v1/services/00000000-0000-0000-0000-000000000001/queue-status"
        )
        assert r1.status_code == 404
        r2_with_revoked_jwt = await unauth_client.get(
            "/api/v1/services/00000000-0000-0000-0000-000000000001/queue-status",
            headers={"Authorization": f"Bearer {tok}"},
        )
        assert r2_with_revoked_jwt.status_code == 429

    async def test_valkey_oom_and_timeout_errors_map_to_backend_unavailable(self):
        """Valkey OOM and TimeoutError convert to RateLimitBackendUnavailableError."""
        store = ValkeyRateLimitStore(
            "redis://127.0.0.1:6399/0",
            socket_timeout=0.1,
            socket_connect_timeout=0.1,
            key_prefix="qb:oom:",
        )
        try:
            with patch.object(
                store,
                "_consume_script",
                side_effect=ResponseError("OOM command not allowed when used memory > 'maxmemory'"),
            ):
                with pytest.raises(RateLimitBackendUnavailableError, match="ResponseError"):
                    await store.consume("k", max_requests=5, window_seconds=60)

            with patch.object(store, "_consume_script", side_effect=TimeoutError("timed out")):
                with pytest.raises(RateLimitBackendUnavailableError, match="TimeoutError"):
                    await store.consume("k", max_requests=5, window_seconds=60)
        finally:
            await store.close()
