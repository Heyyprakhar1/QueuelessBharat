"""Google OpenID Connect identity token verification module."""

import asyncio
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any

import requests
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import get_settings
from app.core.logging import get_logger, sanitize_sensitive_text
from app.domain.exceptions import DomainError

logger = get_logger("google_auth")

_MAX_CONCURRENT_GOOGLE_VERIFICATIONS = 16
_MAX_PENDING_GOOGLE_VERIFICATIONS: int | None = None

_STATE_LOCK = threading.Lock()
_ACTIVE_VERIFICATIONS = 0
_PENDING_WAITERS: list[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = []
_VERIFICATION_EXECUTOR: ThreadPoolExecutor | None = None


def _get_verification_executor() -> ThreadPoolExecutor:
    """Returns a dedicated bounded executor for blocking Google OIDC calls."""
    global _VERIFICATION_EXECUTOR
    desired_workers = max(1, _MAX_CONCURRENT_GOOGLE_VERIFICATIONS)
    with _STATE_LOCK:
        if _VERIFICATION_EXECUTOR is None:
            _VERIFICATION_EXECUTOR = ThreadPoolExecutor(
                max_workers=desired_workers,
                thread_name_prefix="google-oidc",
            )
        return _VERIFICATION_EXECUTOR


def _wake_waiters_locked() -> None:
    """Notifies waiting callers when a worker slot becomes available (caller holds _STATE_LOCK)."""
    active_waiters: list[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = []
    for wait_loop, wait_event in _PENDING_WAITERS:
        if wait_loop.is_closed():
            continue
        active_waiters.append((wait_loop, wait_event))
        try:
            wait_loop.call_soon_threadsafe(wait_event.set)
        except RuntimeError:
            continue
    _PENDING_WAITERS[:] = active_waiters


async def _acquire_verification_slot(deadline: float) -> None:
    """Reserves a worker capacity slot with bounded waiters or fails closed when saturated."""
    global _ACTIVE_VERIFICATIONS
    loop = asyncio.get_running_loop()

    while True:
        max_concurrent = max(1, _MAX_CONCURRENT_GOOGLE_VERIFICATIONS)
        max_pending = (
            max(0, _MAX_PENDING_GOOGLE_VERIFICATIONS)
            if _MAX_PENDING_GOOGLE_VERIFICATIONS is not None
            else max_concurrent
        )
        with _STATE_LOCK:
            if _ACTIVE_VERIFICATIONS < max_concurrent:
                _ACTIVE_VERIFICATIONS += 1
                return
            if len(_PENDING_WAITERS) >= max_pending:
                logger.warning(
                    "google_token_verification_capacity_saturated",
                    active_verifications=_ACTIVE_VERIFICATIONS,
                    pending_verifications=len(_PENDING_WAITERS),
                    max_concurrent=max_concurrent,
                )
                raise DomainError("Failed to verify Google token due to network/provider error.")
            wait_event = asyncio.Event()
            waiter_entry = (loop, wait_event)
            _PENDING_WAITERS.append(waiter_entry)

        remaining = deadline - time.monotonic()
        if remaining <= 0:
            with _STATE_LOCK:
                if waiter_entry in _PENDING_WAITERS:
                    _PENDING_WAITERS.remove(waiter_entry)
            raise TimeoutError

        try:
            await asyncio.wait_for(wait_event.wait(), timeout=remaining)
        finally:
            with _STATE_LOCK:
                if waiter_entry in _PENDING_WAITERS:
                    _PENDING_WAITERS.remove(waiter_entry)


class _BoundedGoogleRequest(google_requests.Request):
    """Per-call Google HTTP request adapter enforcing strict upstream timeout bounds."""

    def __init__(self, session: requests.Session, timeout_seconds: float) -> None:
        super().__init__(session=session)
        self._timeout_seconds = timeout_seconds

    def __call__(
        self,
        url: str,
        method: str = "GET",
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
        timeout: float | None = None,
        **kwargs: Any,
    ) -> Any:
        effective_timeout = (
            min(float(timeout), self._timeout_seconds)
            if isinstance(timeout, int | float)
            else self._timeout_seconds
        )
        return super().__call__(
            url,
            method=method,
            body=body,
            headers=headers,
            timeout=effective_timeout,
            **kwargs,
        )


def _verify_google_id_token_sync(
    token: str,
    client_id: str,
    timeout_seconds: float,
    request_adapter: Any = None,
) -> dict[str, Any]:
    """Executes synchronous Google public-key fetch and signature validation safely."""
    try:
        if request_adapter is not None:
            payload = id_token.verify_oauth2_token(
                token.strip(),
                request_adapter,
                audience=client_id,
            )
        else:
            # Dedicated per-verification Session prevents unsafe cross-thread shared state
            with requests.Session() as http_session:
                bounded_request = _BoundedGoogleRequest(http_session, timeout_seconds)
                payload = id_token.verify_oauth2_token(
                    token.strip(),
                    bounded_request,
                    audience=client_id,
                )
    except ValueError as exc:
        logger.warning("google_token_verification_failed", error=sanitize_sensitive_text(str(exc)))
        raise DomainError("Google ID token verification failed.") from exc
    except (TransportError, GoogleAuthError) as exc:
        logger.warning("google_token_transport_error", error=sanitize_sensitive_text(str(exc)))
        raise DomainError("Failed to verify Google token due to network/provider error.") from exc
    except Exception as exc:
        logger.error("google_token_unexpected_error", error=sanitize_sensitive_text(str(exc)))
        raise DomainError("Google ID token verification failed.") from exc

    # Validate issuer explicitly
    issuer = payload.get("iss")
    if issuer not in ("accounts.google.com", "https://accounts.google.com"):
        raise DomainError("Google ID token verification failed: invalid token issuer.")

    # Validate audience explicitly
    aud = payload.get("aud")
    if aud != client_id:
        raise DomainError("Google ID token verification failed: invalid audience.")

    # Validate subject identifier 'sub'
    sub = payload.get("sub")
    if not sub or not isinstance(sub, str) or not sub.strip():
        raise DomainError("Token is missing a valid subject ('sub') claim.")

    # Validate email and email_verified
    email = payload.get("email")
    if not email or not isinstance(email, str) or not email.strip():
        raise DomainError("Token is missing a valid email address.")

    email_verified = payload.get("email_verified")
    if email_verified is not True:
        raise DomainError("Google account email is not verified.")

    return {
        "sub": sub.strip(),
        "email": email.strip().lower(),
        "name": payload.get("name") or payload.get("given_name") or email.split("@")[0],
        "email_verified": True,
        "picture": payload.get("picture"),
    }


def verify_google_id_token(
    token: str,
    request_adapter: Any = None,
    client_id_override: str | None = None,
) -> dict[str, Any]:
    """Synchronously verifies a Google ID token using bounded HTTP timeouts."""
    settings = get_settings()
    client_id = client_id_override or settings.GOOGLE_CLIENT_ID

    if not client_id:
        raise DomainError(
            "Google Authentication is not configured on the server (missing GOOGLE_CLIENT_ID)."
        )

    if not token or not isinstance(token, str) or not token.strip():
        raise DomainError("Missing or empty Google ID token.")

    return _verify_google_id_token_sync(
        token=token,
        client_id=client_id,
        timeout_seconds=settings.GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS,
        request_adapter=request_adapter,
    )


def get_verification_concurrency_stats() -> dict[str, int]:
    """Returns a snapshot of active and pending Google OIDC verification work."""
    with _STATE_LOCK:
        return {
            "active": _ACTIVE_VERIFICATIONS,
            "pending": len(_PENDING_WAITERS),
            "max_concurrent": max(1, _MAX_CONCURRENT_GOOGLE_VERIFICATIONS),
        }


async def async_verify_google_id_token(
    token: str,
    request_adapter: Any = None,
    client_id_override: str | None = None,
) -> dict[str, Any]:
    """Verifies a Google ID token off the event loop with completion-bound slot accounting."""
    settings = get_settings()
    client_id = client_id_override or settings.GOOGLE_CLIENT_ID

    if not client_id:
        raise DomainError(
            "Google Authentication is not configured on the server (missing GOOGLE_CLIENT_ID)."
        )

    if not token or not isinstance(token, str) or not token.strip():
        raise DomainError("Missing or empty Google ID token.")

    timeout_seconds = settings.GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS
    deadline = time.monotonic() + timeout_seconds + 1.0

    try:
        await _acquire_verification_slot(deadline)
    except TimeoutError as exc:
        logger.warning("google_token_verification_timeout", timeout_seconds=timeout_seconds)
        raise DomainError("Failed to verify Google token due to network/provider error.") from exc

    slot_released = False
    slot_release_lock = threading.Lock()

    def _release_slot_once() -> None:
        nonlocal slot_released
        global _ACTIVE_VERIFICATIONS
        with slot_release_lock:
            if slot_released:
                return
            slot_released = True
        with _STATE_LOCK:
            _ACTIVE_VERIFICATIONS = max(0, _ACTIVE_VERIFICATIONS - 1)
            _wake_waiters_locked()

    def _worker() -> dict[str, Any]:
        try:
            return _verify_google_id_token_sync(
                token=token,
                client_id=client_id,
                timeout_seconds=timeout_seconds,
                request_adapter=request_adapter,
            )
        finally:
            _release_slot_once()

    remaining_exec = deadline - time.monotonic()
    if remaining_exec <= 0:
        _release_slot_once()
        logger.warning("google_token_verification_timeout", timeout_seconds=timeout_seconds)
        raise DomainError("Failed to verify Google token due to network/provider error.")

    try:
        cf_future: Future[dict[str, Any]] = _get_verification_executor().submit(_worker)
    except Exception as exc:
        _release_slot_once()
        logger.warning(
            "google_token_executor_error",
            error=sanitize_sensitive_text(str(exc)),
        )
        raise DomainError("Failed to verify Google token due to network/provider error.") from exc

    loop = asyncio.get_running_loop()
    try:
        return await asyncio.wait_for(
            asyncio.wrap_future(cf_future, loop=loop),
            timeout=remaining_exec,
        )
    except TimeoutError as exc:
        # Release only if cancelled before worker execution began; active threads hold
        # their capacity slot until _worker exits in its finally block.
        if cf_future.cancel() or cf_future.cancelled():
            _release_slot_once()
        logger.warning("google_token_verification_timeout", timeout_seconds=timeout_seconds)
        raise DomainError("Failed to verify Google token due to network/provider error.") from exc
    except asyncio.CancelledError:
        if cf_future.cancel() or cf_future.cancelled():
            _release_slot_once()
        raise
