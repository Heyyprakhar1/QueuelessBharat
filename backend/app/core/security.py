"""Cryptographic and token security utilities for QueuelessBharat."""

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt

from app.core.config import get_settings


def get_password_hash(password: str) -> str:
    """Securely hashes plaintext password with salted bcrypt."""
    pw_bytes = password.encode("utf-8")
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(pw_bytes, salt).decode("utf-8")


_DUMMY_PASSWORD_HASH: str | None = None


def get_dummy_password_hash() -> str:
    """Returns a cached salted bcrypt-12 hash for constant-cost missing-user checks (L-02)."""
    global _DUMMY_PASSWORD_HASH
    if _DUMMY_PASSWORD_HASH is None:
        _DUMMY_PASSWORD_HASH = get_password_hash(secrets.token_urlsafe(32))
    return _DUMMY_PASSWORD_HASH


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Safely verifies plaintext password against salted bcrypt hash.

    Uses constant-time comparison to prevent timing attacks.
    """
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            hashed_password.encode("utf-8"),
        )
    except Exception:
        return False


def generate_refresh_token() -> str:
    """Generates a CSPRNG opaque refresh token with 256 bits of entropy."""
    return secrets.token_urlsafe(32)


def hash_refresh_token(raw_token: str) -> str:
    """Computes deterministic SHA-256 hex digest for refresh token persistence/lookup."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _csrf_signing_key() -> bytes:
    """Derives an isolated HMAC signing key for CSRF double-submit tokens."""
    settings = get_settings()
    return hashlib.sha256(b"queless-csrf-v2:" + settings.AUTH_SECRET_KEY.encode("utf-8")).digest()


def _is_hex(value: str, expected_len: int) -> bool:
    if len(value) != expected_len:
        return False
    try:
        bytes.fromhex(value)
        return True
    except ValueError:
        return False


def generate_pre_session_csrf_token() -> str:
    """Generates an HMAC-authenticated pre-session CSRF token (`p.<nonce>.<sig>`)."""
    nonce = secrets.token_hex(16)
    msg = f"pre:{nonce}".encode("ascii")
    signature = hmac.new(_csrf_signing_key(), msg, hashlib.sha256).hexdigest()
    return f"p.{nonce}.{signature}"


def generate_session_csrf_token(session_id: uuid.UUID | str) -> str:
    """Generates a CSRF token cryptographically bound to a specific auth session ID."""
    sid_str = str(uuid.UUID(str(session_id)))
    nonce = secrets.token_hex(16)
    msg = f"sess:{sid_str}:{nonce}".encode("ascii")
    signature = hmac.new(_csrf_signing_key(), msg, hashlib.sha256).hexdigest()
    return f"s.{sid_str}.{nonce}.{signature}"


def generate_csrf_token(session_id: uuid.UUID | str | None = None) -> str:
    """Generates an HMAC CSRF token (session-bound when session_id is supplied)."""
    if session_id is not None:
        return generate_session_csrf_token(session_id)
    return generate_pre_session_csrf_token()


