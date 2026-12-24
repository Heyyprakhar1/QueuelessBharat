"""Unit tests for RateLimitStore, InMemoryRateLimitStore, failure policies, and identity."""

import asyncio
import time
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.core.config import get_settings
from app.core.rate_limit import (
    InMemoryRateLimitStore,
    RateLimitBackendUnavailableError,
    SlidingWindowRateLimiter,
    check_login_failure_limit,
    clear_login_failures,
    hash_account_identifier,
    record_login_failure,
    reserve_login_attempt,
    reset_fallback_rate_limit_store,
    set_rate_limit_store,
)
from app.core.security import create_access_token


def make_mock_request(
    client_ip: str = "192.168.1.100",
    headers: list[tuple[bytes, bytes]] | None = None,
    path: str = "/api/v1/auth/login",
    method: str = "POST",
) -> Request:
    """Creates a mock Starlette request object."""
    scope = {
        "type": "http",
        "method": method,
        "path": path,
        "headers": headers or [],
        "client": (client_ip, 12345),
    }
    return Request(scope)


def _enable_rl(monkeypatch: pytest.MonkeyPatch, store: InMemoryRateLimitStore | None = None):
    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    active = store or InMemoryRateLimitStore(max_keys=settings.RATE_LIMIT_MEMORY_MAX_KEYS)
    set_rate_limit_store(active)
    return active


