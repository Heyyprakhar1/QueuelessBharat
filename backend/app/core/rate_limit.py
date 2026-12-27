"""Shared sliding-window rate limiting with In-Memory and Valkey backends.

Architecture & Operational Guarantees:
--------------------------------------
1. RateLimitStore abstraction:
   - `InMemoryRateLimitStore`: explicit local development and unit testing backend with
     coroutine locking, sliding-window pruning, and a hard `max_keys` retention cap.
   - `ValkeyRateLimitStore`: shared atomic Redis/Valkey-compatible enforcement across
     independent backend workers using server-side `TIME` and single-round-trip Lua
     sorted-set scripts.

2. Atomicity & Bounded State:
   - Quota check, expired-event pruning, insertion, and TTL refresh happen inside one
     atomic Lua script (Valkey) or under one `asyncio.Lock` (in-memory).
   - Rejected requests NEVER append entries to the window (cannot extend blocks or
     inflate limiter memory unboundedly).
   - Every key receives a bounded TTL (`window_seconds + 1s`).

3. Explicit Failure Behavior:
   - Quota exhaustion always returns HTTP 429 with `Retry-After`.
   - Shared-store unavailability (connection, timeout, OOM, script failure) raises
     `RateLimitBackendUnavailableError`.
   - Sensitive authentication, registration, refresh, CSRF, and abuse-sensitive mutation
     endpoints (`fail_closed=True`) return HTTP 503 with `Retry-After`.
   - Read-only public monitoring endpoints (`fail_closed=False`, unless overridden by
     `RATE_LIMIT_FAIL_CLOSED_PUBLIC=True`) log a structured warning and fail open so
     transient cache restarts do not take down citizen queue monitors.

4. Privacy & Identity Normalization:
   - Trusted-proxy IP extraction (`resolve_client_ip`) walks `X-Forwarded-For` right-to-left
     only when `TRUST_PROXY_HEADERS=True` and the direct socket belongs to `TRUSTED_PROXIES`.
   - IPv4-mapped IPv6 addresses (`::ffff:192.0.2.1`) normalize to canonical IPv4 (`192.0.2.1`).
   - Account identifiers (e.g. login emails) are normalized and keyed via HMAC-SHA256 using
     a server-secret-derived key — plaintext PII is never stored in Valkey.
"""

import asyncio
import hashlib
import hmac
import ipaddress
import math
import secrets
import time
import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

import structlog
from fastapi import HTTPException, Request, status
from redis.asyncio import ConnectionPool, Redis
from redis.exceptions import RedisError

from app.core.config import Settings, get_settings

logger = structlog.get_logger("rate_limit")

_MAX_FORWARDED_HOPS = 32
_MAX_FAILED_LOGIN_RECORD_CAP = 50


class RateLimitBackendUnavailableError(RuntimeError):
    """Raised when the configured shared rate-limit backend cannot enforce a quota."""


@dataclass(frozen=True, slots=True)
class RateLimitResult:
    """Outcome of a sliding-window quota evaluation."""

    allowed: bool
    remaining: int
    retry_after: int
    reset_at: float
    limit: int


