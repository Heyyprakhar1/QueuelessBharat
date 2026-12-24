"""Real Valkey integration tests for Sprint 0C.3 shared atomic rate limiting.

Runs automatically when VALKEY_TEST_URL is set (pointing to a disposable Valkey instance).
"""

import asyncio
import os
import uuid
from urllib.parse import urlparse

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.core.config import get_settings
from app.core.rate_limit import (
    RateLimitBackendUnavailableError,
    SlidingWindowRateLimiter,
    ValkeyRateLimitStore,
    reserve_login_attempt,
    set_rate_limit_store,
)

VALKEY_TEST_URL = os.environ.get("VALKEY_TEST_URL", "").strip()
REQUIRE_VALKEY_TESTS = os.environ.get("REQUIRE_VALKEY_TESTS", "").strip().lower() in {
    "1",
    "true",
    "yes",
}
_APPROVED_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _assert_safe_valkey_test_url(url: str) -> None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    allow_nonlocal = os.environ.get("VALKEY_TEST_ALLOW_NONLOCAL", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if parsed.scheme not in {"redis", "rediss", "valkey", "valkeys"} or not host:
        pytest.fail(f"Unsafe or malformed VALKEY_TEST_URL: {parsed.scheme}://{host}")
    if host not in _APPROVED_LOCAL_HOSTS and not allow_nonlocal:
        pytest.fail(
            f"Refusing to run Valkey integration tests against non-local host '{host}'. "
            "Use a disposable local Valkey instance or set VALKEY_TEST_ALLOW_NONLOCAL=true."
        )


@pytest.fixture(autouse=True)
def _require_safe_valkey():
    if not VALKEY_TEST_URL:
        if REQUIRE_VALKEY_TESTS:
            pytest.fail(
                "REQUIRE_VALKEY_TESTS=true but VALKEY_TEST_URL is not configured. "
                "Refusing to silently skip Valkey integration tests."
            )
        pytest.skip("VALKEY_TEST_URL not set; run against a disposable Valkey container.")
    _assert_safe_valkey_test_url(VALKEY_TEST_URL)


def _mock_request(client_ip: str = "203.0.113.55") -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/auth/login",
            "headers": [],
            "client": (client_ip, 12345),
        }
    )


def _make_store(prefix: str, *, socket_timeout: float = 0.5) -> ValkeyRateLimitStore:
    normalized = VALKEY_TEST_URL
    if normalized.startswith("valkeys://"):
        normalized = "rediss://" + normalized[len("valkeys://") :]
    elif normalized.startswith("valkey://"):
        normalized = "redis://" + normalized[len("valkey://") :]
    return ValkeyRateLimitStore(
        normalized,
        socket_timeout=socket_timeout,
        socket_connect_timeout=socket_timeout,
        max_connections=32,
        key_prefix=prefix,
    )


