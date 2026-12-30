"""Phase 3A.6B Batch 3: PUBLIC_APP_BASE_URL origin validation tests."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def _prod_kwargs(**overrides):
    base = {
        "ENVIRONMENT": "production",
        "DEBUG": False,
        "AUTH_SECRET_KEY": "aB3$kL9!pQ2@mN7#xR5%tV8^yW1&zC4*jH6(dF0)gS",
        "ALLOWED_ORIGINS": ["https://app.example.in"],
        "RATE_LIMIT_ENABLED": True,
        "RATE_LIMIT_BACKEND": "valkey",
        "VALKEY_URL": "rediss://valkey.internal:6379/0",
        "DATABASE_URL": "postgresql+asyncpg://u:secure_pw_123@db.internal:5432/queless_db",
        "POSTGRES_PASSWORD": "secure_pw_123",
    }
    base.update(overrides)
    return base


def test_public_app_base_url_accepts_clean_https_in_production() -> None:
    s = Settings(**_prod_kwargs(PUBLIC_APP_BASE_URL="https://app.example.in/"))
    assert s.PUBLIC_APP_BASE_URL == "https://app.example.in"


@pytest.mark.parametrize(
    "bad_origin",
    [
        "http://app.example.in",
        "https://localhost",
        "https://127.0.0.1",
        "https://app.example.in/facilities/foo",
        "https://app.example.in?token=secret",
        "https://app.example.in#frag",
        "https://user:pass@app.example.in",
        "https://*.example.in",
    ],
)
def test_public_app_base_url_rejects_unsafe_values_in_production(bad_origin: str) -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_prod_kwargs(PUBLIC_APP_BASE_URL=bad_origin))
    assert "PUBLIC_APP_BASE_URL" in str(exc_info.value)


def test_public_app_base_url_allows_localhost_in_development() -> None:
    s = Settings(
        ENVIRONMENT="development",
        PUBLIC_APP_BASE_URL="http://localhost:5173/",
    )
    assert s.PUBLIC_APP_BASE_URL == "http://localhost:5173"
