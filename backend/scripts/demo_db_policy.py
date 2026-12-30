"""Fail-closed database-target authorization policy for ABC College demo CLI tooling.

Implements founder-approved policies D-07, D-08, and D-09:
- D-07: Only dedicated demo databases are eligible for direct demo CLI access:
  - canonical `development` (`development`, `dev`, `local`) -> `queless_demo`
  - canonical `test` (`test`, `testing`) -> `queless_demo_test`
- D-08: Combined authorization across explicit environment validation, static
  target validation, environment/database pairing, explicit `--expected-db`
  confirmation for mutations, live `current_database()` verification, and a
  protected read-only database-resident authorization marker.
- D-09: Remote database targets are prohibited with no override or bypass flag.

Design invariants:
- Zero `app.*` or `sqlalchemy` imports at module load time (preserves R1 lazy init).
- Reuses `python-dotenv`'s `parse_stream` for safe non-executing dotenv parsing.
- Uses stdlib URL/IP parsing for static validation and lazy `sqlalchemy.text` for
  live read-only identity/marker verification on the caller's exact session.
- Never echoes raw DSNs, usernames, passwords, tokens, driver payloads, or
  unrecognized user-supplied values in error messages.
"""

from __future__ import annotations

import contextlib
import io
import ipaddress
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from dotenv.parser import parse_stream

ALLOWED_ENV_DATABASE_MAP: Mapping[str, str] = {
    "development": "queless_demo",
    "test": "queless_demo_test",
}
APPROVED_DEMO_DATABASES: frozenset[str] = frozenset(ALLOWED_ENV_DATABASE_MAP.values())
FORBIDDEN_DEMO_DATABASES: frozenset[str] = frozenset(
    {
        "queless_db",
        "queless_test",
        "queless_pytest_tmp",
        "postgres",
        "template0",
        "template1",
        "master",
        "model",
        "msdb",
        "defaultdb",
        "main",
        "prod",
        "production",
        "staging",
    }
)
ALLOWED_POSTGRES_SCHEMES: frozenset[str] = frozenset(
    {
        "postgresql",
        "postgres",
        "postgresql+asyncpg",
        "postgresql+psycopg",
    }
)
LOCAL_LOOPBACK_HOSTS: frozenset[str] = frozenset({"localhost", "127.0.0.1", "::1"})
DOCKER_COMPOSE_DB_HOST = "postgres"
DEFAULT_POSTGRES_PORT = 5432

# Protected schema-qualified authorization marker contract (provisioned in Stage B).
MARKER_SCHEMA = "qb_demo_meta"
MARKER_TABLE = "authorization_marker"
MARKER_APPLICATION_ID = "queuelessbharat"
MARKER_PURPOSE = "abc_college_local_demo"
MARKER_VERSION = 1

# Fixed, non-interpolated read-only SQL statements (no search_path reliance).
CURRENT_DATABASE_SQL = "SELECT current_database()"
MARKER_QUERY_SQL = (
    "SELECT application_id, database_name, environment, purpose, marker_version, is_authorized "
    "FROM qb_demo_meta.authorization_marker"
)

_TARGET_KEYS: frozenset[str] = frozenset(
    {"database_url", "postgres_server", "postgres_port", "postgres_db"}
)
_ROUTING_OVERRIDE_KEYS: frozenset[str] = frozenset(
    {"pghost", "pghostaddr", "pgport", "pgdatabase", "pgservice", "pgservicefile", "pgoptions"}
)
_WATCHED_KEY_RE = re.compile(
    r"^\s*(?:export\s+)?(database_url|postgres_server|postgres_port|postgres_db|"
    r"pghost|pghostaddr|pgport|pgdatabase|pgservice|pgservicefile|pgoptions)\s*=",
    re.IGNORECASE,
)


class DemoDatabaseAuthorizationError(RuntimeError):
    """Raised when database-target authorization fails (sanitized, fail-closed)."""


@dataclass(frozen=True)
class AuthorizedDemoTarget:
    """Validated effective local database target for a single demo CLI run."""

    canonical_env: str
    host: str
    port: int
    database: str
    via_database_url: bool


