"""Read-only Alembic schema compatibility checker and authorized locked migration runner.

Design invariants:
- Dynamically reads the Alembic migration graph (never hardcodes revision IDs).
- `check_schema_compatibility()` is strictly read-only and bounded by timeout.
- Never exposes credentials, DSNs, or raw driver exception payloads.
- Enforces Python-level migration authorization directly inside `run_locked_migrations()`
  (independent of shell launcher checks):
  - Rejects conflicting `DATABASE_URL` vs `POSTGRES_*`, duplicate env keys, and `PG*`
    libpq routing overrides.
  - Rejects system/UAT databases (`queueless_uat`, `postgres`, `template0`, `template1`).
  - `local-dev` mode requires explicit local/test `ENVIRONMENT`, loopback host, matching
    `expected_db`, approved env/DB pairing, and live `current_database()` confirmation.
  - Dedicated demo DBs (`queless_demo`, `queless_demo_test`) additionally enforce the
    QB-002-R2 protected `qb_demo_meta.authorization_marker` check (read-only).
  - `docker-entrypoint` mode requires explicit `RUN_MIGRATIONS=true`, explicit effective
    target, matching `expected_db`, and live `current_database()` confirmation.
- Uses bounded `pg_try_advisory_lock` with a validated timeout and guaranteed unlock
  cleanup only when the lock was actually acquired.
"""

from __future__ import annotations

import argparse
import asyncio
import ipaddress
import math
import os
import sys
import time
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("db.schema")

# Fixed 64-bit signed advisory lock ID dedicated to QueuelessBharat Alembic migrations.
MIGRATION_ADVISORY_LOCK_ID = 729104839201
DEFAULT_MIGRATION_LOCK_TIMEOUT_SECONDS = 30.0
MIN_MIGRATION_LOCK_TIMEOUT_SECONDS = 0.1
MAX_MIGRATION_LOCK_TIMEOUT_SECONDS = 300.0
_LOCK_POLL_INTERVAL_SECONDS = 0.15

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_ALEMBIC_INI = _BACKEND_ROOT / "alembic.ini"
_DEFAULT_MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"

_ALLOWED_POSTGRES_SCHEMES: frozenset[str] = frozenset(
    {"postgresql", "postgres", "postgresql+asyncpg", "postgresql+psycopg"}
)
_LOCAL_LOOPBACK_HOSTS: frozenset[str] = frozenset({"localhost", "127.0.0.1", "::1"})
_ROUTING_OVERRIDE_KEYS: frozenset[str] = frozenset(
    {"pghost", "pghostaddr", "pgport", "pgdatabase", "pgservice", "pgservicefile", "pgoptions"}
)
_SYSTEM_AND_PROTECTED_MIGRATE_DBS: frozenset[str] = frozenset(
    {"postgres", "template0", "template1", "master", "model", "msdb", "queueless_uat"}
)
_ENV_ALIASES: Mapping[str, str] = {
    "development": "development",
    "dev": "development",
    "local": "development",
    "test": "test",
    "testing": "test",
}
_LOCAL_DEV_ENV_DB_ALLOWLIST: Mapping[str, frozenset[str]] = {
    "development": frozenset({"queless_db", "queless_demo"}),
    "test": frozenset({"queless_test", "queless_demo_test"}),
}
_DEMO_DATABASES: frozenset[str] = frozenset({"queless_demo", "queless_demo_test"})

_DEMO_MARKER_QUERY_SQL = (
    "SELECT application_id, database_name, environment, purpose, marker_version, is_authorized "
    "FROM qb_demo_meta.authorization_marker"
)
_DEMO_MARKER_APPLICATION_ID = "queuelessbharat"
_DEMO_MARKER_PURPOSE = "abc_college_local_demo"
_DEMO_MARKER_VERSION = 1


class SchemaCompatibilityError(RuntimeError):
    """Raised during startup when the live database schema is incompatible."""


class MigrationAuthorizationError(RuntimeError):
    """Raised when a migration target is unauthorized or ambiguously configured."""


class MigrationLockTimeoutError(RuntimeError):
    """Raised when the PostgreSQL advisory migration lock cannot be acquired in time."""