class TestRateLimiter:
    """Verifies sliding-window rate limiting semantics and client identity hardening."""

    async def test_requests_within_limit_pass(self, monkeypatch):
        """Requests under max_requests execute without raising 429."""
        store = _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=3, window_seconds=10, scope="test_pass")
        req = make_mock_request()

        await limiter(req)
        await limiter(req)
        await limiter(req)
        full_key = store._full_key(limiter._get_client_key(req))
        assert len(limiter.records[full_key]) == 3

    async def test_requests_exceeding_limit_raise_429_without_growing_state(self, monkeypatch):
        """Requests exceeding max_requests raise HTTP 429 with Retry-After and do not grow state."""
        store = _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60, scope="test_block")
        req = make_mock_request()

        await limiter(req)
        await limiter(req)

        for _ in range(5):
            with pytest.raises(HTTPException) as exc_info:
                await limiter(req)
            assert exc_info.value.status_code == 429
            assert "Rate limit exceeded" in exc_info.value.detail
            retry_after = int(exc_info.value.headers["Retry-After"])
            assert 1 <= retry_after <= 60

        full_key = store._full_key(limiter._get_client_key(req))
        # Rejected requests must never append entries to the window.
        assert len(limiter.records[full_key]) == 2

    async def test_different_clients_tracked_independently(self, monkeypatch):
        """Client A reaching limit does not block Client B."""
        _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=1, window_seconds=60, scope="test_isolated")
        req_a = make_mock_request("10.0.0.1")
        req_b = make_mock_request("10.0.0.2")

        await limiter(req_a)
        with pytest.raises(HTTPException):
            await limiter(req_a)

        await limiter(req_b)

    async def test_ipv4_mapped_ipv6_normalized_to_canonical_ipv4(self, monkeypatch):
        """`::ffff:203.0.113.10` and `203.0.113.10` must share one bucket."""
        _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=1, window_seconds=60, scope="test_v6map")

        req_v4 = make_mock_request("203.0.113.10")
        req_v6_mapped = make_mock_request("::ffff:203.0.113.10")
        assert limiter._get_client_key(req_v4) == limiter._get_client_key(req_v6_mapped)

        await limiter(req_v4)
        with pytest.raises(HTTPException) as exc_info:
            await limiter(req_v6_mapped)
        assert exc_info.value.status_code == 429

    async def test_forwarded_for_ignored_when_proxy_headers_untrusted(self, monkeypatch):
        """When TRUST_PROXY_HEADERS is False, spoofed X-Forwarded-For is ignored."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", False)

        limiter = SlidingWindowRateLimiter(
            max_requests=2, window_seconds=60, scope="test_spoof_off"
        )
        req1 = make_mock_request("192.168.1.50", headers=[(b"x-forwarded-for", b"203.0.113.1")])
        req2 = make_mock_request("192.168.1.50", headers=[(b"x-forwarded-for", b"203.0.113.2")])
        req3 = make_mock_request("192.168.1.50", headers=[(b"x-forwarded-for", b"203.0.113.3")])

        await limiter(req1)
        await limiter(req2)
        with pytest.raises(HTTPException) as exc_info:
            await limiter(req3)
        assert exc_info.value.status_code == 429

    async def test_forwarded_for_ignored_from_untrusted_proxy_socket(self, monkeypatch):
        """When socket is NOT in TRUSTED_PROXIES, X-Forwarded-For is ignored."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
        monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["127.0.0.1", "10.0.0.0/8"])

        limiter = SlidingWindowRateLimiter(
            max_requests=1, window_seconds=60, scope="test_untrusted_socket"
        )
        req_untrusted = make_mock_request(
            "198.51.100.99", headers=[(b"x-forwarded-for", b"1.1.1.1")]
        )
        assert limiter._get_client_key(req_untrusted) == "test_untrusted_socket:198.51.100.99"

    async def test_forwarded_for_honored_from_trusted_proxy_socket(self, monkeypatch):
        """When socket is trusted proxy, client IP is extracted right-to-left."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
        monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["127.0.0.1", "10.0.0.0/8"])

        limiter = SlidingWindowRateLimiter(
            max_requests=1, window_seconds=60, scope="test_trusted_socket"
        )
        req_trusted = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"203.0.113.195, 10.0.0.1")]
        )
        assert limiter._get_client_key(req_trusted) == "test_trusted_socket:203.0.113.195"

    async def test_malformed_forwarded_for_falls_back_to_socket_ip(self, monkeypatch):
        """Malformed X-Forwarded-For falls back to direct socket IP."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
        monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["127.0.0.1"])

        limiter = SlidingWindowRateLimiter(
            max_requests=1, window_seconds=60, scope="test_malformed"
        )
        req_bad = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"not-a-valid-ip-address; DROP TABLE;")]
        )
        assert limiter._get_client_key(req_bad) == "test_malformed:127.0.0.1"

    async def test_polling_rate_limiters_block_excessive_polls(self, monkeypatch):
        """Verifies poll_service scope enforces configured limits."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SERVICE_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SERVICE_WINDOW", 60)

        limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60, scope="poll_service")
        req = make_mock_request()
        await limiter(req)
        await limiter(req)
        with pytest.raises(HTTPException) as exc_info:
            await limiter(req)
        assert exc_info.value.status_code == 429
        assert "poll_service" in exc_info.value.detail

    async def test_visit_plan_rate_limiter_blocks_excessive_requests(self, monkeypatch):
        """Verifies visit_plan scope enforces configured rate limits."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_VISIT_PLAN_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_VISIT_PLAN_WINDOW", 60)

        limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60, scope="visit_plan")
        req = make_mock_request()
        await limiter(req)
        await limiter(req)
        with pytest.raises(HTTPException) as exc_info:
            await limiter(req)
        assert exc_info.value.status_code == 429
        assert "visit_plan" in exc_info.value.detail

    async def test_observation_rate_limiter_blocks_excessive_submissions(self, monkeypatch):
        """Verifies observation scope enforces configured rate limits."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_OBSERVATION_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_OBSERVATION_WINDOW", 60)

        limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60, scope="observation")
        req = make_mock_request()
        await limiter(req)
        await limiter(req)
        with pytest.raises(HTTPException) as exc_info:
            await limiter(req)
        assert exc_info.value.status_code == 429
        assert "observation" in exc_info.value.detail

    async def test_expired_keys_are_evicted_from_records(self, monkeypatch):
        """Verifies cleanup_expired_keys removes stale client entries."""
        store = _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=10, scope="test_evict")
        store.records["qb:rl:test_evict:old_client_1"] = [100.0, 102.0]
        store.records["qb:rl:test_evict:old_client_2"] = [104.0]
        store.records["qb:rl:test_evict:active_client"] = [200.0]

        evicted = limiter.cleanup_expired_keys(now=205.0)
        assert evicted == 2
        assert "qb:rl:test_evict:old_client_1" not in store.records
        assert "qb:rl:test_evict:old_client_2" not in store.records
        assert "qb:rl:test_evict:active_client" in store.records

    async def test_in_memory_max_keys_cap_fails_safely(self, monkeypatch):
        """In-memory store refuses unbounded key growth once max_keys active entries exist."""
        store = InMemoryRateLimitStore(max_keys=10)
        _enable_rl(monkeypatch, store=store)
        limiter = SlidingWindowRateLimiter(
            max_requests=5, window_seconds=60, scope="test_cap", fail_closed=True
        )
        for i in range(10):
            await limiter(make_mock_request(f"10.1.0.{i + 1}"))

        with pytest.raises(HTTPException) as exc_info:
            await limiter(make_mock_request("10.1.0.99"))
        assert exc_info.value.status_code == 503
        assert len(store.records) == 10

    async def test_forged_leftmost_forwarded_for_does_not_spoof_client_identity(self, monkeypatch):
        """Client behind trusted proxy cannot spoof IP by prepending forged X-Forwarded-For."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
        monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["127.0.0.1", "10.0.0.0/8"])

        limiter = SlidingWindowRateLimiter(
            max_requests=2, window_seconds=60, scope="test_xff_spoof"
        )
        req1 = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"1.1.1.1, 198.51.100.42, 10.0.0.5")]
        )
        req2 = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"8.8.8.8, 198.51.100.42, 10.0.0.9")]
        )
        req3 = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"9.9.9.9, 198.51.100.42, 10.0.0.2")]
        )

        assert limiter._get_client_key(req1) == "test_xff_spoof:198.51.100.42"
        await limiter(req1)
        await limiter(req2)
        with pytest.raises(HTTPException) as exc:
            await limiter(req3)
        assert exc.value.status_code == 429

    async def test_multiple_xff_headers_and_malformed_chains(self, monkeypatch):
        """Duplicate headers, trailing commas, bad hops, and excessive chains fail safely."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
        monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["127.0.0.1", "10.0.0.0/8"])

        limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=60, scope="test_chains")

        req_multi = make_mock_request(
            "127.0.0.1",
            headers=[
                (b"x-forwarded-for", b"4.4.4.4"),
                (b"x-forwarded-for", b"203.0.113.88, 10.0.0.3"),
            ],
        )
        assert limiter._get_client_key(req_multi) == "test_chains:203.0.113.88"

        req_trailing = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"203.0.113.88, ")]
        )
        assert limiter._get_client_key(req_trailing) == "test_chains:127.0.0.1"

        req_bad = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"203.0.113.88, unknown")]
        )
        assert limiter._get_client_key(req_bad) == "test_chains:127.0.0.1"

        excessive = ", ".join(["203.0.113.10"] * 35)
        req_excessive = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", excessive.encode("ascii"))]
        )
        assert limiter._get_client_key(req_excessive) == "test_chains:127.0.0.1"

        req_all_trusted = make_mock_request(
            "127.0.0.1", headers=[(b"x-forwarded-for", b"10.0.0.4, 10.0.0.1")]
        )
        assert limiter._get_client_key(req_all_trusted) == "test_chains:10.0.0.4"

    async def test_fail_closed_vs_bounded_fallback_on_backend_unavailable(self, monkeypatch):
        """Sensitive endpoints return 503; polling endpoints use bounded emergency fallback."""
        reset_fallback_rate_limit_store()
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_FAIL_CLOSED_PUBLIC", False)
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SERVICE_MAX", 4)
        monkeypatch.setattr(settings, "RATE_LIMIT_FALLBACK_MAX_KEYS", 100)

        broken_store = AsyncMock()
        broken_store.consume.side_effect = RateLimitBackendUnavailableError("timeout")
        broken_store.check.side_effect = RateLimitBackendUnavailableError("timeout")
        set_rate_limit_store(broken_store)

        strict_limiter = SlidingWindowRateLimiter(
            max_requests=10, window_seconds=60, scope="auth_login", fail_closed=True
        )
        public_limiter = SlidingWindowRateLimiter(
            max_requests=4, window_seconds=60, scope="poll_service", fail_closed=False
        )
        req = make_mock_request()

        # Fail-closed sensitive endpoint -> 503 with Retry-After
        with pytest.raises(HTTPException) as exc_info:
            await strict_limiter(req)
        assert exc_info.value.status_code == 503
        assert exc_info.value.headers["Retry-After"] == "5"

        # Fail-closed login failure check & atomic reservation -> 503
        with pytest.raises(HTTPException) as exc_fail:
            await check_login_failure_limit(req, "user@example.com")
        assert exc_fail.value.status_code == 503
        with pytest.raises(HTTPException) as exc_res:
            await reserve_login_attempt(req, "user@example.com")
        assert exc_res.value.status_code == 503

        # Public read monitor -> bounded fallback allows max_requests // 2 (=2), then 429!
        await public_limiter(req)
        await public_limiter(req)
        with pytest.raises(HTTPException) as exc_fb_429:
            await public_limiter(req)
        assert exc_fb_429.value.status_code == 429
        assert int(exc_fb_429.value.headers["Retry-After"]) >= 1

        # Opt-in fail-closed public override -> 503
        monkeypatch.setattr(settings, "RATE_LIMIT_FAIL_CLOSED_PUBLIC", True)
        with pytest.raises(HTTPException) as exc_pub:
            await public_limiter(req)
        assert exc_pub.value.status_code == 503
        reset_fallback_rate_limit_store()

    async def test_concurrent_reserve_login_attempt_prevents_toctou_bypass(self, monkeypatch):
        """20 concurrent login attempts allow strictly max_failures (5) reservations."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_MAX", 5)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_WINDOW", 60)
        req = make_mock_request("203.0.113.44")

        async def attempt():
            try:
                await reserve_login_attempt(req, "concurrent@example.com")
                return "ok"
            except HTTPException as exc:
                return exc.status_code

        results = await asyncio.gather(*[attempt() for _ in range(20)])
        assert results.count("ok") == 5
        assert results.count(429) == 15

    async def test_account_identifier_hashing_and_login_failure_isolation(self, monkeypatch):
        """Account identifiers are normalized, HMAC-hashed (no plaintext PII), and scoped by IP."""
        store = _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_FAILURE_WINDOW", 60)

        h1 = hash_account_identifier("  User@Example.COM ")
        h2 = hash_account_identifier("user@example.com")
        assert h1 == h2
        assert len(h1) == 32
        assert "user" not in h1 and "example" not in h1

        req_ip1 = make_mock_request("203.0.113.10")
        req_ip2 = make_mock_request("203.0.113.20")

        await record_login_failure(req_ip1, "User@Example.COM")
        await record_login_failure(req_ip1, "user@example.com")

        # Keys in store must NOT contain plaintext email
        assert all("user@example.com" not in k.lower() for k in store.records)

        # Same IP + account is now blocked with 429
        with pytest.raises(HTTPException) as exc:
            await check_login_failure_limit(req_ip1, "user@example.com")
        assert exc.value.status_code == 429

        # Different IP for same account is NOT locked out (prevents DoS lockout attacks)
        await check_login_failure_limit(req_ip2, "user@example.com")

        # Reset clears counter for IP1
        await clear_login_failures(req_ip1, "user@example.com")
        await check_login_failure_limit(req_ip1, "user@example.com")

    async def test_user_or_ip_mode_separates_users_behind_shared_nat(self, monkeypatch):
        """Authenticated users behind the same facility IP get distinct buckets."""
        _enable_rl(monkeypatch)
        settings = get_settings()
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SESSION_MAX", 1)
        monkeypatch.setattr(settings, "RATE_LIMIT_POLL_SESSION_WINDOW", 60)
        limiter = SlidingWindowRateLimiter(
            max_requests=1,
            window_seconds=60,
            scope="poll_session",
            identity_mode="user_or_ip",
            fail_closed=False,
        )
        tok_a = create_access_token("11111111-1111-1111-1111-111111111111", "CITIZEN")
        tok_b = create_access_token("22222222-2222-2222-2222-222222222222", "CITIZEN")

        req_a = make_mock_request(
            "203.0.113.77", headers=[(b"authorization", f"Bearer {tok_a}".encode())]
        )
        req_b = make_mock_request(
            "203.0.113.77", headers=[(b"authorization", f"Bearer {tok_b}".encode())]
        )
        req_forged = make_mock_request(
            "203.0.113.77", headers=[(b"authorization", b"Bearer forged.invalid.jwt")]
        )

        await limiter(req_a)
        with pytest.raises(HTTPException):
            await limiter(req_a)

        # User B on the exact same shared IP is unaffected
        await limiter(req_b)

        # Forged JWT falls back to IP (cannot evade rate limits by rotating junk tokens)
        assert limiter._get_client_key(req_forged) == "poll_session:203.0.113.77"

    async def test_concurrent_in_memory_requests_cannot_exceed_quota(self, monkeypatch):
        """Concurrent bursts under InMemoryRateLimitStore allow strictly max_requests."""
        _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=60, scope="test_conc")
        req = make_mock_request("10.2.0.1")

        async def attempt():
            try:
                await limiter(req)
                return "ok"
            except HTTPException as exc:
                return exc.status_code

        results = await asyncio.gather(*[attempt() for _ in range(25)])
        assert results.count("ok") == 5
        assert results.count(429) == 20

    async def test_window_expiration_allows_new_requests(self, monkeypatch):
        """Once timestamps age past window_seconds, requests pass again."""
        _enable_rl(monkeypatch)
        limiter = SlidingWindowRateLimiter(max_requests=1, window_seconds=1, scope="test_expire")
        req = make_mock_request("10.3.0.1")

        await limiter(req)
        with pytest.raises(HTTPException):
            await limiter(req)

        time.sleep(1.05)
        await limiter(req)