def _safe_db_label(db_name: str | None) -> str:
    if db_name is None or db_name == "":
        return "<empty>"
    if db_name in APPROVED_DEMO_DATABASES or db_name in FORBIDDEN_DEMO_DATABASES:
        return repr(db_name)
    return "<redacted database name>"


def _safe_host_label(host: str | None) -> str:
    cleaned = (host or "").strip().lower()
    if not cleaned:
        return "<empty>"
    if cleaned in LOCAL_LOOPBACK_HOSTS or cleaned == DOCKER_COMPOSE_DB_HOST:
        return repr(cleaned)
    return "<redacted host>"


def _normalize_host(raw_host: str, *, source_name: str) -> str:
    cleaned = raw_host.strip().lower()
    if not cleaned:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an empty database host."
        )
    if any(ch in cleaned for ch in (",", " ", "\t", "\r", "\n", ";", "/", "?", "#", "@")):
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an ambiguous or "
            "multi-destination database host."
        )
    # Strip enclosing IPv6 brackets when supplied as a standalone host string.
    if cleaned.startswith("[") and cleaned.endswith("]"):
        cleaned = cleaned[1:-1]
    elif "[" in cleaned or "]" in cleaned:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares a malformed "
            "IPv6 database host."
        )
    # Canonicalize IP literals (e.g., 0:0:0:0:0:0:0:1 -> ::1).
    try:
        ip_obj = ipaddress.ip_address(cleaned)
        return str(ip_obj)
    except ValueError:
        return cleaned


def _validate_host_eligibility(
    host: str,
    *,
    docker_context_verified: bool,
) -> None:
    if host in LOCAL_LOOPBACK_HOSTS:
        return
    if host == DOCKER_COMPOSE_DB_HOST:
        if docker_context_verified:
            return
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: Docker Compose host 'postgres' is not yet "
            "eligible without verified local container context provisioning (Stage B)."
        )
    raise DemoDatabaseAuthorizationError(
        f"Demo database authorization refused: unsupported or remote database host "
        f"{_safe_host_label(host)}. Only approved local loopback hosts "
        "('localhost', '127.0.0.1', '::1') are allowed."
    )


def _parse_port(raw_port: str | int | None, *, source_name: str) -> int:
    if raw_port is None:
        return DEFAULT_POSTGRES_PORT
    if isinstance(raw_port, bool):
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an invalid port."
        )
    text_port = str(raw_port).strip()
    if not text_port or not text_port.isdigit():
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an invalid port."
        )
    port = int(text_port)
    if not 1 <= port <= 65535:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an out-of-range port."
        )
    return port


def _validate_exact_db_name(raw_db: str | None, *, source_name: str) -> str:
    """Validates a database identity without trimming or case conversion."""
    if raw_db is None or raw_db == "":
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an empty database name."
        )
    if not isinstance(raw_db, str):
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares a malformed "
            "database identity."
        )
    if raw_db != raw_db.strip():
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares a noncanonical "
            "database identity with leading or trailing whitespace."
        )
    if any(ch in raw_db for ch in ("/", "?", "#", ",", " ", "\t", "\r", "\n", ";", "%")):
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares a malformed "
            "database identity."
        )
    return raw_db


def _parse_database_url(raw_url: str, *, source_name: str) -> tuple[str, int, str]:
    """Parses a PostgreSQL URL strictly without ever echoing raw URL contents."""
    if not raw_url:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an empty DATABASE_URL."
        )
    if raw_url != raw_url.strip():
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares a DATABASE_URL "
            "with leading or trailing whitespace."
        )
    cleaned = raw_url
    if any(ch in cleaned for ch in ("\r", "\n", "\t", " ")):
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares a malformed DATABASE_URL."
        )
    try:
        parts = urlsplit(cleaned)
    except ValueError as exc:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} declares an unparseable "
            "DATABASE_URL."
        ) from exc

    scheme = (parts.scheme or "").strip().lower()
    if scheme not in ALLOWED_POSTGRES_SCHEMES:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} uses an unsupported "
            "DATABASE_URL scheme."
        )
    if parts.query or parts.fragment:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL must not contain "
            "query parameters or fragments (unsupported connection-routing options)."
        )
    if not parts.netloc:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL is missing a host."
        )

    # Extract authority hostport after any userinfo without ever logging userinfo.
    hostport = parts.netloc.rsplit("@", 1)[-1]
    if "," in hostport:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL declares "
            "multiple or ambiguous hosts."
        )
    try:
        raw_hostname = parts.hostname
        raw_port = parts.port
    except ValueError as exc:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL declares "
            "an invalid host or port."
        ) from exc

    if raw_hostname is None or not raw_hostname.strip():
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL is missing a host."
        )

    host = _normalize_host(raw_hostname, source_name=f"{source_name} DATABASE_URL")
    port = _parse_port(raw_port, source_name=f"{source_name} DATABASE_URL")

    raw_path = parts.path or ""
    if not raw_path.startswith("/") or raw_path == "/":
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL is missing "
            "a database name."
        )
    db_segment = raw_path[1:]
    if unquote(db_segment) != db_segment:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} DATABASE_URL uses an "
            "ambiguous or percent-encoded database identity."
        )
    database = _validate_exact_db_name(db_segment, source_name=f"{source_name} DATABASE_URL")
    return host, port, database