class RateLimitStore(Protocol):
    """Async storage contract for atomic sliding-window rate limiting."""

    async def consume(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> RateLimitResult: ...

    async def check(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> RateLimitResult: ...

    async def record_hit(
        self,
        key: str,
        window_seconds: int,
        *,
        max_entries: int = _MAX_FAILED_LOGIN_RECORD_CAP,
    ) -> None: ...

    async def reset(self, key: str) -> None: ...

    async def ping(self) -> bool: ...

    async def close(self) -> None: ...


# Lua Script 1: Atomic sliding-window consume using Valkey server TIME.
# KEYS[1] = rate limit key
# ARGV[1] = window_ms, ARGV[2] = max_requests, ARGV[3] = unique member suffix
# Returns: {allowed (1|0), remaining, retry_after_sec, reset_epoch_sec}
_LUA_SLIDING_CONSUME = """
local key = KEYS[1]
local window_ms = tonumber(ARGV[1])
local max_requests = tonumber(ARGV[2])
local member_suffix = ARGV[3]

local t = redis.call('TIME')
local now_ms = (tonumber(t[1]) * 1000) + math.floor(tonumber(t[2]) / 1000)
local cutoff_ms = now_ms - window_ms

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff_ms)
local count = redis.call('ZCARD', key)

if count >= max_requests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldest_ms = now_ms
  if oldest and #oldest >= 2 then
    oldest_ms = tonumber(oldest[2])
  end
  local retry_after_ms = (oldest_ms + window_ms) - now_ms
  if retry_after_ms < 1 then
    retry_after_ms = 1
  end
  local retry_after_sec = math.ceil(retry_after_ms / 1000)
  local reset_sec = math.ceil((oldest_ms + window_ms) / 1000)
  return {0, 0, retry_after_sec, reset_sec}
end

local member = tostring(now_ms) .. ':' .. member_suffix
redis.call('ZADD', key, now_ms, member)
redis.call('PEXPIRE', key, window_ms + 1000)

local remaining = max_requests - count - 1
local reset_sec = math.ceil((now_ms + window_ms) / 1000)
return {1, remaining, 0, reset_sec}
"""

# Lua Script 2: Read-only sliding-window check (does NOT add a hit on allowed or blocked).
_LUA_SLIDING_CHECK = """
local key = KEYS[1]
local window_ms = tonumber(ARGV[1])
local max_requests = tonumber(ARGV[2])

local t = redis.call('TIME')
local now_ms = (tonumber(t[1]) * 1000) + math.floor(tonumber(t[2]) / 1000)
local cutoff_ms = now_ms - window_ms

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff_ms)
local count = redis.call('ZCARD', key)

if count >= max_requests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldest_ms = now_ms
  if oldest and #oldest >= 2 then
    oldest_ms = tonumber(oldest[2])
  end
  local retry_after_ms = (oldest_ms + window_ms) - now_ms
  if retry_after_ms < 1 then
    retry_after_ms = 1
  end
  local retry_after_sec = math.ceil(retry_after_ms / 1000)
  local reset_sec = math.ceil((oldest_ms + window_ms) / 1000)
  return {0, 0, retry_after_sec, reset_sec}
end

local remaining = max_requests - count
local reset_sec = math.ceil((now_ms + window_ms) / 1000)
return {1, remaining, 0, reset_sec}
"""

# Lua Script 3: Atomic bounded hit recording (e.g. failed password login attempts).
_LUA_SLIDING_RECORD_HIT = """
local key = KEYS[1]
local window_ms = tonumber(ARGV[1])
local member_suffix = ARGV[2]
local max_entries = tonumber(ARGV[3])

local t = redis.call('TIME')
local now_ms = (tonumber(t[1]) * 1000) + math.floor(tonumber(t[2]) / 1000)
local cutoff_ms = now_ms - window_ms

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff_ms)
local member = tostring(now_ms) .. ':' .. member_suffix
redis.call('ZADD', key, now_ms, member)

local count = redis.call('ZCARD', key)
if count > max_entries then
  redis.call('ZREMRANGEBYRANK', key, 0, count - max_entries - 1)
end
redis.call('PEXPIRE', key, window_ms + 1000)
return 1
"""


class InMemoryRateLimitStore:
    """Process-local sliding-window store for explicit development and unit testing."""

    def __init__(self, max_keys: int = 10_000, key_prefix: str = "qb:rl:") -> None:
        self.max_keys = max_keys
        self.key_prefix = key_prefix
        self.records: dict[str, list[float]] = defaultdict(list)
        self._window_by_key: dict[str, int] = {}
        self._lock = asyncio.Lock()
        self._last_cleanup: float = 0.0

    def _full_key(self, key: str) -> str:
        return (
            f"{self.key_prefix}{key}"
            if self.key_prefix and not key.startswith(self.key_prefix)
            else key
        )

    def cleanup_expired_keys(
        self,
        now: float | None = None,
        *,
        default_window_seconds: int = 60,
    ) -> int:
        """Evicts keys whose timestamps are all older than their associated window."""
        curr_time = now if now is not None else time.monotonic()
        evicted = 0
        for key in list(self.records.keys()):
            window = self._window_by_key.get(key, default_window_seconds)
            cutoff = curr_time - window
            active = [t for t in self.records[key] if t > cutoff]
            if active:
                self.records[key] = active
            else:
                del self.records[key]
                self._window_by_key.pop(key, None)
                evicted += 1
        return evicted

    def _ensure_capacity_unlocked(self, full_key: str, now: float, window_seconds: int) -> None:
        if full_key in self.records:
            return
        if len(self.records) < self.max_keys:
            return
        self.cleanup_expired_keys(now, default_window_seconds=window_seconds)
        if len(self.records) >= self.max_keys:
            # Hard memory cap reached with all keys active -> fail safely instead of OOMing.
            raise RateLimitBackendUnavailableError("In-memory rate limiter capacity reached.")

    async def consume(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> RateLimitResult:
        full_key = self._full_key(key)
        now = time.monotonic()
        wall_now = time.time()
        cutoff = now - window_seconds

        async with self._lock:
            if now - self._last_cleanup >= 60.0:
                self.cleanup_expired_keys(now, default_window_seconds=window_seconds)
                self._last_cleanup = now

            existing = self.records.get(full_key)
            if existing is not None:
                active = [t for t in existing if t > cutoff]
                if active:
                    self.records[full_key] = active
                    self._window_by_key[full_key] = window_seconds
                else:
                    del self.records[full_key]
                    self._window_by_key.pop(full_key, None)
                    active = []
            else:
                active = []

            if len(active) >= max_requests:
                oldest = active[0]
                retry_after = max(1, math.ceil(window_seconds - (now - oldest)))
                return RateLimitResult(
                    allowed=False,
                    remaining=0,
                    retry_after=retry_after,
                    reset_at=wall_now + retry_after,
                    limit=max_requests,
                )

            if not active:
                self._ensure_capacity_unlocked(full_key, now, window_seconds)
            active.append(now)
            self.records[full_key] = active
            self._window_by_key[full_key] = window_seconds
            return RateLimitResult(
                allowed=True,
                remaining=max(0, max_requests - len(active)),
                retry_after=0,
                reset_at=wall_now + window_seconds,
                limit=max_requests,
            )

    async def check(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> RateLimitResult:
        full_key = self._full_key(key)
        now = time.monotonic()
        wall_now = time.time()
        cutoff = now - window_seconds

        async with self._lock:
            existing = self.records.get(full_key)
            if not existing:
                return RateLimitResult(
                    allowed=True,
                    remaining=max_requests,
                    retry_after=0,
                    reset_at=wall_now + window_seconds,
                    limit=max_requests,
                )
            active = [t for t in existing if t > cutoff]
            if not active:
                del self.records[full_key]
                self._window_by_key.pop(full_key, None)
                return RateLimitResult(
                    allowed=True,
                    remaining=max_requests,
                    retry_after=0,
                    reset_at=wall_now + window_seconds,
                    limit=max_requests,
                )
            self.records[full_key] = active
            if len(active) >= max_requests:
                retry_after = max(1, math.ceil(window_seconds - (now - active[0])))
                return RateLimitResult(
                    allowed=False,
                    remaining=0,
                    retry_after=retry_after,
                    reset_at=wall_now + retry_after,
                    limit=max_requests,
                )
            return RateLimitResult(
                allowed=True,
                remaining=max(0, max_requests - len(active)),
                retry_after=0,
                reset_at=wall_now + window_seconds,
                limit=max_requests,
            )

    async def record_hit(
        self,
        key: str,
        window_seconds: int,
        *,
        max_entries: int = _MAX_FAILED_LOGIN_RECORD_CAP,
    ) -> None:
        full_key = self._full_key(key)
        now = time.monotonic()
        cutoff = now - window_seconds

        async with self._lock:
            existing = self.records.get(full_key)
            active = [t for t in existing if t > cutoff] if existing else []
            if not active:
                self._ensure_capacity_unlocked(full_key, now, window_seconds)
            active.append(now)
            if len(active) > max_entries:
                active = active[-max_entries:]
            self.records[full_key] = active
            self._window_by_key[full_key] = window_seconds

    async def reset(self, key: str) -> None:
        full_key = self._full_key(key)
        async with self._lock:
            self.records.pop(full_key, None)
            self._window_by_key.pop(full_key, None)

    async def ping(self) -> bool:
        return True

    async def close(self) -> None:
        return None


class ValkeyRateLimitStore:
    """Shared atomic sliding-window store backed by Valkey (Redis-compatible)."""

    def __init__(
        self,
        url: str,
        *,
        socket_timeout: float = 0.5,
        socket_connect_timeout: float = 0.5,
        max_connections: int = 32,
        key_prefix: str = "qb:rl:",
    ) -> None:
        self.key_prefix = key_prefix
        self._pool = ConnectionPool.from_url(
            url,
            max_connections=max_connections,
            socket_timeout=socket_timeout,
            socket_connect_timeout=socket_connect_timeout,
            decode_responses=True,
        )
        self._client = Redis(connection_pool=self._pool)
        self._consume_script = self._client.register_script(_LUA_SLIDING_CONSUME)
        self._check_script = self._client.register_script(_LUA_SLIDING_CHECK)
        self._record_hit_script = self._client.register_script(_LUA_SLIDING_RECORD_HIT)

    def _full_key(self, key: str) -> str:
        return f"{self.key_prefix}{key}"

    async def consume(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> RateLimitResult:
        window_ms = window_seconds * 1000
        member_suffix = secrets.token_hex(8)
        try:
            raw = await self._consume_script(
                keys=[self._full_key(key)],
                args=[window_ms, max_requests, member_suffix],
            )
        except (RedisError, OSError, TimeoutError) as exc:
            raise RateLimitBackendUnavailableError(
                f"Shared rate-limit backend error: {type(exc).__name__}"
            ) from exc

        allowed = int(raw[0]) == 1
        return RateLimitResult(
            allowed=allowed,
            remaining=max(0, int(raw[1])),
            retry_after=max(0, int(raw[2])),
            reset_at=float(raw[3]),
            limit=max_requests,
        )

    async def check(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> RateLimitResult:
        window_ms = window_seconds * 1000
        try:
            raw = await self._check_script(
                keys=[self._full_key(key)],
                args=[window_ms, max_requests],
            )
        except (RedisError, OSError, TimeoutError) as exc:
            raise RateLimitBackendUnavailableError(
                f"Shared rate-limit backend error: {type(exc).__name__}"
            ) from exc

        allowed = int(raw[0]) == 1
        return RateLimitResult(
            allowed=allowed,
            remaining=max(0, int(raw[1])),
            retry_after=max(0, int(raw[2])),
            reset_at=float(raw[3]),
            limit=max_requests,
        )

    async def record_hit(
        self,
        key: str,
        window_seconds: int,
        *,
        max_entries: int = _MAX_FAILED_LOGIN_RECORD_CAP,
    ) -> None:
        window_ms = window_seconds * 1000
        member_suffix = secrets.token_hex(8)
        try:
            await self._record_hit_script(
                keys=[self._full_key(key)],
                args=[window_ms, member_suffix, max_entries],
            )
        except (RedisError, OSError, TimeoutError) as exc:
            raise RateLimitBackendUnavailableError(
                f"Shared rate-limit backend error: {type(exc).__name__}"
            ) from exc

    async def reset(self, key: str) -> None:
        try:
            await self._client.delete(self._full_key(key))
        except (RedisError, OSError, TimeoutError) as exc:
            raise RateLimitBackendUnavailableError(
                f"Shared rate-limit backend error: {type(exc).__name__}"
            ) from exc

    async def ping(self) -> bool:
        try:
            return bool(await self._client.ping())
        except (RedisError, OSError, TimeoutError):
            return False

    async def close(self) -> None:
        try:
            await self._client.aclose()
        finally:
            await self._pool.disconnect(inuse_connections=False)


# Process-level active store managed by application lifespan (or overridden explicitly in tests).
_active_store: RateLimitStore | None = None
# Bounded process-local emergency fallback store used ONLY for read-only polling scopes
# when the shared Valkey store is unavailable and RATE_LIMIT_FAIL_CLOSED_PUBLIC is False.
_fallback_store: InMemoryRateLimitStore | None = None


def get_fallback_rate_limit_store() -> InMemoryRateLimitStore:
    """Returns the bounded emergency fallback store for read-only polling outages."""
    global _fallback_store
    cfg = get_settings()
    if _fallback_store is None or _fallback_store.max_keys != cfg.RATE_LIMIT_FALLBACK_MAX_KEYS:
        _fallback_store = InMemoryRateLimitStore(
            max_keys=cfg.RATE_LIMIT_FALLBACK_MAX_KEYS,
            key_prefix="qb:fb:",
        )
    return _fallback_store


def reset_fallback_rate_limit_store() -> None:
    """Resets the emergency fallback store (used by unit tests for isolation)."""
    global _fallback_store
    _fallback_store = None


def build_rate_limit_store(settings: Settings | None = None) -> RateLimitStore:
    """Constructs the configured RateLimitStore without silent production fallback."""
    cfg = settings or get_settings()
    if cfg.RATE_LIMIT_BACKEND == "valkey":
        url = cfg.normalized_valkey_url
        if not url:
            raise ValueError("VALKEY_URL must be configured when RATE_LIMIT_BACKEND='valkey'.")
        return ValkeyRateLimitStore(
            url,
            socket_timeout=cfg.VALKEY_SOCKET_TIMEOUT_SECONDS,
            socket_connect_timeout=cfg.VALKEY_CONNECT_TIMEOUT_SECONDS,
            max_connections=cfg.VALKEY_MAX_CONNECTIONS,
            key_prefix=cfg.RATE_LIMIT_KEY_PREFIX,
        )
    return InMemoryRateLimitStore(
        max_keys=cfg.RATE_LIMIT_MEMORY_MAX_KEYS,
        key_prefix=cfg.RATE_LIMIT_KEY_PREFIX,
    )


def get_rate_limit_store() -> RateLimitStore:
    """Returns the active RateLimitStore, lazily initializing only for local in-memory mode."""
    global _active_store
    if _active_store is None:
        _active_store = build_rate_limit_store()
    return _active_store


def set_rate_limit_store(store: RateLimitStore | None) -> None:
    """Overrides the active RateLimitStore (used by lifespan and explicit test fixtures)."""
    global _active_store
    _active_store = store


async def init_rate_limit_store(settings: Settings | None = None) -> RateLimitStore:
    """Initializes the configured store at application startup."""
    cfg = settings or get_settings()
    store = build_rate_limit_store(cfg)
    set_rate_limit_store(store)
    if cfg.RATE_LIMIT_BACKEND == "valkey":
        ok = await store.ping()
        if not ok:
            logger.warning(
                "valkey_startup_ping_failed",
                backend=cfg.RATE_LIMIT_BACKEND,
                environment=cfg.ENVIRONMENT,
            )
    return store


async def close_rate_limit_store() -> None:
    """Gracefully closes and disconnects the active RateLimitStore."""
    global _active_store
    if _active_store is not None:
        store = _active_store
        _active_store = None
        await store.close()


# ---------------------------------------------------------------------------
# Identity normalization & privacy-conscious key builders
# ---------------------------------------------------------------------------


def _normalize_ip(ip_str: str) -> str | None:
    try:
        ip = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return str(ip)


def is_trusted_proxy(ip_str: str, trusted_proxies: Sequence[str]) -> bool:
    """Checks if an IP address belongs to the configured list of trusted proxies or CIDR blocks."""
    if not ip_str or ip_str == "unknown_client":
        return False
    try:
        ip = ipaddress.ip_address(ip_str.strip())
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
    except ValueError:
        return False

    for proxy_pattern in trusted_proxies:
        proxy_pattern = proxy_pattern.strip()
        if not proxy_pattern or proxy_pattern == "*":
            continue
        try:
            if "/" in proxy_pattern:
                network = ipaddress.ip_network(proxy_pattern, strict=False)
                if network.prefixlen == 0:
                    continue
                if ip in network:
                    return True
            else:
                proxy_ip = ipaddress.ip_address(proxy_pattern)
                if isinstance(proxy_ip, ipaddress.IPv6Address) and proxy_ip.ipv4_mapped:
                    proxy_ip = proxy_ip.ipv4_mapped
                if ip == proxy_ip:
                    return True
        except ValueError:
            continue
    return False


def resolve_client_ip(request: Request) -> str:
    """Resolves caller IP conservatively using right-to-left trusted-proxy walking.

    - Discards X-Forwarded-For unless TRUST_PROXY_HEADERS is True AND the direct
      connecting socket belongs to TRUSTED_PROXIES.
    - Walks multi-hop chains right-to-left, stripping known trusted proxies and
      stopping at the first untrusted client IP.
    - Normalizes IPv4, IPv6, and IPv4-mapped IPv6 (`::ffff:x.x.x.x`) consistently.
    - Falls back to direct socket IP on missing, empty, oversized, or malformed hops.
    """
    settings = get_settings()
    direct_ip_raw = request.client.host if request.client and request.client.host else ""
    direct_ip = _normalize_ip(direct_ip_raw) or "unknown_client"

    if not settings.TRUST_PROXY_HEADERS or not is_trusted_proxy(
        direct_ip, settings.TRUSTED_PROXIES
    ):
        return direct_ip

    raw_headers = request.headers.getlist("x-forwarded-for")
    if not raw_headers:
        return direct_ip

    hops: list[str] = []
    for header_val in raw_headers:
        hops.extend(part.strip() for part in header_val.split(","))

    if not hops or len(hops) > _MAX_FORWARDED_HOPS or any(part == "" for part in hops):
        return direct_ip

    last_trusted_hop: str | None = None
    for candidate in reversed(hops):
        normalized = _normalize_ip(candidate)
        if normalized is None:
            return direct_ip
        if is_trusted_proxy(normalized, settings.TRUSTED_PROXIES):
            last_trusted_hop = normalized
            continue
        return normalized

    return last_trusted_hop or direct_ip


def hash_account_identifier(identifier: str) -> str:
    """Normalizes and hashes an account identifier with an HMAC key derived from AUTH_SECRET_KEY.

    Prevents plaintext emails/usernames from being stored in Valkey keys or logs and
    bounds key length strictly to 32 lowercase hex characters.
    """
    settings = get_settings()
    normalized = (identifier or "").strip().lower()[:320]
    key = hashlib.sha256(b"qb-rl-acct-v1:" + settings.AUTH_SECRET_KEY.encode("utf-8")).digest()
    return hmac.new(key, normalized.encode("utf-8"), hashlib.sha256).hexdigest()[:32]


def _resolve_authenticated_user_id(request: Request) -> str | None:
    """Extracts a verified user UUID from Bearer JWT solely for per-user rate-limit bucketing.

    Never grants authorization — endpoint dependencies remain authoritative for auth/RBAC.
    Invalid, expired, or forged tokens return None so callers fall back to trusted IP.
    """
    auth_header = request.headers.get("authorization")
    if not auth_header or not auth_header.lower().startswith("bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    try:
        from app.core.security import decode_access_token

        payload = decode_access_token(token)
        sub = payload.get("sub")
        if not sub:
            return None
        return str(uuid.UUID(str(sub)))
    except Exception:
        return None


def _resolve_scope_limits(
    scope: str,
    default_max: int,
    default_window: int,
    settings: Settings,
) -> tuple[int, int]:
    mapping: dict[str, tuple[int, int]] = {
        "auth_login": (settings.RATE_LIMIT_LOGIN_MAX, settings.RATE_LIMIT_LOGIN_WINDOW),
        "auth_login_failure": (
            settings.RATE_LIMIT_LOGIN_FAILURE_MAX,
            settings.RATE_LIMIT_LOGIN_FAILURE_WINDOW,
        ),
        "auth_refresh": (settings.RATE_LIMIT_REFRESH_MAX, settings.RATE_LIMIT_REFRESH_WINDOW),
        "auth_csrf": (settings.RATE_LIMIT_CSRF_MAX, settings.RATE_LIMIT_CSRF_WINDOW),
        "auth_register": (settings.RATE_LIMIT_REGISTER_MAX, settings.RATE_LIMIT_REGISTER_WINDOW),
        "auth_logout": (settings.RATE_LIMIT_LOGOUT_MAX, settings.RATE_LIMIT_LOGOUT_WINDOW),
        "auth_google_config": (
            settings.RATE_LIMIT_GOOGLE_CONFIG_MAX,
            settings.RATE_LIMIT_GOOGLE_CONFIG_WINDOW,
        ),
        "auth_me": (settings.RATE_LIMIT_AUTH_ME_MAX, settings.RATE_LIMIT_AUTH_ME_WINDOW),
        "admin_read": (settings.RATE_LIMIT_ADMIN_READ_MAX, settings.RATE_LIMIT_ADMIN_READ_WINDOW),
        "admin_mutation": (
            settings.RATE_LIMIT_ADMIN_MUTATION_MAX,
            settings.RATE_LIMIT_ADMIN_MUTATION_WINDOW,
        ),
        "directory_public": (
            settings.RATE_LIMIT_DIRECTORY_PUBLIC_MAX,
            settings.RATE_LIMIT_DIRECTORY_PUBLIC_WINDOW,
        ),
        "directory_search": (
            settings.RATE_LIMIT_DIRECTORY_SEARCH_MAX,
            settings.RATE_LIMIT_DIRECTORY_SEARCH_WINDOW,
        ),
        "operator_read": (
            settings.RATE_LIMIT_OPERATOR_READ_MAX,
            settings.RATE_LIMIT_OPERATOR_READ_WINDOW,
        ),
        "operator_queue_mutation": (
            settings.RATE_LIMIT_OPERATOR_QUEUE_MUTATION_MAX,
            settings.RATE_LIMIT_OPERATOR_QUEUE_MUTATION_WINDOW,
        ),
        "operations_mutation": (
            settings.RATE_LIMIT_OPERATIONS_MUTATION_MAX,
            settings.RATE_LIMIT_OPERATIONS_MUTATION_WINDOW,
        ),
        "queue_checkin": (settings.RATE_LIMIT_CHECKIN_MAX, settings.RATE_LIMIT_CHECKIN_WINDOW),
        "queue_checkin_ip": (
            settings.RATE_LIMIT_CHECKIN_IP_MAX,
            settings.RATE_LIMIT_CHECKIN_IP_WINDOW,
        ),
        "poll_service": (
            settings.RATE_LIMIT_POLL_SERVICE_MAX,
            settings.RATE_LIMIT_POLL_SERVICE_WINDOW,
        ),
        "poll_session": (
            settings.RATE_LIMIT_POLL_SESSION_MAX,
            settings.RATE_LIMIT_POLL_SESSION_WINDOW,
        ),
        "poll_session_ip": (
            settings.RATE_LIMIT_POLL_SESSION_IP_MAX,
            settings.RATE_LIMIT_POLL_SESSION_IP_WINDOW,
        ),
        "visit_plan": (settings.RATE_LIMIT_VISIT_PLAN_MAX, settings.RATE_LIMIT_VISIT_PLAN_WINDOW),
        "observation": (
            settings.RATE_LIMIT_OBSERVATION_MAX,
            settings.RATE_LIMIT_OBSERVATION_WINDOW,
        ),
        "observation_ip": (
            settings.RATE_LIMIT_OBSERVATION_IP_MAX,
            settings.RATE_LIMIT_OBSERVATION_IP_WINDOW,
        ),
        "observation_service_user": (
            settings.RATE_LIMIT_OBSERVATION_SERVICE_USER_MAX,
            settings.RATE_LIMIT_OBSERVATION_SERVICE_USER_WINDOW,
        ),
        "observation_service": (
            settings.RATE_LIMIT_OBSERVATION_SERVICE_MAX,
            settings.RATE_LIMIT_OBSERVATION_SERVICE_WINDOW,
        ),
        "reports_read": (
            settings.RATE_LIMIT_REPORTS_READ_MAX,
            settings.RATE_LIMIT_REPORTS_READ_WINDOW,
        ),
        "reports_export": (
            settings.RATE_LIMIT_REPORTS_EXPORT_MAX,
            settings.RATE_LIMIT_REPORTS_EXPORT_WINDOW,
        ),
        "admin_analytics": (
            settings.RATE_LIMIT_ADMIN_ANALYTICS_MAX,
            settings.RATE_LIMIT_ADMIN_ANALYTICS_WINDOW,
        ),
        "display_board_ip": (
            settings.RATE_LIMIT_DISPLAY_IP_MAX,
            settings.RATE_LIMIT_DISPLAY_IP_WINDOW,
        ),
        "display_board_invalid_ip": (
            settings.RATE_LIMIT_DISPLAY_INVALID_IP_MAX,
            settings.RATE_LIMIT_DISPLAY_INVALID_IP_WINDOW,
        ),
        "display_board_token": (
            settings.RATE_LIMIT_DISPLAY_TOKEN_MAX,
            settings.RATE_LIMIT_DISPLAY_TOKEN_WINDOW,
        ),
    }
    return mapping.get(scope, (default_max, default_window))


# ---------------------------------------------------------------------------
# FastAPI dependency limiter & auth failure limiter helpers
# ---------------------------------------------------------------------------


class SlidingWindowRateLimiter:
    """FastAPI dependency enforcing atomic sliding-window quotas via a RateLimitStore."""

    def __init__(
        self,
        max_requests: int,
        window_seconds: int,
        scope: str = "default",
        *,
        fail_closed: bool = True,
        identity_mode: str = "ip",
        store: RateLimitStore | None = None,
    ) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.scope = scope
        self.fail_closed = fail_closed
        self.identity_mode = identity_mode  # "ip" or "user_or_ip"
        self._explicit_store = store

    def _store(self) -> RateLimitStore:
        return self._explicit_store if self._explicit_store is not None else get_rate_limit_store()

    @property
    def records(self) -> dict[str, list[float]]:
        """Exposes backing records dict when using an in-memory store (for unit tests)."""
        store = self._store()
        if isinstance(store, InMemoryRateLimitStore):
            return store.records
        return {}

    def cleanup_expired_keys(self, now: float | None = None) -> int:
        """Evicts expired keys when backed by InMemoryRateLimitStore."""
        store = self._store()
        if isinstance(store, InMemoryRateLimitStore):
            return store.cleanup_expired_keys(now=now, default_window_seconds=self.window_seconds)
        return 0

    def _get_client_key(self, request: Request) -> str:
        if self.identity_mode == "user_or_ip":
            user_id = _resolve_authenticated_user_id(request)
            if user_id:
                return f"{self.scope}:u:{user_id}"
        ip = resolve_client_ip(request)
        return f"{self.scope}:{ip}"

    def _effective_fail_closed(self, settings: Settings) -> bool:
        if self.fail_closed:
            return True
        return bool(settings.RATE_LIMIT_FAIL_CLOSED_PUBLIC)

    def _handle_backend_unavailable(
        self,
        settings: Settings,
        exc: RateLimitBackendUnavailableError,
    ) -> None:
        logger.error(
            "rate_limit_backend_unavailable",
            scope=self.scope,
            fail_mode="closed",
            error=str(exc),
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Rate limiting service temporarily unavailable. Please retry shortly.",
            headers={"Retry-After": "5"},
        ) from exc

    async def _enforce_key(
        self,
        client_key: str,
        settings: Settings,
    ) -> None:
        max_requests, window_seconds = _resolve_scope_limits(
            self.scope, self.max_requests, self.window_seconds, settings
        )
        store = self._store()

        try:
            result = await store.consume(client_key, max_requests, window_seconds)
        except RateLimitBackendUnavailableError as exc:
            if self._effective_fail_closed(settings):
                self._handle_backend_unavailable(settings, exc)
            # Bounded emergency local fallback for read-only polling scopes:
            # prevents unlimited database polling during transient Valkey outages.
            fallback_max = max(1, max_requests // 2)
            logger.warning(
                "rate_limit_backend_unavailable",
                scope=self.scope,
                fail_mode="degraded_bounded_fallback",
                fallback_max=fallback_max,
                error=str(exc),
            )
            fallback_store = get_fallback_rate_limit_store()
            try:
                result = await fallback_store.consume(client_key, fallback_max, window_seconds)
            except RateLimitBackendUnavailableError as fb_exc:
                self._handle_backend_unavailable(settings, fb_exc)

        if not result.allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"Rate limit exceeded for {self.scope}. "
                    f"Please retry in {result.retry_after} seconds."
                ),
                headers={"Retry-After": str(result.retry_after)},
            )

    async def __call__(self, request: Request) -> None:
        settings = get_settings()
        if not settings.RATE_LIMIT_ENABLED:
            return
        await self._enforce_key(self._get_client_key(request), settings)


async def enforce_authenticated_rate_limit(
    user_id: uuid.UUID,
    limiter: SlidingWindowRateLimiter,
) -> None:
    """Enforces a per-user quota ONLY after authoritative DB-backed session validation.

    Ensures invalid, expired, or revoked JWTs are rejected 401 before obtaining
    a per-user rate-limit bucket.
    """
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    key = f"{limiter.scope}:u:{user_id}"
    await limiter._enforce_key(key, settings)


async def enforce_scoped_rate_limit(
    bucket_suffix: str,
    limiter: SlidingWindowRateLimiter,
) -> None:
    """Enforces a custom scoped quota (e.g., per-service or per-(service, user))."""
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    key = f"{limiter.scope}:{bucket_suffix}"
    await limiter._enforce_key(key, settings)


async def enforce_best_effort_logout_rate_limit(request: Request) -> None:
    """Rate-limits logout attempts without EVER blocking session revocation on Valkey outage.

    Always falls back to the bounded process-local store if Valkey is unavailable — even
    when RATE_LIMIT_FAIL_CLOSED_PUBLIC=True — so users can revoke sessions cleanly.
    """
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    ip = resolve_client_ip(request)
    key = f"auth_logout:{ip}"
    max_requests, window_seconds = _resolve_scope_limits(
        "auth_logout",
        settings.RATE_LIMIT_LOGOUT_MAX,
        settings.RATE_LIMIT_LOGOUT_WINDOW,
        settings,
    )
    store = get_rate_limit_store()
    try:
        result = await store.consume(key, max_requests, window_seconds)
    except RateLimitBackendUnavailableError as exc:
        logger.warning(
            "rate_limit_backend_unavailable",
            scope="auth_logout",
            fail_mode="best_effort_local_fallback",
            error=str(exc),
        )
        fallback_store = get_fallback_rate_limit_store()
        try:
            result = await fallback_store.consume(key, max_requests, window_seconds)
        except RateLimitBackendUnavailableError:
            # Never block explicit logout/session revocation due to fallback saturation.
            return

    if not result.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Rate limit exceeded for auth_logout. "
                f"Please retry in {result.retry_after} seconds."
            ),
            headers={"Retry-After": str(result.retry_after)},
        )


def _login_failure_key(request: Request, account_identifier: str) -> str:
    ip = resolve_client_ip(request)
    acct_hash = hash_account_identifier(account_identifier)
    return f"auth_login_failure:{ip}:{acct_hash}"


async def reserve_login_attempt(request: Request, account_identifier: str) -> None:
    """Atomically reserves a password-login attempt slot BEFORE bcrypt verification.

    Eliminates concurrent pre-auth TOCTOU races where simultaneous requests all pass
    a read-only failure check before any failure is recorded. Call `clear_login_failures`
    on successful authentication to reset the `(trusted IP, HMAC(account))` bucket.
    Fail-closed on shared-store outage; returns uniform HTTP 429 for both existing and
    nonexistent accounts.
    """
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    key = _login_failure_key(request, account_identifier)
    store = get_rate_limit_store()
    try:
        result = await store.consume(
            key,
            settings.RATE_LIMIT_LOGIN_FAILURE_MAX,
            settings.RATE_LIMIT_LOGIN_FAILURE_WINDOW,
        )
    except RateLimitBackendUnavailableError as exc:
        logger.error(
            "rate_limit_backend_unavailable",
            scope="auth_login_failure",
            fail_mode="closed",
            error=str(exc),
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication rate limiting temporarily unavailable. Please retry shortly.",
            headers={"Retry-After": "5"},
        ) from exc

    if not result.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Too many failed sign-in attempts. Please retry in {result.retry_after} seconds."
            ),
            headers={"Retry-After": str(result.retry_after)},
        )


async def check_login_failure_limit(request: Request, account_identifier: str) -> None:
    """Checks repeated failed password login quota (IP + hashed account) before bcrypt.

    Fail-closed on shared-store outage; returns uniform HTTP 429 for both existing and
    nonexistent account identifiers to resist enumeration and CPU DoS.
    """
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    key = _login_failure_key(request, account_identifier)
    store = get_rate_limit_store()
    try:
        result = await store.check(
            key,
            settings.RATE_LIMIT_LOGIN_FAILURE_MAX,
            settings.RATE_LIMIT_LOGIN_FAILURE_WINDOW,
        )
    except RateLimitBackendUnavailableError as exc:
        logger.error(
            "rate_limit_backend_unavailable",
            scope="auth_login_failure",
            fail_mode="closed",
            error=str(exc),
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication rate limiting temporarily unavailable. Please retry shortly.",
            headers={"Retry-After": "5"},
        ) from exc

    if not result.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Too many failed sign-in attempts. Please retry in {result.retry_after} seconds."
            ),
            headers={"Retry-After": str(result.retry_after)},
        )