@dataclass(frozen=True)
class SchemaCompatibilityResult:
    """Structured, non-sensitive result of a read-only schema compatibility check."""

    is_compatible: bool
    status: str  # "ok" | "outdated" | "uninitialized" | "unknown_revision" | "unavailable"
    current_revisions: tuple[str, ...]
    expected_heads: tuple[str, ...]
    pending_revisions: tuple[str, ...]
    safe_message: str


@dataclass(frozen=True)
class AuthorizedMigrationTarget:
    """Validated effective database target for an explicitly authorized migration."""

    mode: str  # "local-dev" | "docker-entrypoint"
    canonical_env: str
    host: str
    port: int
    database: str
    requires_demo_marker: bool


def validate_lock_timeout_seconds(raw_timeout: float | int | str | None) -> float:
    """Validates bounded migration advisory lock timeout seconds."""
    if raw_timeout is None:
        return DEFAULT_MIGRATION_LOCK_TIMEOUT_SECONDS
    if isinstance(raw_timeout, bool):
        raise MigrationAuthorizationError("Invalid migration lock timeout value.")
    try:
        val = float(raw_timeout)
    except (TypeError, ValueError) as exc:
        raise MigrationAuthorizationError("Invalid migration lock timeout value.") from exc
    if not math.isfinite(val):
        raise MigrationAuthorizationError("Migration lock timeout must be a finite number.")
    if not MIN_MIGRATION_LOCK_TIMEOUT_SECONDS <= val <= MAX_MIGRATION_LOCK_TIMEOUT_SECONDS:
        raise MigrationAuthorizationError(
            "Migration lock timeout must be between "
            f"{MIN_MIGRATION_LOCK_TIMEOUT_SECONDS} and {MAX_MIGRATION_LOCK_TIMEOUT_SECONDS}s."
        )
    return val


def _extract_single_env_key(env_map: Mapping[str, str], target_lower: str) -> str | None:
    matches = [val for key, val in env_map.items() if key.strip().lower() == target_lower]
    if not matches:
        return None
    if len(matches) > 1:
        raise MigrationAuthorizationError(
            f"Migration refused: duplicate case-variant {target_lower.upper()} declarations "
            "in process environment."
        )
    return matches[0]


def _normalize_host(raw_host: str, *, source: str) -> str:
    cleaned = raw_host.strip().lower()
    if not cleaned:
        raise MigrationAuthorizationError(f"Migration refused: {source} declares an empty host.")
    if any(ch in cleaned for ch in (",", " ", "\t", "\r", "\n", ";", "/", "?", "#", "@")):
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares an ambiguous or multi-destination host."
        )
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    elif "[" in cleaned or "]" in cleaned:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares a malformed IPv6 host."
        )
    try:
        return str(ipaddress.ip_address(cleaned))
    except ValueError:
        return cleaned


def _parse_port(raw_port: str | int | None, *, source: str) -> int:
    if raw_port is None:
        return 5432
    if isinstance(raw_port, bool):
        raise MigrationAuthorizationError(f"Migration refused: {source} declares an invalid port.")
    text_port = str(raw_port).strip()
    if not text_port or not text_port.isdigit():
        raise MigrationAuthorizationError(f"Migration refused: {source} declares an invalid port.")
    port = int(text_port)
    if not 1 <= port <= 65535:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares an out-of-range port."
        )
    return port


def _validate_db_name_exact(raw_db: str | None, *, source: str) -> str:
    if raw_db is None or raw_db == "":
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares an empty database name."
        )
    if raw_db != raw_db.strip() or any(
        ch in raw_db for ch in ("/", "?", "#", ",", " ", "\t", "\r", "\n", ";", "%")
    ):
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares a noncanonical or malformed database name."
        )
    return raw_db