def _extract_db_declarations_from_file(env_file: Path, *, source_name: str) -> dict[str, list[str]]:
    if not env_file.is_file():
        return {}
    try:
        content = env_file.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: unable to read {source_name} "
            f"({type(exc).__name__})."
        ) from exc

    found: dict[str, list[str]] = {}
    for binding in parse_stream(io.StringIO(content)):
        if binding.error:
            raw_line = binding.original.string if binding.original is not None else ""
            if _WATCHED_KEY_RE.match(raw_line):
                raise DemoDatabaseAuthorizationError(
                    f"Demo database authorization refused: {source_name} contains a "
                    "malformed or ambiguous database target declaration."
                )
            continue
        if binding.key is None:
            continue
        key_lower = binding.key.strip().lower()
        if key_lower in _ROUTING_OVERRIDE_KEYS:
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: {source_name} sets unsupported "
                "libpq connection-routing variable."
            )
        if key_lower in _TARGET_KEYS:
            found.setdefault(key_lower, []).append(
                binding.value if binding.value is not None else ""
            )
    return found


def _extract_db_declarations_from_environ(environ: Mapping[str, str]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for key, val in environ.items():
        key_lower = key.strip().lower()
        if key_lower in _ROUTING_OVERRIDE_KEYS:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: process environment sets unsupported "
                "libpq connection-routing variable."
            )
        if key_lower in _TARGET_KEYS:
            found.setdefault(key_lower, []).append(val)
    return found


def _resolve_single_key(
    source_name: str,
    key_lower: str,
    values: list[str],
) -> tuple[str, int, str] | str | int:
    if len(values) > 1:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: {source_name} contains {len(values)} "
            f"duplicate or ambiguous {key_lower.upper()} declarations."
        )
    raw = values[0]
    if key_lower == "database_url":
        return _parse_database_url(raw, source_name=source_name)
    if key_lower == "postgres_server":
        return _normalize_host(raw, source_name=f"{source_name} POSTGRES_SERVER")
    if key_lower == "postgres_port":
        return _parse_port(raw, source_name=f"{source_name} POSTGRES_PORT")
    if key_lower == "postgres_db":
        return _validate_exact_db_name(raw, source_name=f"{source_name} POSTGRES_DB")
    raise DemoDatabaseAuthorizationError("Demo database authorization refused: unexpected key.")


def _validate_env_db_pairing(canonical_env: str, database: str) -> None:
    expected_db = ALLOWED_ENV_DATABASE_MAP.get(canonical_env)
    if expected_db is None:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: unauthorized canonical environment."
        )
    if database in FORBIDDEN_DEMO_DATABASES:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: database {_safe_db_label(database)} is "
            "prohibited for direct ABC College demo CLI operations."
        )
    if database not in APPROVED_DEMO_DATABASES:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: unrecognized database "
            f"{_safe_db_label(database)}. Eligible databases only: "
            f"{sorted(APPROVED_DEMO_DATABASES)}."
        )
    if database != expected_db:
        raise DemoDatabaseAuthorizationError(
            f"Demo database authorization refused: environment {canonical_env!r} requires "
            f"database {expected_db!r}, not {_safe_db_label(database)}."
        )