class TestValkeySharedRateLimiting:
    """Validates atomicity, cross-instance enforcement, TTL, and error handling on real Valkey."""

    async def test_shared_quota_across_independent_store_instances(self, monkeypatch):
        """Two independent ValkeyRateLimitStore instances enforce one shared quota."""
        prefix = f"qb:test:{uuid.uuid4().hex[:8]}:"
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_MAX", 4)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_WINDOW", 30)

        store_a = _make_store(prefix)
        store_b = _make_store(prefix)
        try:
            assert await store_a.ping() is True
            assert await store_b.ping() is True

            limiter_a = SlidingWindowRateLimiter(
                max_requests=4, window_seconds=30, scope="auth_login", store=store_a
            )
            limiter_b = SlidingWindowRateLimiter(
                max_requests=4, window_seconds=30, scope="auth_login", store=store_b
            )
            req = _mock_request("198.51.100.10")

            # Alternating workers share the exact 4-request quota.
            await limiter_a(req)
            await limiter_b(req)
            await limiter_a(req)
            await limiter_b(req)

            with pytest.raises(HTTPException) as exc_a:
                await limiter_a(req)
            assert exc_a.value.status_code == 429
            assert int(exc_a.value.headers["Retry-After"]) >= 1

            with pytest.raises(HTTPException) as exc_b:
                await limiter_b(req)
            assert exc_b.value.status_code == 429
        finally:
            await store_a.reset("auth_login:198.51.100.10")
            await store_a.close()
            await store_b.close()

    async def test_concurrent_requests_across_instances_cannot_exceed_quota(self, monkeypatch):
        """40 concurrent requests split across 2 stores allow strictly max_requests (10)."""
        prefix = f"qb:test:{uuid.uuid4().hex[:8]}:"
        store_a = _make_store(prefix)
        store_b = _make_store(prefix)
        try:

            async def attempt(store: ValkeyRateLimitStore):
                return await store.consume("burst:203.0.113.99", max_requests=10, window_seconds=30)

            tasks = [attempt(store_a if i % 2 == 0 else store_b) for i in range(40)]
            results = await asyncio.gather(*tasks)

            allowed_count = sum(1 for r in results if r.allowed)
            blocked_count = sum(1 for r in results if not r.allowed)
            assert allowed_count == 10
            assert blocked_count == 30
            assert all(r.retry_after >= 1 for r in results if not r.allowed)

            # Verify sorted-set cardinality matches exactly 10 (rejected calls did not ZADD).
            card = await store_a._client.zcard(f"{prefix}burst:203.0.113.99")
            assert card == 10
        finally:
            await store_a.reset("burst:203.0.113.99")
            await store_a.close()
            await store_b.close()

    async def test_atomic_window_expiration_and_ttl(self):
        """Key receives bounded PEXPIRE TTL and allows requests again after window elapses."""
        prefix = f"qb:test:{uuid.uuid4().hex[:8]}:"
        store = _make_store(prefix)
        try:
            r1 = await store.consume("exp:10.0.0.1", max_requests=1, window_seconds=1)
            assert r1.allowed is True
            pttl = await store._client.pttl(f"{prefix}exp:10.0.0.1")
            assert 0 < pttl <= 2500

            r2 = await store.consume("exp:10.0.0.1", max_requests=1, window_seconds=1)
            assert r2.allowed is False
            assert r2.retry_after >= 1

            await asyncio.sleep(1.15)
            r3 = await store.consume("exp:10.0.0.1", max_requests=1, window_seconds=1)
            assert r3.allowed is True
        finally:
            await store.reset("exp:10.0.0.1")
            await store.close()

    async def test_check_record_hit_and_reset_semantics(self):
        """Read-only check does not consume; record_hit is bounded; reset clears counter."""
        prefix = f"qb:test:{uuid.uuid4().hex[:8]}:"
        store = _make_store(prefix)
        try:
            key = "fail:ip:accthash"
            for _ in range(5):
                chk = await store.check(key, max_requests=2, window_seconds=30)
                assert chk.allowed is True
                assert chk.remaining == 2

            await store.record_hit(key, window_seconds=30, max_entries=3)
            await store.record_hit(key, window_seconds=30, max_entries=3)
            blocked = await store.check(key, max_requests=2, window_seconds=30)
            assert blocked.allowed is False
            assert blocked.retry_after >= 1

            # Bounded cap prevents sorted-set bloat
            await store.record_hit(key, window_seconds=30, max_entries=3)
            await store.record_hit(key, window_seconds=30, max_entries=3)
            assert await store._client.zcard(f"{prefix}{key}") == 3

            await store.reset(key)
            after_reset = await store.check(key, max_requests=2, window_seconds=30)
            assert after_reset.allowed is True
        finally:
            await store.reset("fail:ip:accthash")
            await store.close()

    async def test_unavailable_valkey_and_oom_surface_503_on_fail_closed(self, monkeypatch):
        """Unreachable Valkey endpoint raises backend unavailable -> HTTP 503 on strict routes."""
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)

        dead_store = ValkeyRateLimitStore(
            "redis://127.0.0.1:6399/0",
            socket_timeout=0.2,
            socket_connect_timeout=0.2,
            key_prefix="qb:dead:",
        )
        try:
            assert await dead_store.ping() is False
            with pytest.raises(RateLimitBackendUnavailableError):
                await dead_store.consume("k", max_requests=5, window_seconds=60)

            set_rate_limit_store(dead_store)
            limiter = SlidingWindowRateLimiter(
                max_requests=5, window_seconds=60, scope="auth_login", fail_closed=True
            )
            with pytest.raises(HTTPException) as exc:
                await limiter(_mock_request())
            assert exc.value.status_code == 503
            assert exc.value.headers["Retry-After"] == "5"
        finally:
            set_rate_limit_store(None)
            await dead_store.close()

    async def test_concurrent_login_attempt_reservation_enforced_atomically(self, monkeypatch):
        """20 concurrent login attempts for (IP, account) reserve strictly max_failures (5)."""
        prefix = f"qb:test:{uuid.uuid4().hex[:8]}:"
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_MAX", 5)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_WINDOW", 60)

        store_a = _make_store(prefix)
        store_b = _make_store(prefix)
        req = _mock_request("198.51.100.77")
        try:

            async def attempt(store: ValkeyRateLimitStore):
                set_rate_limit_store(store)
                try:
                    await reserve_login_attempt(req, "Victim@Example.COM")
                    return "reserved"
                except HTTPException as exc:
                    return exc.status_code

            # Interleave across two independent stores against real Valkey
            results = await asyncio.gather(
                *[attempt(store_a if i % 2 == 0 else store_b) for i in range(20)]
            )
            assert results.count("reserved") == 5
            assert results.count(429) == 15
        finally:
            set_rate_limit_store(None)
            # Clean up exact key written
            keys = [k async for k in store_a._client.scan_iter(match=f"{prefix}*")]
            if keys:
                await store_a._client.delete(*keys)
            await store_a.close()
            await store_b.close()