def _parse_pg_url(raw_url: str, *, source: str) -> tuple[str, int, str]:
    if not raw_url or raw_url != raw_url.strip():
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares an empty or whitespace-padded database URL."
        )
    if any(ch in raw_url for ch in ("\r", "\n", "\t", " ")):
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares a malformed database URL."
        )
    try:
        parts = urlsplit(raw_url)
    except ValueError as exc:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} declares an unparseable database URL."
        ) from exc

    scheme = (parts.scheme or "").strip().lower()
    if scheme not in _ALLOWED_POSTGRES_SCHEMES:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} uses an unsupported database URL scheme."
        )
    if parts.query or parts.fragment:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL must not contain query parameters "
            "or fragments."
        )
    if not parts.netloc:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL is missing a host."
        )
    hostport = parts.netloc.rsplit("@", 1)[-1]
    if "," in hostport:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL declares multiple hosts."
        )
    try:
        raw_hostname = parts.hostname
        raw_port = parts.port
    except ValueError as exc:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL declares an invalid host or port."
        ) from exc
    if not raw_hostname:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL is missing a host."
        )

    host = _normalize_host(raw_hostname, source=source)
    port = _parse_port(raw_port, source=source)

    raw_path = parts.path or ""
    if not raw_path.startswith("/") or raw_path == "/":
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL is missing a database name."
        )
    db_seg = raw_path[1:]
    if unquote(db_seg) != db_seg:
        raise MigrationAuthorizationError(
            f"Migration refused: {source} database URL uses an encoded database identity."
        )
    database = _validate_db_name_exact(db_seg, source=source)
    return host, port, database


def authorize_migration_target(
    *,
    mode: str = "local-dev",
    expected_db: str | None = None,
    environ: Mapping[str, str] | None = None,
    settings_environment: str | None = None,
    settings_database_url: str | None = None,
    settings_provided: bool = False,
) -> AuthorizedMigrationTarget:
    """Validates explicit migration authorization independently of any shell launcher."""
    if mode not in {"local-dev", "docker-entrypoint"}:
        raise MigrationAuthorizationError(
            "Migration refused: unsupported migration authorization mode."
        )

    env_map = os.environ if environ is None else environ

    for key in env_map:
        if key.strip().lower() in _ROUTING_OVERRIDE_KEYS:
            raise MigrationAuthorizationError(
                "Migration refused: unsupported libpq connection-routing override detected."
            )

    raw_env = _extract_single_env_key(env_map, "environment")
    raw_url = _extract_single_env_key(env_map, "database_url")
    raw_host = _extract_single_env_key(env_map, "postgres_server")
    raw_port = _extract_single_env_key(env_map, "postgres_port")
    raw_db = _extract_single_env_key(env_map, "postgres_db")

    if mode == "docker-entrypoint":
        run_flag = (_extract_single_env_key(env_map, "run_migrations") or "").strip().lower()
        if run_flag != "true":
            raise MigrationAuthorizationError(
                "Migration refused: docker-entrypoint mode requires explicit RUN_MIGRATIONS=true."
            )

    if raw_env is None or not raw_env.strip():
        raise MigrationAuthorizationError(
            "Migration refused: ENVIRONMENT must be explicitly declared (no implicit defaults)."
        )
    env_clean = raw_env.strip().lower()
    if mode == "local-dev":
        canonical_env = _ENV_ALIASES.get(env_clean)
        if canonical_env is None:
            raise MigrationAuthorizationError(
                "Migration refused: local-dev migrations require an explicit development/test "
                "ENVIRONMENT."
            )
    else:
        if env_clean in _ENV_ALIASES:
            canonical_env = _ENV_ALIASES[env_clean]
        elif env_clean in {"staging", "production"}:
            canonical_env = env_clean
        else:
            raise MigrationAuthorizationError(
                "Migration refused: unsupported ENVIRONMENT for docker-entrypoint migration."
            )

    if raw_url is not None:
        eff_host, eff_port, eff_db = _parse_pg_url(raw_url, source="DATABASE_URL")
        if raw_host is not None and _normalize_host(raw_host, source="POSTGRES_SERVER") != eff_host:
            raise MigrationAuthorizationError(
                "Migration refused: DATABASE_URL host disagrees with POSTGRES_SERVER."
            )
        if raw_port is not None and _parse_port(raw_port, source="POSTGRES_PORT") != eff_port:
            raise MigrationAuthorizationError(
                "Migration refused: DATABASE_URL port disagrees with POSTGRES_PORT."
            )
        if raw_db is not None and _validate_db_name_exact(raw_db, source="POSTGRES_DB") != eff_db:
            raise MigrationAuthorizationError(
                "Migration refused: DATABASE_URL database disagrees with POSTGRES_DB."
            )
    else:
        if raw_db is None or raw_host is None:
            raise MigrationAuthorizationError(
                "Migration refused: explicit DATABASE_URL or POSTGRES_DB + POSTGRES_SERVER "
                "is required."
            )
        eff_host = _normalize_host(raw_host, source="POSTGRES_SERVER")
        eff_port = _parse_port(raw_port, source="POSTGRES_PORT")
        eff_db = _validate_db_name_exact(raw_db, source="POSTGRES_DB")

    if settings_provided:
        if settings_environment is None or settings_environment.strip().lower() != canonical_env:
            raise MigrationAuthorizationError(
                "Migration refused: resolved application ENVIRONMENT disagrees with explicit "
                "ENVIRONMENT."
            )
        if not settings_database_url:
            raise MigrationAuthorizationError(
                "Migration refused: resolved application database URL is unavailable."
            )
        s_host, s_port, s_db = _parse_pg_url(settings_database_url, source="application settings")
        if (s_host, s_port, s_db) != (eff_host, eff_port, eff_db):
            raise MigrationAuthorizationError(
                "Migration refused: resolved application database target disagrees with "
                "explicit configuration."
            )

    if eff_db in _SYSTEM_AND_PROTECTED_MIGRATE_DBS:
        raise MigrationAuthorizationError(
            "Migration refused: target database is protected from automatic migrations "
            "(use explicit reviewed migration commands for UAT/system databases)."
        )

    if expected_db is None or expected_db == "":
        raise MigrationAuthorizationError(
            "Migration refused: explicit --expected-db confirmation is required."
        )
    if expected_db != eff_db:
        raise MigrationAuthorizationError(
            "Migration refused: --expected-db does not match effective target database."
        )

    if mode == "local-dev":
        if eff_host not in _LOCAL_LOOPBACK_HOSTS:
            raise MigrationAuthorizationError(
                "Migration refused: local-dev automatic migration permits only loopback hosts "
                "('localhost', '127.0.0.1', '::1')."
            )
        allowed_dbs = _LOCAL_DEV_ENV_DB_ALLOWLIST.get(canonical_env, frozenset())
        if eff_db not in allowed_dbs:
            raise MigrationAuthorizationError(
                f"Migration refused: database is not authorized for local-dev migrations in "
                f"ENVIRONMENT={canonical_env!r}."
            )

    return AuthorizedMigrationTarget(
        mode=mode,
        canonical_env=canonical_env,
        host=eff_host,
        port=eff_port,
        database=eff_db,
        requires_demo_marker=eff_db in _DEMO_DATABASES,
    )