def validate_static_database_target(
    *,
    canonical_env: str,
    project_root: Path | None = None,
    backend_root: Path | None = None,
    environ: Mapping[str, str] | None = None,
    settings_database_url: str | None = None,
    settings_provided: bool = False,
    docker_context_verified: bool = False,
) -> AuthorizedDemoTarget:
    """Validates explicit, unambiguous, authorized local database target configuration."""
    env_map = os.environ if environ is None else environ

    url_targets: list[tuple[str, tuple[str, int, str]]] = []
    hosts: list[tuple[str, str]] = []
    ports: list[tuple[str, int]] = []
    dbs: list[tuple[str, str]] = []

    sources: list[tuple[str, dict[str, list[str]]]] = [
        ("process environment", _extract_db_declarations_from_environ(env_map))
    ]
    seen_files: set[Path] = set()
    file_candidates: list[tuple[str, Path]] = []
    if backend_root is not None:
        file_candidates.append(("backend/.env", backend_root / ".env"))
    if project_root is not None:
        file_candidates.append((".env", project_root / ".env"))

    for source_name, env_path in file_candidates:
        try:
            real_path = env_path.resolve()
        except OSError:
            real_path = env_path
        if real_path in seen_files:
            continue
        seen_files.add(real_path)
        sources.append(
            (source_name, _extract_db_declarations_from_file(env_path, source_name=source_name))
        )

    for source_name, declarations in sources:
        for key_lower, vals in declarations.items():
            resolved = _resolve_single_key(source_name, key_lower, vals)
            if key_lower == "database_url":
                assert isinstance(resolved, tuple)
                url_targets.append((source_name, resolved))
            elif key_lower == "postgres_server":
                assert isinstance(resolved, str)
                hosts.append((source_name, resolved))
            elif key_lower == "postgres_port":
                assert isinstance(resolved, int)
                ports.append((source_name, resolved))
            elif key_lower == "postgres_db":
                assert isinstance(resolved, str)
                dbs.append((source_name, resolved))

    # Reject conflicting declarations across distinct sources.
    if len({t for _, t in url_targets}) > 1:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: conflicting DATABASE_URL declarations "
            "across configuration sources."
        )
    if len({h for _, h in hosts}) > 1:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: conflicting POSTGRES_SERVER declarations "
            "across configuration sources."
        )
    if len({p for _, p in ports}) > 1:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: conflicting POSTGRES_PORT declarations "
            "across configuration sources."
        )
    if len({d for _, d in dbs}) > 1:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: conflicting POSTGRES_DB declarations "
            "across configuration sources."
        )

    via_database_url = bool(url_targets)
    if via_database_url:
        eff_host, eff_port, eff_db = url_targets[0][1]
        if hosts and hosts[0][1] != eff_host:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: DATABASE_URL host disagrees with "
                "explicitly declared POSTGRES_SERVER."
            )
        if ports and ports[0][1] != eff_port:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: DATABASE_URL port disagrees with "
                "explicitly declared POSTGRES_PORT."
            )
        if dbs and dbs[0][1] != eff_db:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: DATABASE_URL database disagrees with "
                "explicitly declared POSTGRES_DB."
            )
    else:
        if not dbs:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: explicit database target is required "
                "(set DATABASE_URL or POSTGRES_DB + POSTGRES_SERVER). Application defaults "
                "cannot satisfy this requirement."
            )
        if not hosts:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: explicit POSTGRES_SERVER is required "
                "when DATABASE_URL is unset. Application defaults cannot satisfy this requirement."
            )
        eff_host = hosts[0][1]
        eff_port = ports[0][1] if ports else DEFAULT_POSTGRES_PORT
        eff_db = dbs[0][1]

    if settings_provided:
        if not settings_database_url:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: resolved application database URL "
                "is unavailable."
            )
        s_host, s_port, s_db = _parse_database_url(
            settings_database_url, source_name="application settings"
        )
        if (s_host, s_port, s_db) != (eff_host, eff_port, eff_db):
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: resolved application database target "
                "disagrees with explicit configuration sources."
            )

    _validate_host_eligibility(eff_host, docker_context_verified=docker_context_verified)
    _validate_env_db_pairing(canonical_env, eff_db)

    return AuthorizedDemoTarget(
        canonical_env=canonical_env,
        host=eff_host,
        port=eff_port,
        database=eff_db,
        via_database_url=via_database_url,
    )