def verify_pre_session_csrf_token(token: str) -> bool:
    """Validates an unauthenticated pre-session CSRF token (`p.<nonce>.<sig>`)."""
    if not token:
        return False
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != "p":
        return False
    _, nonce, signature = parts
    if not (_is_hex(nonce, 32) and _is_hex(signature, 64)):
        return False
    expected = hmac.new(
        _csrf_signing_key(), f"pre:{nonce}".encode("ascii"), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(signature, expected)


def parse_session_csrf_token_id(token: str) -> uuid.UUID | None:
    """Validates a session-bound CSRF token and returns its bound session UUID, else None."""
    if not token:
        return None
    parts = token.split(".")
    if len(parts) != 4 or parts[0] != "s":
        return None
    _, sid_raw, nonce, signature = parts
    if not (_is_hex(nonce, 32) and _is_hex(signature, 64)):
        return None
    try:
        sid_uuid = uuid.UUID(sid_raw)
    except ValueError:
        return None
    sid_canonical = str(sid_uuid)
    if sid_raw != sid_canonical:
        return None
    expected = hmac.new(
        _csrf_signing_key(),
        f"sess:{sid_canonical}:{nonce}".encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(signature, expected):
        return None
    return sid_uuid


def verify_csrf_token(
    token: str,
    *,
    session_id: uuid.UUID | str | None = None,
    allow_pre_session: bool = False,
) -> bool:
    """Validates HMAC CSRF token authenticity and optional session binding."""
    if session_id is not None:
        parsed_sid = parse_session_csrf_token_id(token)
        if parsed_sid is None:
            return False
        try:
            return parsed_sid == uuid.UUID(str(session_id))
        except ValueError:
            return False
    if parse_session_csrf_token_id(token) is not None:
        return True
    if allow_pre_session:
        return verify_pre_session_csrf_token(token)
    return False


def create_access_token(
    subject: str,
    role: str,
    expires_delta: timedelta | None = None,
    extra_claims: dict[str, Any] | None = None,
    session_id: uuid.UUID | str | None = None,
) -> str:
    """Creates a short-lived, cryptographically signed JWT access token bound to a session."""
    settings = get_settings()
    now = datetime.now(UTC)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    claims: dict[str, Any] = {
        "sub": str(subject),
        "role": str(role),
        "sid": str(session_id) if session_id is not None else str(uuid.uuid4()),
        "jti": str(uuid.uuid4()),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "exp": int(expire.timestamp()),
        "iat": int(now.timestamp()),
        "nbf": int(now.timestamp()),
    }
    if extra_claims:
        claims.update(extra_claims)

    return jwt.encode(
        claims,
        settings.AUTH_SECRET_KEY,
        algorithm=settings.AUTH_ALGORITHM,
    )


def decode_access_token(token: str) -> dict[str, Any]:
    """Decodes, verifies signature, issuer, audience, and required session claims of a JWT."""
    settings = get_settings()
    return jwt.decode(
        token,
        settings.AUTH_SECRET_KEY,
        algorithms=[settings.AUTH_ALGORITHM],
        issuer=settings.JWT_ISSUER,
        audience=settings.JWT_AUDIENCE,
        options={"require": ["exp", "iat", "sub", "role", "sid", "jti", "iss", "aud"]},
        leeway=10,
    )


def _validate_strong_password(password: str, label: str) -> None:
    """Validates high-entropy password criteria shared by staff and admin accounts."""
    if len(password) < 12:
        raise ValueError(f"{label} password must be at least 12 characters long.")
    if len(password) > 128:
        raise ValueError(f"{label} password cannot exceed 128 characters.")
    if len(password.encode("utf-8")) > 72:
        raise ValueError(f"{label} password must not exceed 72 UTF-8 bytes.")
    if not any(c.isupper() for c in password):
        raise ValueError(f"{label} password must contain at least one uppercase letter.")
    if not any(c.islower() for c in password):
        raise ValueError(f"{label} password must contain at least one lowercase letter.")
    if not any(c.isdigit() for c in password):
        raise ValueError(f"{label} password must contain at least one numeric digit.")
    special_chars = set("!@#$%^&*()_+-=[]{}|;:,.<>?/~`'\"\\")
    if not any(c in special_chars for c in password):
        raise ValueError(f"{label} password must contain at least one special character.")


def validate_staff_password_strength(password: str) -> None:
    """Validates that a staff/operator password meets strong security criteria (L-03)."""
    _validate_strong_password(password, "Staff")


def validate_admin_password_strength(password: str) -> None:
    """Validates that an administrator password meets high-entropy security criteria.

    Policy:
    - Minimum length: 12 characters
    - Maximum length: 128 characters (and <= 72 UTF-8 bytes to prevent bcrypt truncation)
    - At least one uppercase letter (A-Z)
    - At least one lowercase letter (a-z)
    - At least one numeric digit (0-9)
    - At least one special symbol (!@#$%^&*()_+-=[]{}|;:,.<>?/~`'"\\)
    """
    _validate_strong_password(password, "Admin")