def _verify_sync_live_identity_and_marker(
    conn: Any,
    authorized: AuthorizedMigrationTarget,
) -> None:
    """Confirms live `current_database()` and (for demo DBs) read-only QB-002-R2 marker."""
    actual_db = conn.execute(text("SELECT current_database()")).scalar()
    if not isinstance(actual_db, str) or actual_db != authorized.database:
        raise MigrationAuthorizationError(
            "Migration refused: live connected database identity does not match authorized target."
        )

    if not authorized.requires_demo_marker:
        return

    try:
        rows = conn.execute(text(_DEMO_MARKER_QUERY_SQL)).fetchall()
    except Exception as exc:
        raise MigrationAuthorizationError(
            "Migration refused: unable to verify protected demo authorization marker "
            f"({type(exc).__name__})."
        ) from exc

    if len(rows) != 1 or len(rows[0]) != 6:
        raise MigrationAuthorizationError(
            "Migration refused: missing or ambiguous protected demo authorization marker."
        )
    app_id, db_name, marker_env, purpose, version, is_authorized = rows[0]
    if (
        not isinstance(app_id, str)
        or app_id.strip() != _DEMO_MARKER_APPLICATION_ID
        or not isinstance(db_name, str)
        or db_name != authorized.database
        or not isinstance(marker_env, str)
        or marker_env.strip().lower() != authorized.canonical_env
        or not isinstance(purpose, str)
        or purpose.strip() != _DEMO_MARKER_PURPOSE
        or isinstance(version, bool)
        or not isinstance(version, int)
        or version != _DEMO_MARKER_VERSION
        or is_authorized is not True
    ):
        raise MigrationAuthorizationError(
            "Migration refused: protected demo authorization marker does not authorize this target."
        )