def validate_cli_db_confirmation(
    *,
    command: str,
    expected_db: str | None,
    authorized_target: AuthorizedDemoTarget,
) -> str:
    """Enforces exact `--expected-db` confirmation for mutating commands."""
    if command in ("seed", "reset"):
        if not isinstance(expected_db, str) or expected_db == "":
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: --expected-db is required for "
                f"'{command}' (expected {authorized_target.database!r})."
            )
        if expected_db != authorized_target.database:
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: --expected-db "
                f"{_safe_db_label(expected_db)} does not match authorized target "
                f"{authorized_target.database!r}."
            )
        return expected_db

    if expected_db is not None:
        if not isinstance(expected_db, str) or expected_db != authorized_target.database:
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: --expected-db "
                f"{_safe_db_label(expected_db)} does not match authorized target "
                f"{authorized_target.database!r}."
            )
        return expected_db
    return authorized_target.database


def _validate_marker_row(
    row: Any,
    *,
    authorized_target: AuthorizedDemoTarget,
    expected_db: str,
) -> None:
    if row is None or len(row) != 6:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker record is malformed."
        )
    app_id, db_name, marker_env, purpose, version, is_authorized = row

    if not isinstance(app_id, str) or app_id.strip() != MARKER_APPLICATION_ID:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker application identity "
            "is invalid."
        )
    if not isinstance(db_name, str) or db_name != expected_db:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker database identity "
            "does not match the target database."
        )
    if not isinstance(marker_env, str) or marker_env.strip().lower() != (
        authorized_target.canonical_env
    ):
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker environment does not "
            "match the authorized environment."
        )
    if not isinstance(purpose, str) or purpose.strip() != MARKER_PURPOSE:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker purpose is invalid."
        )
    if isinstance(version, bool) or not isinstance(version, int) or version != MARKER_VERSION:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker version is unsupported."
        )
    if is_authorized is not True:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: authorization marker is disabled."
        )


async def verify_live_database_authorization(
    session: Any,
    *,
    authorized_target: AuthorizedDemoTarget,
    expected_db: str,
) -> str:
    """Verifies live `current_database()` and protected marker on the SAME session.

    Executes strictly read-only queries with autoflush disabled and never commits.
    Raises sanitized `DemoDatabaseAuthorizationError` on any mismatch, missing
    marker, ambiguity, permission error, or query failure.
    """
    from sqlalchemy import text

    if not isinstance(expected_db, str) or expected_db != authorized_target.database:
        raise DemoDatabaseAuthorizationError(
            "Demo database authorization refused: expected database does not match "
            "validated target."
        )

    no_autoflush_cm = getattr(session, "no_autoflush", contextlib.nullcontext())
    with no_autoflush_cm:
        # 1. Verify live connected database identity.
        try:
            id_result = await session.execute(text(CURRENT_DATABASE_SQL))
            actual_db = id_result.scalar()
        except Exception as exc:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: unable to verify live database "
                f"identity ({type(exc).__name__})."
            ) from exc

        if not actual_db or not isinstance(actual_db, str):
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: live database identity is empty or invalid."
            )
        if actual_db != expected_db:
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: live database identity "
                f"{_safe_db_label(actual_db)} does not match authorized target "
                f"{authorized_target.database!r}."
            )

        # 2. Verify protected schema-qualified authorization marker (exactly one valid row).
        try:
            marker_result = await session.execute(text(MARKER_QUERY_SQL))
            rows = marker_result.fetchall()
        except Exception as exc:
            raise DemoDatabaseAuthorizationError(
                "Demo database authorization refused: unable to verify protected authorization "
                f"marker {MARKER_SCHEMA}.{MARKER_TABLE} ({type(exc).__name__})."
            ) from exc

        if not rows:
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: missing authorization marker record "
                f"in {MARKER_SCHEMA}.{MARKER_TABLE}."
            )
        if len(rows) > 1:
            raise DemoDatabaseAuthorizationError(
                f"Demo database authorization refused: multiple ({len(rows)}) ambiguous "
                f"authorization marker records found in {MARKER_SCHEMA}.{MARKER_TABLE}."
            )

        _validate_marker_row(
            rows[0],
            authorized_target=authorized_target,
            expected_db=expected_db,
        )

    return actual_db