async def record_login_failure(request: Request, account_identifier: str) -> None:
    """Records a failed password login attempt against `(trusted IP, HMAC(account))`."""
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    key = _login_failure_key(request, account_identifier)
    store = get_rate_limit_store()
    try:
        await store.record_hit(key, settings.RATE_LIMIT_LOGIN_FAILURE_WINDOW)
    except RateLimitBackendUnavailableError as exc:
        logger.error(
            "rate_limit_backend_unavailable",
            scope="auth_login_failure_record",
            fail_mode="closed",
            error=str(exc),
        )


async def clear_login_failures(request: Request, account_identifier: str) -> None:
    """Clears the failed login counter for `(trusted IP, HMAC(account))` upon success."""
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    key = _login_failure_key(request, account_identifier)
    store = get_rate_limit_store()
    try:
        await store.reset(key)
    except RateLimitBackendUnavailableError as exc:
        logger.warning(
            "rate_limit_backend_unavailable",
            scope="auth_login_failure_reset",
            error=str(exc),
        )


# ---------------------------------------------------------------------------
# Preconfigured endpoint rate limiters
# ---------------------------------------------------------------------------

# Fail-closed sensitive authentication & mutation endpoints
rate_limit_auth_login = SlidingWindowRateLimiter(
    max_requests=10, window_seconds=60, scope="auth_login", fail_closed=True
)
rate_limit_auth_refresh = SlidingWindowRateLimiter(
    max_requests=30, window_seconds=60, scope="auth_refresh", fail_closed=True
)
rate_limit_auth_csrf = SlidingWindowRateLimiter(
    max_requests=60, window_seconds=60, scope="auth_csrf", fail_closed=True
)
rate_limit_auth_register = SlidingWindowRateLimiter(
    max_requests=5, window_seconds=900, scope="auth_register", fail_closed=True
)
rate_limit_queue_checkin = SlidingWindowRateLimiter(
    max_requests=20,
    window_seconds=60,
    scope="queue_checkin",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_queue_checkin_ip = SlidingWindowRateLimiter(
    max_requests=100, window_seconds=60, scope="queue_checkin_ip", fail_closed=True
)
rate_limit_observation = SlidingWindowRateLimiter(
    max_requests=10,
    window_seconds=60,
    scope="observation",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_observation_ip = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="observation_ip",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_observation_service_user = SlidingWindowRateLimiter(
    max_requests=3,
    window_seconds=300,
    scope="observation_service_user",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_observation_service = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="observation_service",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_operations_mutation = SlidingWindowRateLimiter(
    max_requests=60,
    window_seconds=60,
    scope="operations_mutation",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_operator_queue_mutation = SlidingWindowRateLimiter(
    max_requests=120,
    window_seconds=60,
    scope="operator_queue_mutation",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_operator_read = SlidingWindowRateLimiter(
    max_requests=120,
    window_seconds=60,
    scope="operator_read",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_admin_mutation = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="admin_mutation",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_admin_read = SlidingWindowRateLimiter(
    max_requests=60,
    window_seconds=60,
    scope="admin_read",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_auth_me = SlidingWindowRateLimiter(
    max_requests=60,
    window_seconds=60,
    scope="auth_me",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_auth_google_config = SlidingWindowRateLimiter(
    max_requests=60,
    window_seconds=60,
    scope="auth_google_config",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_directory_public = SlidingWindowRateLimiter(
    max_requests=120,
    window_seconds=60,
    scope="directory_public",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_directory_search = SlidingWindowRateLimiter(
    max_requests=60,
    window_seconds=60,
    scope="directory_search",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_reports_read = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="reports_read",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_reports_export = SlidingWindowRateLimiter(
    max_requests=10,
    window_seconds=60,
    scope="reports_export",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_admin_analytics = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="admin_analytics",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_display_board_ip = SlidingWindowRateLimiter(
    max_requests=240,
    window_seconds=60,
    scope="display_board_ip",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_display_board_invalid_ip = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="display_board_invalid_ip",
    fail_closed=True,
    identity_mode="ip",
)
rate_limit_display_board_token = SlidingWindowRateLimiter(
    max_requests=30,
    window_seconds=60,
    scope="display_board_token",
    fail_closed=True,
    identity_mode="ip",
)


async def enforce_display_board_rate_limit(
    request: Request,
    token_hash_prefix: str | None,
) -> None:
    """Enforces dedicated fail-closed per-IP and per-credential Valkey rate limits.

    - Shared waiting-room NAT allowance: per-IP quota (default 240/60s) supports 10
      simultaneous screens polling every 5s (120/min steady state) with 2x headroom.
    - Per-credential quota (default 30/60s) keyed strictly by SHA-256 hash prefix
      (never plaintext tokens stored in Valkey).
    - Separate tighter invalid-credential IP bucket (`display_board_invalid_ip`,
      default 30/60s) protects against malformed or brute-force probing without
      disrupting valid screens behind the same NAT.
    - Always fails closed (HTTP 503 with Retry-After) when Valkey is unavailable.
    """
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    ip = resolve_client_ip(request)
    # L-08: Malformed/missing tokens consume ONLY the tighter invalid-IP bucket so invalid
    # probing never exhausts valid waiting-room screens' shared NAT `display_board_ip` budget.
    if not token_hash_prefix:
        await rate_limit_display_board_invalid_ip._enforce_key(
            f"display_board_invalid_ip:{ip}", settings
        )
        return
    await rate_limit_display_board_ip._enforce_key(f"display_board_ip:{ip}", settings)
    await rate_limit_display_board_token._enforce_key(
        f"display_board_token:{token_hash_prefix}", settings
    )


async def enforce_display_invalid_credential_rate_limit(request: Request) -> None:
    """Consumes the tighter invalid-credential per-IP bucket on failed token lookups."""
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    ip = resolve_client_ip(request)
    await rate_limit_display_board_invalid_ip._enforce_key(
        f"display_board_invalid_ip:{ip}", settings
    )


# Public & personalized read-only polling endpoints:
# use bounded local fallback limiter on transient Valkey outage unless
# RATE_LIMIT_FAIL_CLOSED_PUBLIC=True (never unlimited DB polling).
rate_limit_poll_service = SlidingWindowRateLimiter(
    max_requests=120,
    window_seconds=60,
    scope="poll_service",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_poll_session = SlidingWindowRateLimiter(
    max_requests=60,
    window_seconds=60,
    scope="poll_session",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_poll_session_ip = SlidingWindowRateLimiter(
    max_requests=300,
    window_seconds=60,
    scope="poll_session_ip",
    fail_closed=False,
    identity_mode="ip",
)
rate_limit_visit_plan = SlidingWindowRateLimiter(
    max_requests=120,
    window_seconds=60,
    scope="visit_plan",
    fail_closed=False,
    identity_mode="ip",
)
