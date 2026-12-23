"""Cryptographic and token security utilities for QueuelessBharat."""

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


def create_access_token(
    subject: str,
    role: str,
    expires_delta: timedelta | None = None,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    """Creates a cryptographically signed HMAC-SHA256 JWT access token."""
    settings = get_settings()
    now = datetime.now(UTC)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    claims: dict[str, Any] = {
        "sub": str(subject),
        "role": str(role),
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
    """Decodes, verifies signature, and validates claims of an incoming JWT."""
    settings = get_settings()
    return jwt.decode(
        token,
        settings.AUTH_SECRET_KEY,
        algorithms=[settings.AUTH_ALGORITHM],
        options={"require": ["exp", "sub", "role"]},
        leeway=10,
    )


def validate_admin_password_strength(password: str) -> None:
    """Validates that an administrator password meets high-entropy security criteria.

    Policy:
    - Minimum length: 12 characters
    - Maximum length: 128 characters
    - At least one uppercase letter (A-Z)
    - At least one lowercase letter (a-z)
    - At least one numeric digit (0-9)
    - At least one special symbol (!@#$%^&*()_+-=[]{}|;:,.<>?/~`'"\\)
    """
    if len(password) < 12:
        raise ValueError("Admin password must be at least 12 characters long.")
    if len(password) > 128:
        raise ValueError("Admin password cannot exceed 128 characters.")
    if not any(c.isupper() for c in password):
        raise ValueError("Admin password must contain at least one uppercase letter.")
    if not any(c.islower() for c in password):
        raise ValueError("Admin password must contain at least one lowercase letter.")
    if not any(c.isdigit() for c in password):
        raise ValueError("Admin password must contain at least one numeric digit.")
    special_chars = set("!@#$%^&*()_+-=[]{}|;:,.<>?/~`'\"\\")
    if not any(c in special_chars for c in password):
        raise ValueError("Admin password must contain at least one special character.")
