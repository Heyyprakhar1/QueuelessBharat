"""Unit tests for configuration loading and validation."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings, _parse_origins


def test_default_settings() -> None:
    """Verifies default configuration properties are appropriately initialized."""
    settings = Settings()
    assert settings.PROJECT_NAME == "QueuelessBharat"
    assert settings.API_V1_STR == "/api/v1"
    assert settings.ENVIRONMENT in {"development", "staging", "production"}
    assert isinstance(settings.ALLOWED_ORIGINS, list)
    assert len(settings.ALLOWED_ORIGINS) >= 1


def test_environment_validation() -> None:
    """Verifies environment validation accepts valid values and rejects invalid ones."""
    valid_settings = Settings(
        ENVIRONMENT="staging",
        AUTH_SECRET_KEY="valid-staging-secret-key-min-32-chars-long!",
        ALLOWED_ORIGINS=["https://staging.queuelessbharat.gov.in"],
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="rediss://valkey.internal:6379/0",
    )
    assert valid_settings.ENVIRONMENT == "staging"

    with pytest.raises(ValidationError):
        Settings(ENVIRONMENT="invalid_env_name")


@pytest.mark.parametrize(
    "env_input,expected_canonical",
    [
        ("development", "development"),
        ("test", "test"),
        ("staging", "staging"),
        ("production", "production"),
        ("DEVELOPMENT", "development"),
        ("Test", "test"),
        ("  STAGING  ", "staging"),
        ("Production", "production"),
        # Aliases
        ("dev", "development"),
        ("local", "development"),
        ("testing", "test"),
        ("DEV", "development"),
        ("Local", "development"),
        ("TESTING", "test"),
    ],
)
def test_canonical_and_alias_environments(env_input: str, expected_canonical: str) -> None:
    """Verifies all canonical environment names and aliases are accepted and normalized."""
    settings = Settings(
        ENVIRONMENT=env_input,
        AUTH_SECRET_KEY="dummy-secure-test-token-at-least-32-characters-long!",
        ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="rediss://valkey.internal:6379/0",
    )
    assert settings.ENVIRONMENT == expected_canonical


@pytest.mark.parametrize(
    "invalid_env",
    [
        "",
        "   ",
        "unknown",
        "prod",
        "stage",
        "sandbox",
        "production-1",
        "dev-test",
        "qa",
        "demo",
    ],
)
def test_unknown_environments_fail_validation(invalid_env: str) -> None:
    """Verifies that empty, unknown, or partial environment names fail validation."""
    with pytest.raises(ValidationError) as exc:
        Settings(ENVIRONMENT=invalid_env)
    assert "ENVIRONMENT must be one of canonical environments" in str(exc.value)


@pytest.mark.parametrize("target_env", ["production", "staging"])
@pytest.mark.parametrize(
    "placeholder_secret",
    [
        "REPLACE_WITH_NEW_CRYPTOGRAPHICALLY_SECURE_SECRET_MIN_32_CHARS",
        "your_cryptographically_secure_auth_secret_key_min_32_chars!",
        "replace-with-secret-reference-value",
        "replace-with-secrets-manager-value",
        "changeme-super-secret-auth-key-min-32-chars-long!",
        "placeholder-secret-auth-key-min-32-chars-long!",
        "example-secret-auth-key-minimum-32-chars-long!",
    ],
)
def test_production_secret_template_placeholders_fail(
    target_env: str, placeholder_secret: str
) -> None:
    """Verifies that any template placeholder secret fails closed in production and staging."""
    with pytest.raises(ValidationError) as exc:
        Settings(
            ENVIRONMENT=target_env,
            AUTH_SECRET_KEY=placeholder_secret,
        )
    assert "AUTH_SECRET_KEY" in str(exc.value)


@pytest.mark.asyncio
@pytest.mark.parametrize("disallowed_env", ["production", "staging"])
async def test_seed_execution_strictly_rejected_in_production_staging(
    monkeypatch: pytest.MonkeyPatch, disallowed_env: str
) -> None:
    """Verifies that seed_data.seed() fails closed when ENVIRONMENT is production or staging."""
    from app.core.config import get_settings
    from scripts.seed_data import ALLOWED_SEED_ENVIRONMENTS, seed

    # Ensure production and staging are not in ALLOWED_SEED_ENVIRONMENTS
    assert "production" not in ALLOWED_SEED_ENVIRONMENTS
    assert "staging" not in ALLOWED_SEED_ENVIRONMENTS

    monkeypatch.setenv("ENVIRONMENT", disallowed_env)
    monkeypatch.setenv(
        "AUTH_SECRET_KEY",
        "production-valid-secret-token-min-32-chars-long!",
    )
    monkeypatch.setenv("ALLOWED_ORIGINS", '["https://app.queuelessbharat.gov.in"]')
    monkeypatch.setenv("RATE_LIMIT_BACKEND", "valkey")
    monkeypatch.setenv("VALKEY_URL", "rediss://valkey.internal:6379/0")
    get_settings.cache_clear()

    try:
        with pytest.raises(RuntimeError) as exc:
            await seed()
        assert f"Seed execution prohibited in '{disallowed_env}' environment!" in str(exc.value)
    finally:
        get_settings.cache_clear()


def test_production_secret_fail_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verifies production and staging fail closed if AUTH_SECRET_KEY is default or too short."""
    monkeypatch.delenv("AUTH_SECRET_KEY", raising=False)

    # Production with default dev key fails
    with pytest.raises(ValidationError) as exc:
        Settings(ENVIRONMENT="production")
    assert "AUTH_SECRET_KEY" in str(exc.value)

    # Explicit default dev key also fails
    with pytest.raises(ValidationError) as exc:
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="dev-insecure-secret-key-replace-in-production-min-32-chars-long!",
        )
    assert "AUTH_SECRET_KEY" in str(exc.value)

    # Staging with default dev key fails
    with pytest.raises(ValidationError) as exc:
        Settings(ENVIRONMENT="staging")
    assert "AUTH_SECRET_KEY" in str(exc.value)

    # Staging with short key (< 32 chars) fails
    with pytest.raises(ValidationError) as exc:
        Settings(
            ENVIRONMENT="staging",
            AUTH_SECRET_KEY="short-secret-key",
            ALLOWED_ORIGINS=["https://staging.queuelessbharat.gov.in"],
        )
    assert "at least 32 characters" in str(exc.value)

    # Low-entropy repeated-character key fails in production
    with pytest.raises(ValidationError) as exc:
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="a" * 36,
            ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
        )
    assert "entropy" in str(exc.value).lower()

    # Development allows default key for local convenience
    dev_settings = Settings(ENVIRONMENT="development")
    assert dev_settings.ENVIRONMENT == "development"

    # Production succeeds with strong key >= 32 chars, valid HTTPS origins, and Valkey limiter
    prod_settings = Settings(
        ENVIRONMENT="production",
        AUTH_SECRET_KEY="production-secure-random-token-minimum-32-chars!",
        ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="rediss://valkey.internal:6379/0",
    )
    assert prod_settings.ENVIRONMENT == "production"

    # Production with GOOGLE_AUTH_ENABLED=True but missing/placeholder client ID fails closed
    with pytest.raises(ValidationError) as exc:
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="production-secure-random-token-minimum-32-chars!",
            ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
            RATE_LIMIT_BACKEND="valkey",
            VALKEY_URL="rediss://valkey.internal:6379/0",
            GOOGLE_AUTH_ENABLED=True,
            GOOGLE_CLIENT_ID=None,
        )
    assert "GOOGLE_CLIENT_ID" in str(exc.value)

    # Production with GOOGLE_AUTH_ENABLED=True and valid client ID succeeds
    prod_google_settings = Settings(
        ENVIRONMENT="production",
        AUTH_SECRET_KEY="production-secure-random-token-minimum-32-chars!",
        ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="rediss://valkey.internal:6379/0",
        GOOGLE_AUTH_ENABLED=True,
        GOOGLE_CLIENT_ID="valid-google-client-id.apps.googleusercontent.com",
    )
    assert prod_google_settings.GOOGLE_AUTH_ENABLED is True
    expected_id = "valid-google-client-id.apps.googleusercontent.com"
    assert prod_google_settings.GOOGLE_CLIENT_ID == expected_id