def _build_alembic_config(alembic_ini_path: Path | None = None) -> Config:
    ini_path = alembic_ini_path or _DEFAULT_ALEMBIC_INI
    cfg = Config(str(ini_path))
    cfg.set_main_option("script_location", str(_DEFAULT_MIGRATIONS_DIR))
    return cfg


def load_migration_graph(
    alembic_ini_path: Path | None = None,
) -> tuple[tuple[str, ...], frozenset[str], ScriptDirectory]:
    """Reads expected head(s) and all known revisions from the Alembic script graph."""
    cfg = _build_alembic_config(alembic_ini_path)
    script = ScriptDirectory.from_config(cfg)
    heads = tuple(sorted(script.get_heads()))
    known = frozenset(rev.revision for rev in script.walk_revisions())
    return heads, known, script


def get_alembic_heads(alembic_ini_path: Path | None = None) -> tuple[str, ...]:
    """Returns the current Alembic head revision ID(s) dynamically."""
    heads, _, _ = load_migration_graph(alembic_ini_path)
    return heads


def evaluate_revision_compatibility(
    current_revisions: tuple[str, ...],
    *,
    alembic_ini_path: Path | None = None,
) -> SchemaCompatibilityResult:
    """Compares database revision(s) against the local Alembic migration graph."""
    expected_heads, known_revisions, script = load_migration_graph(alembic_ini_path)
    current_sorted = tuple(sorted(set(current_revisions)))

    if not expected_heads:
        return SchemaCompatibilityResult(
            is_compatible=False,
            status="unavailable",
            current_revisions=current_sorted,
            expected_heads=expected_heads,
            pending_revisions=(),
            safe_message=(
                "Database schema check failed: no Alembic head revisions found in migration graph."
            ),
        )

    if not current_sorted:
        return SchemaCompatibilityResult(
            is_compatible=False,
            status="uninitialized",
            current_revisions=current_sorted,
            expected_heads=expected_heads,
            pending_revisions=expected_heads,
            safe_message=(
                "Database schema is uninitialized (missing or empty alembic_version). "
                "Apply migrations via 'alembic upgrade head' before starting the server."
            ),
        )

    unknown = tuple(sorted(rev for rev in current_sorted if rev not in known_revisions))
    if unknown:
        return SchemaCompatibilityResult(
            is_compatible=False,
            status="unknown_revision",
            current_revisions=current_sorted,
            expected_heads=expected_heads,
            pending_revisions=(),
            safe_message=(
                f"Database schema reports unknown revision(s) {list(unknown)} not present in "
                "this codebase's Alembic migration history. Verify branch/database alignment; "
                "do not blindly stamp or reset the database."
            ),
        )

    if set(current_sorted) == set(expected_heads):
        return SchemaCompatibilityResult(
            is_compatible=True,
            status="ok",
            current_revisions=current_sorted,
            expected_heads=expected_heads,
            pending_revisions=(),
            safe_message="Database schema matches the expected Alembic head.",
        )

    pending: list[str] = []
    try:
        for rev in script.iterate_revisions(expected_heads, current_sorted):
            pending.append(rev.revision)
    except Exception:
        pending = []
    pending_tuple = tuple(reversed(pending))

    return SchemaCompatibilityResult(
        is_compatible=False,
        status="outdated",
        current_revisions=current_sorted,
        expected_heads=expected_heads,
        pending_revisions=pending_tuple,
        safe_message=(
            f"Database schema is incompatible: current revision(s) {list(current_sorted)}, "
            f"expected head(s) {list(expected_heads)} "
            f"({len(pending_tuple)} pending migration(s)). "
            "Apply reviewed migrations explicitly with 'alembic upgrade head' "
            "(or use scripts/start-dev.sh --migrate for isolated local dev databases)."
        ),
    )


