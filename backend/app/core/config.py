"""Application configuration and environment settings."""

import ipaddress
import json
from functools import lru_cache
from typing import Annotated, Any
from urllib.parse import quote_plus, urlparse

from pydantic import BeforeValidator, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _parse_origins(v: Any) -> list[str]:
    if isinstance(v, str):
        v = v.strip()
        if v.startswith("[") and v.endswith("]"):
            try:
                return json.loads(v)
            except Exception:
                pass
        return [origin.strip() for origin in v.split(",") if origin.strip()]
    elif isinstance(v, list):
        return v
    return ["http://localhost:5173", "http://127.0.0.1:5173"]


def _parse_string_list(v: Any) -> list[str]:
    if v is None:
        return []
    if isinstance(v, str):
        stripped = v.strip()
        if not stripped:
            return []
        if stripped.startswith("[") and stripped.endswith("]"):
            try:
                parsed = json.loads(stripped)
                if isinstance(parsed, list):
                    return [str(item).strip() for item in parsed if str(item).strip()]
            except Exception:
                pass
        return [item.strip() for item in stripped.split(",") if item.strip()]
    if isinstance(v, list):
        return [str(item).strip() for item in v if str(item).strip()]
    return []


class Settings(BaseSettings):
    """Strongly typed application configuration."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Runtime metadata
    ENVIRONMENT: str = "development"
    DEBUG: bool = False
    PROJECT_NAME: str = "QueuelessBharat"
    API_V1_STR: str = "/api/v1"
    HOST: str = "127.0.0.1"
    PORT: int = 8000
    LOG_LEVEL: str = "INFO"

    # Security & CORS: explicit origin list, never wildcard in production
    ALLOWED_ORIGINS: Annotated[list[str], BeforeValidator(_parse_origins)] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    # Authentication & Security
    AUTH_SECRET_KEY: str = "dev-insecure-secret-key-replace-in-production-min-32-chars-long!"
    AUTH_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    REFRESH_TOKEN_REPLAY_RETENTION_DAYS: int = 7
    JWT_ISSUER: str = "queuelessbharat-api"
    JWT_AUDIENCE: str = "queuelessbharat-web"
    AUTH_COOKIE_SECURE: bool | None = None
    AUTH_REFRESH_COOKIE_NAME: str = "qb_refresh_token"
    AUTH_CSRF_COOKIE_NAME: str = "qb_csrf_token"
    ENABLE_HSTS: bool = False

    # Google Identity / OpenID Connect Settings
    GOOGLE_CLIENT_ID: str | None = None
    GOOGLE_CLIENT_SECRET: str | None = None
    GOOGLE_AUTH_ENABLED: bool = False
    GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS: float = 5.0

    # Trusted Proxy & Rate Limiting
    TRUST_PROXY_HEADERS: bool = False
    TRUSTED_PROXIES: Annotated[list[str], BeforeValidator(_parse_origins)] = [
        "127.0.0.1",
        "::1",
    ]
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_BACKEND: str = "memory"
    VALKEY_URL: str | None = None
    VALKEY_SOCKET_TIMEOUT_SECONDS: float = 0.5
    VALKEY_CONNECT_TIMEOUT_SECONDS: float = 0.5
    VALKEY_MAX_CONNECTIONS: int = 32
    RATE_LIMIT_KEY_PREFIX: str = "qb:rl:"
    RATE_LIMIT_MEMORY_MAX_KEYS: int = 10_000
    RATE_LIMIT_FALLBACK_MAX_KEYS: int = 2_000
    RATE_LIMIT_FAIL_CLOSED_PUBLIC: bool = False

    # Authentication & Abuse Protection Quotas
    RATE_LIMIT_LOGIN_MAX: int = 10
    RATE_LIMIT_LOGIN_WINDOW: int = 60
    RATE_LIMIT_LOGIN_FAILURE_MAX: int = 5
    RATE_LIMIT_LOGIN_FAILURE_WINDOW: int = 900
    RATE_LIMIT_REFRESH_MAX: int = 30
    RATE_LIMIT_REFRESH_WINDOW: int = 60
    RATE_LIMIT_CSRF_MAX: int = 60
    RATE_LIMIT_CSRF_WINDOW: int = 60
    RATE_LIMIT_REGISTER_MAX: int = 5
    RATE_LIMIT_REGISTER_WINDOW: int = 900
    RATE_LIMIT_LOGOUT_MAX: int = 30
    RATE_LIMIT_LOGOUT_WINDOW: int = 60
    RATE_LIMIT_GOOGLE_CONFIG_MAX: int = 60
    RATE_LIMIT_GOOGLE_CONFIG_WINDOW: int = 60
    RATE_LIMIT_AUTH_ME_MAX: int = 60
    RATE_LIMIT_AUTH_ME_WINDOW: int = 60
    RATE_LIMIT_ADMIN_READ_MAX: int = 60
    RATE_LIMIT_ADMIN_READ_WINDOW: int = 60
    RATE_LIMIT_ADMIN_MUTATION_MAX: int = 30
    RATE_LIMIT_ADMIN_MUTATION_WINDOW: int = 60
    RATE_LIMIT_DIRECTORY_PUBLIC_MAX: int = 120
    RATE_LIMIT_DIRECTORY_PUBLIC_WINDOW: int = 60
    RATE_LIMIT_DIRECTORY_SEARCH_MAX: int = 60
    RATE_LIMIT_DIRECTORY_SEARCH_WINDOW: int = 60
    RATE_LIMIT_OPERATOR_READ_MAX: int = 120
    RATE_LIMIT_OPERATOR_READ_WINDOW: int = 60
    RATE_LIMIT_OPERATOR_QUEUE_MUTATION_MAX: int = 120
    RATE_LIMIT_OPERATOR_QUEUE_MUTATION_WINDOW: int = 60
    RATE_LIMIT_OPERATIONS_MUTATION_MAX: int = 60
    RATE_LIMIT_OPERATIONS_MUTATION_WINDOW: int = 60

    # Queue & Public Endpoint Quotas
    RATE_LIMIT_CHECKIN_MAX: int = 20
    RATE_LIMIT_CHECKIN_WINDOW: int = 60
    RATE_LIMIT_CHECKIN_IP_MAX: int = 100
    RATE_LIMIT_CHECKIN_IP_WINDOW: int = 60
    RATE_LIMIT_POLL_SERVICE_MAX: int = 120
    RATE_LIMIT_POLL_SERVICE_WINDOW: int = 60
    RATE_LIMIT_POLL_SESSION_MAX: int = 60
    RATE_LIMIT_POLL_SESSION_WINDOW: int = 60
    RATE_LIMIT_POLL_SESSION_IP_MAX: int = 300
    RATE_LIMIT_POLL_SESSION_IP_WINDOW: int = 60
    RATE_LIMIT_VISIT_PLAN_MAX: int = 120
    RATE_LIMIT_VISIT_PLAN_WINDOW: int = 60
    RATE_LIMIT_OBSERVATION_MAX: int = 10
    RATE_LIMIT_OBSERVATION_WINDOW: int = 60
    RATE_LIMIT_OBSERVATION_IP_MAX: int = 30
    RATE_LIMIT_OBSERVATION_IP_WINDOW: int = 60
    RATE_LIMIT_OBSERVATION_SERVICE_USER_MAX: int = 3
    RATE_LIMIT_OBSERVATION_SERVICE_USER_WINDOW: int = 300
    RATE_LIMIT_OBSERVATION_SERVICE_MAX: int = 30
    RATE_LIMIT_OBSERVATION_SERVICE_WINDOW: int = 60
    RATE_LIMIT_REPORTS_READ_MAX: int = 30
    RATE_LIMIT_REPORTS_READ_WINDOW: int = 60
    RATE_LIMIT_REPORTS_EXPORT_MAX: int = 10
    RATE_LIMIT_REPORTS_EXPORT_WINDOW: int = 60
    RATE_LIMIT_ADMIN_ANALYTICS_MAX: int = 30
    RATE_LIMIT_ADMIN_ANALYTICS_WINDOW: int = 60
    RATE_LIMIT_DISPLAY_IP_MAX: int = 240
    RATE_LIMIT_DISPLAY_IP_WINDOW: int = 60
    RATE_LIMIT_DISPLAY_INVALID_IP_MAX: int = 30
    RATE_LIMIT_DISPLAY_INVALID_IP_WINDOW: int = 60
    RATE_LIMIT_DISPLAY_TOKEN_MAX: int = 30
    RATE_LIMIT_DISPLAY_TOKEN_WINDOW: int = 60

    # Trusted application origin for generated public display URLs
    # (never derived from arbitrary Host / X-Forwarded-Host headers)
    DISPLAY_BASE_URL: str | None = None

    # Trusted citizen-facing public application origin for generated QR check-in links.
    # Kept distinct from DISPLAY_BASE_URL so display screens and public QR signage
    # maintain explicit, independently validated contracts.
    PUBLIC_APP_BASE_URL: str | None = None

    # Civic Directory (city-independent; no hardcoded pilot city)
    DIRECTORY_PUBLIC_CITIES: Annotated[list[str], BeforeValidator(_parse_string_list)] = []
    DIRECTORY_ALLOW_SIMULATED_PUBLIC: bool = False

    # Request Bounds
    MAX_REQUEST_BODY_BYTES: int = 1_048_576  # 1 MB default application-level limit

    # Database parameters & timeouts
    POSTGRES_SERVER: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_USER: str = "queless_user"
    POSTGRES_PASSWORD: str = "queless_password"
    POSTGRES_DB: str = "queless_db"
    DATABASE_URL: str | None = None
    DB_STATEMENT_TIMEOUT_MS: int = 15_000
    DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: int = 30_000
    DB_HEALTHCHECK_TIMEOUT_SECONDS: float = 2.5
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_TIMEOUT_SECONDS: float = 10.0
    DB_POOL_RECYCLE_SECONDS: int = 1800

    @field_validator("ENVIRONMENT")
    @classmethod
    def validate_environment(cls, v: str) -> str:
        canonical_envs = {"development", "test", "staging", "production"}
        env_aliases = {
            "dev": "development",
            "local": "development",
            "testing": "test",
        }
        v_clean = (v or "").lower().strip()
        if v_clean in env_aliases:
            v_clean = env_aliases[v_clean]
        if v_clean not in canonical_envs:
            raise ValueError(
                f"ENVIRONMENT must be one of canonical environments: {sorted(canonical_envs)} "
                f"(accepted aliases: {sorted(env_aliases.keys())})"
            )
        return v_clean

    @model_validator(mode="after")
    def validate_security_and_production_settings(self) -> "Settings":
        """Fail closed on unsafe security, CORS, proxy, secret, or bounds configuration."""
        # 1. Global bounds and algorithm hygiene across all environments
        if self.AUTH_ALGORITHM.upper() != "HS256":
            raise ValueError("AUTH_ALGORITHM must be 'HS256'.")
        if not 1 <= self.ACCESS_TOKEN_EXPIRE_MINUTES <= 1440:
            raise ValueError("ACCESS_TOKEN_EXPIRE_MINUTES must be between 1 and 1440.")
        if self.ENVIRONMENT in ("production", "staging") and self.ACCESS_TOKEN_EXPIRE_MINUTES > 60:
            raise ValueError(
                "ACCESS_TOKEN_EXPIRE_MINUTES must not exceed 60 in production or staging."
            )
        if not 1 <= self.REFRESH_TOKEN_EXPIRE_DAYS <= 90:
            raise ValueError("REFRESH_TOKEN_EXPIRE_DAYS must be between 1 and 90.")
        if self.ENVIRONMENT in ("production", "staging") and self.REFRESH_TOKEN_EXPIRE_DAYS > 30:
            raise ValueError(
                "REFRESH_TOKEN_EXPIRE_DAYS must not exceed 30 in production or staging."
            )
        if not 1 <= self.REFRESH_TOKEN_REPLAY_RETENTION_DAYS <= 90:
            raise ValueError("REFRESH_TOKEN_REPLAY_RETENTION_DAYS must be between 1 and 90.")
        if not self.JWT_ISSUER.strip() or not self.JWT_AUDIENCE.strip():
            raise ValueError("JWT_ISSUER and JWT_AUDIENCE must be non-empty.")
        if self.ENVIRONMENT in ("production", "staging") and self.AUTH_COOKIE_SECURE is False:
            raise ValueError(
                f"AUTH_COOKIE_SECURE cannot be False in {self.ENVIRONMENT} environment."
            )
        if not self.AUTH_REFRESH_COOKIE_NAME.strip() or not self.AUTH_CSRF_COOKIE_NAME.strip():
            raise ValueError(
                "AUTH_REFRESH_COOKIE_NAME and AUTH_CSRF_COOKIE_NAME must be non-empty."
            )
        if not 1024 <= self.MAX_REQUEST_BODY_BYTES <= 52_428_800:
            raise ValueError(
                "MAX_REQUEST_BODY_BYTES must be between 1024 bytes and 52428800 bytes."
            )
        if not 0.5 <= self.GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS <= 30.0:
            raise ValueError("GOOGLE_AUTH_VERIFY_TIMEOUT_SECONDS must be between 0.5 and 30.0.")
        if not 1_000 <= self.DB_STATEMENT_TIMEOUT_MS <= 120_000:
            raise ValueError("DB_STATEMENT_TIMEOUT_MS must be between 1000 and 120000 ms.")
        if not 1_000 <= self.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS <= 300_000:
            raise ValueError(
                "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS must be between 1000 and 300000 ms."
            )
        if not 0.5 <= self.DB_HEALTHCHECK_TIMEOUT_SECONDS <= 15.0:
            raise ValueError("DB_HEALTHCHECK_TIMEOUT_SECONDS must be between 0.5 and 15.0.")
        if not 1 <= self.DB_POOL_SIZE <= 100:
            raise ValueError("DB_POOL_SIZE must be between 1 and 100.")
        if not 0 <= self.DB_MAX_OVERFLOW <= 100:
            raise ValueError("DB_MAX_OVERFLOW must be between 0 and 100.")
        if not 1.0 <= self.DB_POOL_TIMEOUT_SECONDS <= 60.0:
            raise ValueError("DB_POOL_TIMEOUT_SECONDS must be between 1.0 and 60.0 seconds.")
        if not 60 <= self.DB_POOL_RECYCLE_SECONDS <= 7200:
            raise ValueError("DB_POOL_RECYCLE_SECONDS must be between 60 and 7200 seconds.")

        backend_clean = (self.RATE_LIMIT_BACKEND or "").strip().lower()
        if backend_clean not in {"memory", "valkey"}:
            raise ValueError("RATE_LIMIT_BACKEND must be either 'memory' or 'valkey'.")
        self.RATE_LIMIT_BACKEND = backend_clean

        if not 0.1 <= self.VALKEY_SOCKET_TIMEOUT_SECONDS <= 10.0:
            raise ValueError("VALKEY_SOCKET_TIMEOUT_SECONDS must be between 0.1 and 10.0.")
        if not 0.1 <= self.VALKEY_CONNECT_TIMEOUT_SECONDS <= 10.0:
            raise ValueError("VALKEY_CONNECT_TIMEOUT_SECONDS must be between 0.1 and 10.0.")
        if not 1 <= self.VALKEY_MAX_CONNECTIONS <= 512:
            raise ValueError("VALKEY_MAX_CONNECTIONS must be between 1 and 512.")
        if not 100 <= self.RATE_LIMIT_MEMORY_MAX_KEYS <= 1_000_000:
            raise ValueError("RATE_LIMIT_MEMORY_MAX_KEYS must be between 100 and 1000000.")
        if not 100 <= self.RATE_LIMIT_FALLBACK_MAX_KEYS <= 100_000:
            raise ValueError("RATE_LIMIT_FALLBACK_MAX_KEYS must be between 100 and 100000.")
        if not self.RATE_LIMIT_KEY_PREFIX.strip() or len(self.RATE_LIMIT_KEY_PREFIX) > 64:
            raise ValueError("RATE_LIMIT_KEY_PREFIX must be 1 to 64 non-whitespace characters.")

        if self.RATE_LIMIT_BACKEND == "valkey":
            raw_valkey = (self.VALKEY_URL or "").strip()
            if not raw_valkey:
                raise ValueError("VALKEY_URL is required when RATE_LIMIT_BACKEND='valkey'.")
            parsed_valkey = urlparse(raw_valkey)
            if parsed_valkey.scheme not in {"redis", "rediss", "valkey", "valkeys"}:
                raise ValueError(
                    "VALKEY_URL must use redis://, rediss://, valkey://, or valkeys:// scheme."
                )
            if not parsed_valkey.hostname:
                raise ValueError("VALKEY_URL must include a valid hostname.")

        rate_limit_values = (
            self.RATE_LIMIT_LOGIN_MAX,
            self.RATE_LIMIT_LOGIN_WINDOW,
            self.RATE_LIMIT_LOGIN_FAILURE_MAX,
            self.RATE_LIMIT_LOGIN_FAILURE_WINDOW,
            self.RATE_LIMIT_REFRESH_MAX,
            self.RATE_LIMIT_REFRESH_WINDOW,
            self.RATE_LIMIT_CSRF_MAX,
            self.RATE_LIMIT_CSRF_WINDOW,
            self.RATE_LIMIT_REGISTER_MAX,
            self.RATE_LIMIT_REGISTER_WINDOW,
            self.RATE_LIMIT_LOGOUT_MAX,
            self.RATE_LIMIT_LOGOUT_WINDOW,
            self.RATE_LIMIT_GOOGLE_CONFIG_MAX,
            self.RATE_LIMIT_GOOGLE_CONFIG_WINDOW,
            self.RATE_LIMIT_AUTH_ME_MAX,
            self.RATE_LIMIT_AUTH_ME_WINDOW,
            self.RATE_LIMIT_ADMIN_READ_MAX,
            self.RATE_LIMIT_ADMIN_READ_WINDOW,
            self.RATE_LIMIT_ADMIN_MUTATION_MAX,
            self.RATE_LIMIT_ADMIN_MUTATION_WINDOW,
            self.RATE_LIMIT_DIRECTORY_PUBLIC_MAX,
            self.RATE_LIMIT_DIRECTORY_PUBLIC_WINDOW,
            self.RATE_LIMIT_DIRECTORY_SEARCH_MAX,
            self.RATE_LIMIT_DIRECTORY_SEARCH_WINDOW,
            self.RATE_LIMIT_OPERATOR_READ_MAX,
            self.RATE_LIMIT_OPERATOR_READ_WINDOW,
            self.RATE_LIMIT_OPERATOR_QUEUE_MUTATION_MAX,
            self.RATE_LIMIT_OPERATOR_QUEUE_MUTATION_WINDOW,
            self.RATE_LIMIT_OPERATIONS_MUTATION_MAX,
            self.RATE_LIMIT_OPERATIONS_MUTATION_WINDOW,
            self.RATE_LIMIT_CHECKIN_MAX,
            self.RATE_LIMIT_CHECKIN_WINDOW,
            self.RATE_LIMIT_CHECKIN_IP_MAX,
            self.RATE_LIMIT_CHECKIN_IP_WINDOW,
            self.RATE_LIMIT_POLL_SERVICE_MAX,
            self.RATE_LIMIT_POLL_SERVICE_WINDOW,
            self.RATE_LIMIT_POLL_SESSION_MAX,
            self.RATE_LIMIT_POLL_SESSION_WINDOW,
            self.RATE_LIMIT_POLL_SESSION_IP_MAX,
            self.RATE_LIMIT_POLL_SESSION_IP_WINDOW,
            self.RATE_LIMIT_VISIT_PLAN_MAX,
            self.RATE_LIMIT_VISIT_PLAN_WINDOW,
            self.RATE_LIMIT_OBSERVATION_MAX,
            self.RATE_LIMIT_OBSERVATION_WINDOW,
            self.RATE_LIMIT_OBSERVATION_IP_MAX,
            self.RATE_LIMIT_OBSERVATION_IP_WINDOW,
            self.RATE_LIMIT_OBSERVATION_SERVICE_USER_MAX,
            self.RATE_LIMIT_OBSERVATION_SERVICE_USER_WINDOW,
            self.RATE_LIMIT_OBSERVATION_SERVICE_MAX,
            self.RATE_LIMIT_OBSERVATION_SERVICE_WINDOW,
            self.RATE_LIMIT_REPORTS_READ_MAX,
            self.RATE_LIMIT_REPORTS_READ_WINDOW,
            self.RATE_LIMIT_REPORTS_EXPORT_MAX,
            self.RATE_LIMIT_REPORTS_EXPORT_WINDOW,
            self.RATE_LIMIT_ADMIN_ANALYTICS_MAX,
            self.RATE_LIMIT_ADMIN_ANALYTICS_WINDOW,
            self.RATE_LIMIT_DISPLAY_IP_MAX,
            self.RATE_LIMIT_DISPLAY_IP_WINDOW,
            self.RATE_LIMIT_DISPLAY_INVALID_IP_MAX,
            self.RATE_LIMIT_DISPLAY_INVALID_IP_WINDOW,
            self.RATE_LIMIT_DISPLAY_TOKEN_MAX,
            self.RATE_LIMIT_DISPLAY_TOKEN_WINDOW,
        )
        if any(val < 1 for val in rate_limit_values):
            raise ValueError("All rate limit counts and window seconds must be >= 1.")

        # 2. Validate TRUSTED_PROXIES entries and disallow broad/wildcard proxy trust
        for raw_proxy in self.TRUSTED_PROXIES:
            proxy = raw_proxy.strip()
            if not proxy or proxy == "*":
                raise ValueError("TRUSTED_PROXIES entries cannot be empty or wildcard '*'.")
            try:
                if "/" in proxy:
                    network = ipaddress.ip_network(proxy, strict=False)
                    if network.prefixlen == 0:
                        raise ValueError(f"Overly broad proxy network '{proxy}' is forbidden.")
                    if (network.version == 4 and network.prefixlen < 8) or (
                        network.version == 6 and network.prefixlen < 16
                    ):
                        raise ValueError(f"Overly broad proxy CIDR '{proxy}' is forbidden.")
                else:
                    ipaddress.ip_address(proxy)
            except ValueError as exc:
                raise ValueError(f"Invalid TRUSTED_PROXIES entry '{raw_proxy}': {exc}") from exc

        if self.TRUST_PROXY_HEADERS and not [p for p in self.TRUSTED_PROXIES if p.strip()]:
            raise ValueError(
                "TRUST_PROXY_HEADERS=True requires at least one entry in TRUSTED_PROXIES."
            )

        # 2b. Validate optional DISPLAY_BASE_URL & PUBLIC_APP_BASE_URL (clean origin only)
        def _validate_origin_setting(name: str, raw_value: str | None) -> str | None:
            if raw_value is None:
                return None
            cleaned = raw_value.strip()
            if not cleaned:
                return None
            if "*" in cleaned:
                raise ValueError(f"{name} cannot contain wildcards.")
            parsed_url = urlparse(cleaned)
            if parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
                raise ValueError(f"{name} must be an explicit http:// or https:// origin.")
            if parsed_url.path not in ("", "/") or parsed_url.query or parsed_url.fragment:
                raise ValueError(f"{name} must not contain path, query, or fragment components.")
            if parsed_url.username or parsed_url.password:
                raise ValueError(f"{name} must not contain embedded credentials.")
            if self.ENVIRONMENT in ("production", "staging"):
                if parsed_url.scheme != "https":
                    raise ValueError(f"{name} must use https:// in {self.ENVIRONMENT} environment.")
                host = (parsed_url.hostname or "").lower()
                # Denylist rejecting unspecified/loopback host, not a listener bind.
                if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or (  # nosec B104
                    host.endswith(".local")
                ):
                    raise ValueError(
                        f"{name} cannot use localhost/loopback host in "
                        f"{self.ENVIRONMENT} environment."
                    )
            return f"{parsed_url.scheme}://{parsed_url.netloc}"

        self.DISPLAY_BASE_URL = _validate_origin_setting("DISPLAY_BASE_URL", self.DISPLAY_BASE_URL)
        self.PUBLIC_APP_BASE_URL = _validate_origin_setting(
            "PUBLIC_APP_BASE_URL", self.PUBLIC_APP_BASE_URL
        )

        # 3. Strict fail-closed validation in staging and production
        insecure_defaults = {
            "dev-insecure-secret-key-replace-in-production-min-32-chars-long!",
            "your_cryptographically_secure_auth_secret_key_min_32_chars!",
            "replace-with-secret-reference-value",
            "replace-with-secrets-manager-value",
            "replace_with_new_cryptographically_secure_secret_min_32_chars",
            "secret",
            "changeme",
            "password",
        }
        if self.ENVIRONMENT in ("production", "staging"):
            if self.DEBUG:
                raise ValueError(f"DEBUG must be False in {self.ENVIRONMENT} environment.")
            if not self.RATE_LIMIT_ENABLED:
                raise ValueError(
                    f"RATE_LIMIT_ENABLED must be True in {self.ENVIRONMENT} environment."
                )

            secret = (self.AUTH_SECRET_KEY or "").strip()
            if not secret or secret in insecure_defaults:
                raise ValueError(
                    "Production/staging environment requires a non-default, "
                    "secure AUTH_SECRET_KEY. Current value is insecure, a template placeholder, "
                    "or default."
                )
            key_lower = secret.lower()
            placeholder_patterns = ("replace", "placeholder", "changeme", "your_", "example")
            if any(pattern in key_lower for pattern in placeholder_patterns):
                raise ValueError(
                    "Production/staging environment requires a newly generated, "
                    "cryptographically secure AUTH_SECRET_KEY. "
                    "Template placeholders and default strings are strictly non-deployable."
                )
            if len(secret) < 32:
                raise ValueError(
                    f"AUTH_SECRET_KEY must be at least 32 characters in {self.ENVIRONMENT} mode."
                )
            if len(set(secret)) < 10:
                raise ValueError(
                    "AUTH_SECRET_KEY has insufficient character entropy in "
                    f"{self.ENVIRONMENT} mode."
                )

            # Fail closed on missing, wildcard, localhost, non-HTTPS, or malformed CORS origins
            if not self.ALLOWED_ORIGINS:
                raise ValueError(
                    f"ALLOWED_ORIGINS must not be empty in {self.ENVIRONMENT} environment."
                )
            # Denylist rejecting unspecified/loopback host, not a listener bind.
            disallowed_hosts = {"localhost", "127.0.0.1", "0.0.0.0", "::1"}  # nosec B104
            for origin in self.ALLOWED_ORIGINS:
                origin_clean = origin.strip()
                if not origin_clean or "*" in origin_clean:
                    raise ValueError(
                        f"Wildcard or empty ALLOWED_ORIGINS entry '{origin}' is forbidden in "
                        f"{self.ENVIRONMENT} environment."
                    )
                parsed = urlparse(origin_clean)
                if parsed.scheme != "https" or not parsed.netloc:
                    raise ValueError(
                        f"ALLOWED_ORIGINS entry '{origin}' must use explicit https:// origin in "
                        f"{self.ENVIRONMENT} environment."
                    )
                if parsed.path not in ("", "/") or parsed.query or parsed.fragment:
                    raise ValueError(
                        f"ALLOWED_ORIGINS entry '{origin}' must not contain path, query, or "
                        "fragment components."
                    )
                hostname = (parsed.hostname or "").lower()
                if hostname in disallowed_hosts or hostname.endswith(".local"):
                    raise ValueError(
                        f"Localhost/loopback ALLOWED_ORIGINS entry '{origin}' is forbidden in "
                        f"{self.ENVIRONMENT} environment."
                    )

            if self.GOOGLE_AUTH_ENABLED:
                client_id = (self.GOOGLE_CLIENT_ID or "").strip()
                invalid_google_ids = {"", "your-google-client-id", "placeholder", "changeme"}
                if client_id.lower() in invalid_google_ids or any(
                    p in client_id.lower()
                    for p in ("your-google", "placeholder", "changeme", "replace")
                ):
                    raise ValueError(
                        f"GOOGLE_CLIENT_ID must be configured in {self.ENVIRONMENT} "
                        "mode when GOOGLE_AUTH_ENABLED is True."
                    )
            if self.RATE_LIMIT_BACKEND != "valkey":
                raise ValueError(
                    f"RATE_LIMIT_BACKEND must be 'valkey' in {self.ENVIRONMENT} environment; "
                    "silent fallback to in-memory rate limiting is prohibited."
                )
            if self.DIRECTORY_ALLOW_SIMULATED_PUBLIC:
                raise ValueError(
                    f"DIRECTORY_ALLOW_SIMULATED_PUBLIC cannot be True in {self.ENVIRONMENT} "
                    "environment."
                )
        return self

    @property
    def normalized_valkey_url(self) -> str | None:
        """Converts valkey:// and valkeys:// URLs to redis:// and rediss:// for redis-py."""
        if not self.VALKEY_URL:
            return None
        url = self.VALKEY_URL.strip()
        if url.startswith("valkeys://"):
            return "rediss://" + url[len("valkeys://") :]
        if url.startswith("valkey://"):
            return "redis://" + url[len("valkey://") :]
        return url

    @property
    def refresh_cookie_secure(self) -> bool:
        """Enforces Secure cookies in staging/production; allows HTTP only in dev/test."""
        if self.ENVIRONMENT in ("production", "staging"):
            return True
        return bool(self.AUTH_COOKIE_SECURE)

    @property
    def auth_cookie_path(self) -> str:
        """Restrictive URL path covering refresh and logout authentication endpoints."""
        api_prefix = self.API_V1_STR.rstrip("/") or "/api/v1"
        return f"{api_prefix}/auth"

    @property
    def async_database_url(self) -> str:
        """SQLAlchemy asynchronous database connection string."""
        if self.DATABASE_URL:
            url = self.DATABASE_URL.strip()
            if url.startswith("postgres://"):
                url = url.replace("postgres://", "postgresql://", 1)
            if url.startswith("postgresql://"):
                return url.replace("postgresql://", "postgresql+asyncpg://", 1)
            elif url.startswith("postgresql+psycopg://"):
                return url.replace("postgresql+psycopg://", "postgresql+asyncpg://", 1)
            return url
        user = quote_plus(self.POSTGRES_USER)
        password = quote_plus(self.POSTGRES_PASSWORD)
        return (
            f"postgresql+asyncpg://{user}:{password}"
            f"@{self.POSTGRES_SERVER}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )

    @property
    def sync_database_url(self) -> str:
        """SQLAlchemy synchronous database connection string for migrations."""
        if self.DATABASE_URL:
            url = self.DATABASE_URL.strip()
            if url.startswith("postgres://"):
                url = url.replace("postgres://", "postgresql://", 1)
            if url.startswith("postgresql+asyncpg://"):
                return url.replace("postgresql+asyncpg://", "postgresql+psycopg://", 1)
            elif url.startswith("postgresql://"):
                return url.replace("postgresql://", "postgresql+psycopg://", 1)
            return url
        user = quote_plus(self.POSTGRES_USER)
        password = quote_plus(self.POSTGRES_PASSWORD)
        return (
            f"postgresql+psycopg://{user}:{password}"
            f"@{self.POSTGRES_SERVER}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )


@lru_cache
def get_settings() -> Settings:
    """Singleton getter for application settings."""
    return Settings()