def test_cors_origin_parsing() -> None:
    """Verifies CORS origin parser handles strings, lists, and JSON arrays safely."""
    # List of strings
    origins_list = ["http://localhost:3000", "http://localhost:5173"]
    assert _parse_origins(origins_list) == origins_list

    # Comma-separated string
    origins_str = "http://localhost:3000, http://example.com"
    assert _parse_origins(origins_str) == ["http://localhost:3000", "http://example.com"]

    # JSON array string
    origins_json = '["https://queless.example.com", "https://app.example.com"]'
    assert _parse_origins(origins_json) == [
        "https://queless.example.com",
        "https://app.example.com",
    ]


def test_database_url_generation() -> None:
    """Verifies async and sync connection strings are formatted correctly."""
    settings = Settings(
        POSTGRES_SERVER="db.example.internal",
        POSTGRES_PORT=5432,
        POSTGRES_USER="testuser",
        POSTGRES_PASSWORD="testpassword",
        POSTGRES_DB="testdb",
    )
    assert (
        settings.async_database_url
        == "postgresql+asyncpg://testuser:testpassword@db.example.internal:5432/testdb"
    )
    assert (
        settings.sync_database_url
        == "postgresql+psycopg://testuser:testpassword@db.example.internal:5432/testdb"
    )