async def check_schema_compatibility(
    *,
    db_engine: Any | None = None,
    timeout_seconds: float | None = None,
    alembic_ini_path: Path | None = None,
) -> SchemaCompatibilityResult:
    """Runs a bounded, read-only Alembic revision check against the live database."""
    settings = get_settings()
    timeout = (
        settings.DB_HEALTHCHECK_TIMEOUT_SECONDS if timeout_seconds is None else timeout_seconds
    )

    if db_engine is None:
        from app.db.session import engine as default_engine

        target_engine = default_engine
    else:
        target_engine = db_engine

    async def _probe() -> tuple[str, ...]:
        async with target_engine.connect() as conn:
            reg = (await conn.execute(text("SELECT to_regclass('alembic_version')"))).scalar()
            if reg is None:
                return ()
            rows = (await conn.execute(text("SELECT version_num FROM alembic_version"))).all()
            return tuple(str(r[0]) for r in rows if r and r[0])

    try:
        current_revs = await asyncio.wait_for(_probe(), timeout=timeout)
    except TimeoutError:
        heads = get_alembic_heads(alembic_ini_path)
        logger.warning("database_schema_check_timed_out", timeout_seconds=timeout)
        return SchemaCompatibilityResult(
            is_compatible=False,
            status="unavailable",
            current_revisions=(),
            expected_heads=heads,
            pending_revisions=(),
            safe_message=(
                f"Database schema check timed out after {timeout}s. "
                "Confirm PostgreSQL is reachable and healthy."
            ),
        )
    except Exception as exc:
        heads = get_alembic_heads(alembic_ini_path)
        logger.warning("database_schema_check_failed", error_type=type(exc).__name__)
        return SchemaCompatibilityResult(
            is_compatible=False,
            status="unavailable",
            current_revisions=(),
            expected_heads=heads,
            pending_revisions=(),
            safe_message=(
                f"Database schema check failed ({type(exc).__name__}). "
                "Confirm PostgreSQL connectivity and credentials."
            ),
        )

    return evaluate_revision_compatibility(current_revs, alembic_ini_path=alembic_ini_path)


async def assert_schema_compatible(
    *,
    db_engine: Any | None = None,
    timeout_seconds: float | None = None,
    alembic_ini_path: Path | None = None,
) -> SchemaCompatibilityResult:
    """Raises SchemaCompatibilityError with sanitized remediation guidance if incompatible."""
    result = await check_schema_compatibility(
        db_engine=db_engine,
        timeout_seconds=timeout_seconds,
        alembic_ini_path=alembic_ini_path,
    )
    if not result.is_compatible:
        logger.error(
            "database_schema_incompatible",
            schema_status=result.status,
            current_revisions=list(result.current_revisions),
            expected_heads=list(result.expected_heads),
            pending_count=len(result.pending_revisions),
        )
        raise SchemaCompatibilityError(result.safe_message)
    return result


def _acquire_advisory_lock_bounded(conn: Any, *, timeout_seconds: float) -> None:
    """Acquires the session advisory lock using bounded `pg_try_advisory_lock` polling."""
    deadline = time.monotonic() + timeout_seconds
    while True:
        acquired = bool(
            conn.execute(
                text("SELECT pg_try_advisory_lock(:lock_id)"),
                {"lock_id": MIGRATION_ADVISORY_LOCK_ID},
            ).scalar()
        )
        if acquired:
            return
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise MigrationLockTimeoutError(
                f"Timed out after {timeout_seconds:.1f}s waiting for migration advisory lock."
            )
        time.sleep(min(_LOCK_POLL_INTERVAL_SECONDS, remaining))