def test_database_url_special_characters_quoted() -> None:
    """Verifies that special characters in credentials are safely URL-encoded."""
    settings = Settings(
        POSTGRES_SERVER="db.example.internal",
        POSTGRES_PORT=5432,
        POSTGRES_USER="user@domain",
        POSTGRES_PASSWORD="p@ss:w/ord#1?",
        POSTGRES_DB="testdb",
    )
    assert (
        settings.async_database_url
        == "postgresql+asyncpg://user%40domain:p%40ss%3Aw%2Ford%231%3F@db.example.internal:5432/testdb"
    )
    assert (
        settings.sync_database_url
        == "postgresql+psycopg://user%40domain:p%40ss%3Aw%2Ford%231%3F@db.example.internal:5432/testdb"
    )


def test_database_url_override_schemes() -> None:
    """Verifies that direct DATABASE_URL supports postgres:// and postgresql:// schemes."""
    # Test postgres:// scheme normalization
    s_postgres = Settings(DATABASE_URL="postgres://user:pass@host:5432/db")
    assert s_postgres.async_database_url == "postgresql+asyncpg://user:pass@host:5432/db"
    assert s_postgres.sync_database_url == "postgresql+psycopg://user:pass@host:5432/db"

    # Test postgresql:// scheme
    s_psql = Settings(DATABASE_URL="postgresql://user:pass@host:5432/db?sslmode=require")
    assert (
        s_psql.async_database_url == "postgresql+asyncpg://user:pass@host:5432/db?sslmode=require"
    )
    assert s_psql.sync_database_url == "postgresql+psycopg://user:pass@host:5432/db?sslmode=require"

    # Test asyncpg scheme input
    s_async = Settings(DATABASE_URL="postgresql+asyncpg://user:pass@host:5432/db")
    assert s_async.async_database_url == "postgresql+asyncpg://user:pass@host:5432/db"
    assert s_async.sync_database_url == "postgresql+psycopg://user:pass@host:5432/db"