def run_locked_migrations(
    *,
    target: str = "head",
    mode: str = "local-dev",
    expected_db: str | None = None,
    lock_timeout_seconds: float | None = None,
    alembic_ini_path: Path | None = None,
    environ: Mapping[str, str] | None = None,
) -> int:
    """Authorizes target, acquires a bounded advisory lock, skips if at head, else migrates."""
    from alembic import command
    from sqlalchemy import create_engine

    try:
        raw_timeout: float | str | None = lock_timeout_seconds
        if raw_timeout is None:
            raw_timeout = os.environ.get("MIGRATION_LOCK_TIMEOUT_SECONDS")
        timeout = validate_lock_timeout_seconds(raw_timeout)
        settings = get_settings()
        authorized = authorize_migration_target(
            mode=mode,
            expected_db=expected_db,
            environ=environ,
            settings_environment=settings.ENVIRONMENT,
            settings_database_url=settings.sync_database_url,
            settings_provided=True,
        )
    except MigrationAuthorizationError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    sync_engine = create_engine(
        settings.sync_database_url,
        isolation_level="AUTOCOMMIT",
        connect_args={"connect_timeout": 5},
    )
    lock_acquired = False
    try:
        with sync_engine.connect() as lock_conn:
            _acquire_advisory_lock_bounded(lock_conn, timeout_seconds=timeout)
            lock_acquired = True
            try:
                _verify_sync_live_identity_and_marker(lock_conn, authorized)

                reg = lock_conn.execute(text("SELECT to_regclass('alembic_version')")).scalar()
                if reg is None:
                    current_revs: tuple[str, ...] = ()
                else:
                    rows = lock_conn.execute(text("SELECT version_num FROM alembic_version")).all()
                    current_revs = tuple(str(r[0]) for r in rows if r and r[0])

                pre_check = evaluate_revision_compatibility(
                    current_revs, alembic_ini_path=alembic_ini_path
                )
                if pre_check.is_compatible and target == "head":
                    print("Schema already at Alembic head; skipping migration.")
                    return 0

                if pre_check.status == "unknown_revision":
                    print(f"ERROR: {pre_check.safe_message}", file=sys.stderr)
                    return 1

                cfg = _build_alembic_config(alembic_ini_path)
                print(f"Applying Alembic upgrade to target '{target}'...")
                command.upgrade(cfg, target)

                # Confirm target database identity and post-upgrade revision under the same lock.
                _verify_sync_live_identity_and_marker(lock_conn, authorized)
                rows_after = lock_conn.execute(
                    text("SELECT version_num FROM alembic_version")
                ).all()
                revs_after = tuple(str(r[0]) for r in rows_after if r and r[0])
                post_check = evaluate_revision_compatibility(
                    revs_after, alembic_ini_path=alembic_ini_path
                )
                if target == "head" and not post_check.is_compatible:
                    print(
                        f"ERROR: Post-migration check failed: {post_check.safe_message}",
                        file=sys.stderr,
                    )
                    return 1
                print(f"Database migrations completed cleanly (revision: {list(revs_after)}).")
                return 0
            finally:
                if lock_acquired:
                    lock_conn.execute(
                        text("SELECT pg_advisory_unlock(:lock_id)"),
                        {"lock_id": MIGRATION_ADVISORY_LOCK_ID},
                    )
                    lock_acquired = False
    except (MigrationAuthorizationError, MigrationLockTimeoutError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(
            f"ERROR: Locked migration failed ({type(exc).__name__}). "
            "Raw database details suppressed.",
            file=sys.stderr,
        )
        return 1
    finally:
        sync_engine.dispose()


def _cli_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only Alembic schema compatibility checker and locked migrator."
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--check", action="store_true", help="Check schema compatibility (read-only)."
    )
    group.add_argument(
        "--migrate", action="store_true", help="Run authorized advisory-locked Alembic upgrade."
    )
    group.add_argument("--heads", action="store_true", help="Print dynamic Alembic head(s).")
    parser.add_argument("--target", default="head", help="Alembic target revision for --migrate.")
    parser.add_argument(
        "--mode",
        choices=("local-dev", "docker-entrypoint"),
        default="local-dev",
        help="Migration authorization mode (default: local-dev).",
    )
    parser.add_argument(
        "--expected-db",
        default=None,
        help="Required explicit confirmation matching the effective target database.",
    )
    parser.add_argument(
        "--lock-timeout",
        type=float,
        default=None,
        help="Bounded advisory lock timeout in seconds (default: 30.0).",
    )
    args = parser.parse_args(argv)

    if args.heads:
        print(" ".join(get_alembic_heads()))
        return 0

    if args.check:
        res = asyncio.run(check_schema_compatibility())
        if res.is_compatible:
            print(f"OK: schema compatible (revision: {list(res.current_revisions)})")
            return 0
        print(f"INCOMPATIBLE [{res.status}]: {res.safe_message}", file=sys.stderr)
        return 1

    return run_locked_migrations(
        target=args.target,
        mode=args.mode,
        expected_db=args.expected_db,
        lock_timeout_seconds=args.lock_timeout,
    )


if __name__ == "__main__":
    raise SystemExit(_cli_main())