def test_alembic_config_escapes_percent_encoded_credentials() -> None:
    """Verifies that URLs with percent-encoded credentials (%23, etc.) configure Alembic without
    ConfigParser error.
    """
    from alembic.config import Config
    from sqlalchemy import engine_from_config, pool

    # Dummy test credentials containing characters that URL-encode to %23, %25
    settings = Settings(
        POSTGRES_SERVER="db.example.internal",
        POSTGRES_PORT=5432,
        POSTGRES_USER="test_admin",
        POSTGRES_PASSWORD="Dummy#Pass%123",
        POSTGRES_DB="queless_db",
    )
    raw_url = settings.sync_database_url
    assert "%23" in raw_url  # '#' encoded as %23
    assert "%25" in raw_url  # '%' encoded as %25

    alembic_cfg = Config("alembic.ini")
    # Escaping '%' as '%%' prevents ConfigParser from raising ValueError
    alembic_cfg.set_main_option("sqlalchemy.url", raw_url.replace("%", "%%"))

    # Verify ConfigParser resolves it back to the exact unescaped URL
    resolved_main_option = alembic_cfg.get_main_option("sqlalchemy.url")
    assert resolved_main_option == raw_url

    section = alembic_cfg.get_section(alembic_cfg.config_ini_section, {})
    assert section.get("sqlalchemy.url") == raw_url

    # Verify SQLAlchemy engine_from_config correctly decodes the credentials
    engine = engine_from_config(
        section,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    assert engine.url.password == "Dummy#Pass%123"
    assert engine.url.username == "test_admin"


@pytest.mark.parametrize(
    "unsafe_origins",
    [
        [],
        ["*"],
        ["https://*"],
        ["http://localhost:5173"],
        ["https://localhost:5173"],
        ["https://127.0.0.1"],
        ["http://app.queuelessbharat.gov.in"],
        ["https://app.queuelessbharat.gov.in/api"],
    ],
)
def test_production_unsafe_cors_origins_fail_closed(unsafe_origins: list[str]) -> None:
    """Unsafe CORS configurations (wildcard, HTTP, localhost, paths, empty) fail in production."""
    with pytest.raises(ValidationError) as exc:
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="production-secure-random-token-minimum-32-chars!",
            ALLOWED_ORIGINS=unsafe_origins,
        )
    assert "ALLOWED_ORIGINS" in str(exc.value)


def test_production_debug_rate_limit_and_bounds_fail_closed() -> None:
    """DEBUG, disabled rate limit, insecure algorithm, and out-of-range bounds fail closed."""
    with pytest.raises(ValidationError, match="DEBUG must be False"):
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="production-secure-random-token-minimum-32-chars!",
            ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
            DEBUG=True,
        )

    with pytest.raises(ValidationError, match="RATE_LIMIT_ENABLED"):
        Settings(
            ENVIRONMENT="staging",
            AUTH_SECRET_KEY="production-secure-random-token-minimum-32-chars!",
            ALLOWED_ORIGINS=["https://staging.queuelessbharat.gov.in"],
            RATE_LIMIT_ENABLED=False,
        )

    with pytest.raises(ValidationError, match="AUTH_ALGORITHM"):
        Settings(AUTH_ALGORITHM="none")

    with pytest.raises(ValidationError, match="MAX_REQUEST_BODY_BYTES"):
        Settings(MAX_REQUEST_BODY_BYTES=100)

    with pytest.raises(ValidationError, match="GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS"):
        Settings(GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS=0.1)


def test_trusted_proxy_validation_rejects_unsafe_configs() -> None:
    """Wildcard, overly broad CIDRs, invalid IPs, and empty trusted proxy lists fail."""
    for bad_proxy in ["*", "0.0.0.0/0", "::/0", "10.0.0.0/4", "not-a-proxy-ip"]:
        with pytest.raises(ValidationError, match="TRUSTED_PROXIES"):
            Settings(TRUSTED_PROXIES=[bad_proxy])

    with pytest.raises(ValidationError, match="TRUST_PROXY_HEADERS"):
        Settings(TRUST_PROXY_HEADERS=True, TRUSTED_PROXIES=[])


def test_production_settings_deployment_template_compatibility() -> None:
    """Verifies production validation compatibility with deployment templates."""
    # 1. Elastic Beanstalk template placeholders fail closed until real secrets are injected
    with pytest.raises(ValidationError, match="AUTH_SECRET_KEY"):
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="REPLACE_WITH_NEW_CRYPTOGRAPHICALLY_SECURE_SECRET_MIN_32_CHARS",
            ALLOWED_ORIGINS=["https://your-production-domain.example"],
            GOOGLE_AUTH_ENABLED=False,
        )

    # 2. Replacing placeholders with genuine secrets & explicit HTTPS/proxy/Valkey settings passes
    eb_settings = Settings(
        ENVIRONMENT="production",
        DEBUG=False,
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="rediss://valkey.internal:6379/0",
        AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
        ALLOWED_ORIGINS=["https://queueless-bharat.ap-south-1.elasticbeanstalk.com"],
        GOOGLE_AUTH_ENABLED=False,
        TRUST_PROXY_HEADERS=True,
        TRUSTED_PROXIES=["172.18.0.0/16"],
    )
    assert eb_settings.ENVIRONMENT == "production"

    # 3. Legacy HTTP EB origin in deploy/env.production.example intentionally fails closed
    with pytest.raises(ValidationError, match="https://"):
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
            ALLOWED_ORIGINS=[
                "http://queueless-bharat.ap-south-1.elasticbeanstalk.com",
                "https://queueless-bharat.ap-south-1.elasticbeanstalk.com",
            ],
        )


def test_session_lifetime_and_cookie_security_bounds() -> None:
    """Short-lived access tokens and Secure cookies fail closed in staging/production."""
    dev_settings = Settings(ENVIRONMENT="development")
    assert dev_settings.ACCESS_TOKEN_EXPIRE_MINUTES == 15
    assert dev_settings.REFRESH_TOKEN_EXPIRE_DAYS == 7
    assert dev_settings.refresh_cookie_secure is False

    prod_settings = Settings(
        ENVIRONMENT="production",
        AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
        ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="rediss://valkey.internal:6379/0",
    )
    assert prod_settings.refresh_cookie_secure is True
    assert prod_settings.auth_cookie_path == "/api/v1/auth"

    with pytest.raises(ValidationError, match="ACCESS_TOKEN_EXPIRE_MINUTES"):
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
            ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
            ACCESS_TOKEN_EXPIRE_MINUTES=120,
        )

    with pytest.raises(ValidationError, match="AUTH_COOKIE_SECURE"):
        Settings(
            ENVIRONMENT="production",
            AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
            ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
            AUTH_COOKIE_SECURE=False,
        )

    with pytest.raises(ValidationError, match="REFRESH_TOKEN_EXPIRE_DAYS"):
        Settings(
            ENVIRONMENT="staging",
            AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
            ALLOWED_ORIGINS=["https://staging.queuelessbharat.gov.in"],
            REFRESH_TOKEN_EXPIRE_DAYS=60,
        )


def test_rate_limit_backend_validation_fails_closed() -> None:
    """Staging/production prohibit silent fallback to memory and validate Valkey URLs."""
    for env in ("production", "staging"):
        with pytest.raises(ValidationError, match="RATE_LIMIT_BACKEND"):
            Settings(
                ENVIRONMENT=env,
                AUTH_SECRET_KEY="kQ9#mP2!vL7@xR4$zN8^wT1&yC6*bF3%jH5(dG0)",
                ALLOWED_ORIGINS=["https://app.queuelessbharat.gov.in"],
                RATE_LIMIT_BACKEND="memory",
            )

    with pytest.raises(ValidationError, match="VALKEY_URL is required"):
        Settings(RATE_LIMIT_BACKEND="valkey", VALKEY_URL=None)

    with pytest.raises(ValidationError, match="scheme"):
        Settings(RATE_LIMIT_BACKEND="valkey", VALKEY_URL="http://valkey:6379/0")

    s_valkey = Settings(RATE_LIMIT_BACKEND="valkey", VALKEY_URL="valkeys://cache.internal:6380/1")
    assert s_valkey.normalized_valkey_url == "rediss://cache.internal:6380/1"

    s_plain = Settings(RATE_LIMIT_BACKEND="valkey", VALKEY_URL="valkey://valkey:6379/0")
    assert s_plain.normalized_valkey_url == "redis://valkey:6379/0"

    with pytest.raises(ValidationError, match="VALKEY_SOCKET_TIMEOUT_SECONDS"):
        Settings(VALKEY_SOCKET_TIMEOUT_SECONDS=0.01)

    with pytest.raises(ValidationError, match="RATE_LIMIT_MEMORY_MAX_KEYS"):
        Settings(RATE_LIMIT_MEMORY_MAX_KEYS=10)
