"""Database-independent unit tests for QB-002-R2 Stage A database-target authorization.

Covers:
- Approved local targets & environment/database pairings (D-07)
- Rejected targets, hosts, URLs, conflicts, duplicates, routing overrides (D-07/D-09)
- CLI `--expected-db` and `--confirm-reset-abc-college-demo` confirmations (D-08)
- Live `current_database()` & protected `qb_demo_meta.authorization_marker` checks (mocked only)
- Mutation prevention, execution ordering, same-session reuse, and autoflush suppression
- Secret/DSN/driver-payload sanitization in all error paths
- Wrapper argument forwarding and direct Python CLI static rejection before engine import

No real `.env` files are read, no database connections are opened, and no Docker commands run.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from scripts import seed_demo_abc_college as demo_seeder
from scripts.demo_db_policy import (
    MARKER_APPLICATION_ID,
    MARKER_PURPOSE,
    MARKER_VERSION,
    AuthorizedDemoTarget,
    DemoDatabaseAuthorizationError,
    validate_cli_db_confirmation,
    validate_static_database_target,
    verify_live_database_authorization,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
REAL_WRAPPER = REPO_ROOT / "scripts" / "demo_env.sh"
REAL_ENV_POLICY = REPO_ROOT / "backend" / "scripts" / "demo_env_policy.py"
REAL_DB_POLICY = REPO_ROOT / "backend" / "scripts" / "demo_db_policy.py"
REAL_SEEDER = REPO_ROOT / "backend" / "scripts" / "seed_demo_abc_college.py"


class _FakeResult:
    def __init__(self, *, scalar_val=None, rows=None) -> None:
        self._scalar = scalar_val
        self._rows = rows if rows is not None else []

    def scalar(self):
        return self._scalar

    def fetchall(self):
        return list(self._rows)


class _NoAutoflushCtx:
    def __init__(self, session: _FakeSession) -> None:
        self._session = session

    def __enter__(self):
        self._session.no_autoflush_active = True
        self._session.no_autoflush_entered = True
        return self

    def __exit__(self, exc_type, exc, tb):
        self._session.no_autoflush_active = False
        return False


class _FakeSession:
    def __init__(self, *, execute_fn=None) -> None:
        self._execute_fn = execute_fn
        self.calls: list[str] = []
        self.commit = AsyncMock()
        self.rollback = AsyncMock()
        self.no_autoflush_active = False
        self.no_autoflush_entered = False

    @property
    def no_autoflush(self):
        return _NoAutoflushCtx(self)

    async def execute(self, stmt, *args, **kwargs):
        sql = str(stmt)
        self.calls.append(sql)
        if self._execute_fn is None:
            raise AssertionError(f"Unexpected SQL execution: {sql}")
        return await self._execute_fn(sql, self)


class _FakeSessionContext:
    def __init__(self, session: _FakeSession) -> None:
        self._session = session

    async def __aenter__(self):
        return self._session

    async def __aexit__(self, exc_type, exc, tb):
        if exc_type is not None:
            await self._session.rollback()
        return False


def _valid_marker_row(
    *,
    app_id=MARKER_APPLICATION_ID,
    db_name="queless_demo",
    env="development",
    purpose=MARKER_PURPOSE,
    version=MARKER_VERSION,
    is_authorized=True,
):
    return (app_id, db_name, env, purpose, version, is_authorized)


def _make_target(
    *,
    canonical_env: str = "development",
    host: str = "127.0.0.1",
    port: int = 5432,
    database: str = "queless_demo",
    via_database_url: bool = True,
) -> AuthorizedDemoTarget:
    return AuthorizedDemoTarget(
        canonical_env=canonical_env,
        host=host,
        port=port,
        database=database,
        via_database_url=via_database_url,
    )


# ---------------------------------------------------------------------------
# A. Approved targets
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("canonical_env", "db_name", "host", "expected_host"),
    [
        ("development", "queless_demo", "localhost", "localhost"),
        ("development", "queless_demo", "127.0.0.1", "127.0.0.1"),
        ("development", "queless_demo", "::1", "::1"),
        ("development", "queless_demo", "[::1]", "::1"),
        ("test", "queless_demo_test", "localhost", "localhost"),
        ("test", "queless_demo_test", "127.0.0.1", "127.0.0.1"),
        ("test", "queless_demo_test", "[::1]", "::1"),
    ],
)
def test_a_approved_loopback_targets_via_fields(
    tmp_path: Path, canonical_env: str, db_name: str, host: str, expected_host: str
) -> None:
    target = validate_static_database_target(
        canonical_env=canonical_env,
        project_root=tmp_path,
        backend_root=tmp_path / "backend",
        environ={"POSTGRES_SERVER": host, "POSTGRES_DB": db_name},
    )
    assert target.canonical_env == canonical_env
    assert target.host == expected_host
    assert target.port == 5432
    assert target.database == db_name
    assert target.via_database_url is False


@pytest.mark.parametrize(
    ("url", "canonical_env", "expected_host", "expected_port", "expected_db"),
    [
        (
            "postgresql://u:p@localhost:5432/queless_demo",
            "development",
            "localhost",
            5432,
            "queless_demo",
        ),
        (
            "postgresql+asyncpg://u:p@127.0.0.1:5433/queless_demo",
            "development",
            "127.0.0.1",
            5433,
            "queless_demo",
        ),
        (
            "postgresql+psycopg://u:p@[::1]/queless_demo_test",
            "test",
            "::1",
            5432,
            "queless_demo_test",
        ),
        (
            "postgres://u:p@127.0.0.1/queless_demo_test",
            "test",
            "127.0.0.1",
            5432,
            "queless_demo_test",
        ),
    ],
)
def test_a_approved_targets_via_database_url(
    tmp_path: Path,
    url: str,
    canonical_env: str,
    expected_host: str,
    expected_port: int,
    expected_db: str,
) -> None:
    target = validate_static_database_target(
        canonical_env=canonical_env,
        project_root=tmp_path,
        backend_root=tmp_path / "backend",
        environ={"DATABASE_URL": url},
        settings_database_url=url,
        settings_provided=True,
    )
    assert (target.host, target.port, target.database) == (
        expected_host,
        expected_port,
        expected_db,
    )
    assert target.via_database_url is True


def test_a_docker_postgres_host_requires_verified_context_and_marker(tmp_path: Path) -> None:
    env = {"POSTGRES_SERVER": "postgres", "POSTGRES_DB": "queless_demo"}
    # Without verified local Docker context, fail closed (Stage A default).
    with pytest.raises(DemoDatabaseAuthorizationError, match="not yet eligible"):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ=env,
            docker_context_verified=False,
        )

    # With verified Docker context predicate (Stage B seam), still requires live identity+marker.
    target = validate_static_database_target(
        canonical_env="development",
        project_root=tmp_path,
        backend_root=tmp_path / "backend",
        environ=env,
        docker_context_verified=True,
    )
    assert target.host == "postgres"
    assert target.database == "queless_demo"


def test_a_database_url_with_matching_explicit_fields_allowed(tmp_path: Path) -> None:
    url = "postgresql+asyncpg://demo:pw@127.0.0.1:5433/queless_demo"
    target = validate_static_database_target(
        canonical_env="development",
        project_root=tmp_path,
        backend_root=tmp_path / "backend",
        environ={
            "DATABASE_URL": url,
            "POSTGRES_SERVER": "127.0.0.1",
            "POSTGRES_PORT": "5433",
            "POSTGRES_DB": "queless_demo",
        },
    )
    assert target == _make_target(port=5433)


# ---------------------------------------------------------------------------
# B. Rejected targets, conflicts, duplicates, remote hosts & routing
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("env", "canonical_env", "expected_msg"),
    [
        ({}, "development", "explicit database target is required"),
        ({"POSTGRES_SERVER": "127.0.0.1"}, "development", "explicit database target is required"),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": ""}, "development", "empty database name"),
        ({"POSTGRES_DB": "queless_demo"}, "development", "explicit POSTGRES_SERVER is required"),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_db"},
            "development",
            "prohibited",
        ),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_test"}, "test", "prohibited"),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_pytest_tmp"},
            "test",
            "prohibited",
        ),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "postgres"}, "development", "prohibited"),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "template0"}, "development", "prohibited"),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "template1"}, "development", "prohibited"),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "prod"}, "development", "prohibited"),
        ({"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "staging"}, "development", "prohibited"),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "mystery_db"},
            "development",
            "unrecognized",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo_test"},
            "development",
            "requires database",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo"},
            "test",
            "requires database",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo"},
            "production",
            "unauthorized canonical",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo"},
            "staging",
            "unauthorized canonical",
        ),
        (
            {"POSTGRES_SERVER": "db.prod.example.com", "POSTGRES_DB": "queless_demo"},
            "development",
            "unsupported or remote",
        ),
        (
            {"POSTGRES_SERVER": "10.0.0.12", "POSTGRES_DB": "queless_demo"},
            "development",
            "unsupported or remote",
        ),
        (
            {"POSTGRES_SERVER": "52.66.1.1", "POSTGRES_DB": "queless_demo"},
            "development",
            "unsupported or remote",
        ),
        (
            {"POSTGRES_SERVER": "db-custom", "POSTGRES_DB": "queless_demo"},
            "development",
            "unsupported or remote",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1,evil.com", "POSTGRES_DB": "queless_demo"},
            "development",
            "ambiguous",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_PORT": "0", "POSTGRES_DB": "queless_demo"},
            "development",
            "out-of-range",
        ),
        (
            {
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_PORT": "70000",
                "POSTGRES_DB": "queless_demo",
            },
            "development",
            "out-of-range",
        ),
        (
            {
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_PORT": "notaport",
                "POSTGRES_DB": "queless_demo",
            },
            "development",
            "invalid port",
        ),
        (
            {"DATABASE_URL": "mysql://u:p@127.0.0.1/queless_demo"},
            "development",
            "unsupported DATABASE_URL scheme",
        ),
        (
            {"DATABASE_URL": "postgresql://u:p@127.0.0.1/queless_demo?host=evil.com"},
            "development",
            "query parameters",
        ),
        (
            {"DATABASE_URL": "postgresql://u:p@127.0.0.1/queless_demo#frag"},
            "development",
            "query parameters",
        ),
        (
            {"DATABASE_URL": "postgresql://u:p@127.0.0.1,10.0.0.2/queless_demo"},
            "development",
            "multiple or ambiguous",
        ),
        ({"DATABASE_URL": "postgresql://u:p@/queless_demo"}, "development", "missing a host"),
        ({"DATABASE_URL": "postgresql://u:p@127.0.0.1:5432/"}, "development", "missing a database"),
        (
            {
                "DATABASE_URL": "postgresql://u:p@127.0.0.1:5432/queless_demo",
                "POSTGRES_DB": "queless_db",
            },
            "development",
            "disagrees",
        ),
        (
            {
                "DATABASE_URL": "postgresql://u:p@127.0.0.1:5432/queless_demo",
                "POSTGRES_SERVER": "localhost",
            },
            "development",
            "disagrees",
        ),
        (
            {
                "DATABASE_URL": "postgresql://u:p@127.0.0.1:5432/queless_demo",
                "POSTGRES_PORT": "5433",
            },
            "development",
            "disagrees",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo", "PGHOST": "evil.com"},
            "development",
            "libpq",
        ),
        (
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo", "PGSERVICE": "prod"},
            "development",
            "libpq",
        ),
        (
            {
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_demo",
                "PGOPTIONS": "-c search_path=evil",
            },
            "development",
            "libpq",
        ),
    ],
)
def test_b_rejected_static_targets(
    tmp_path: Path, env: dict[str, str], canonical_env: str, expected_msg: str
) -> None:
    with pytest.raises(DemoDatabaseAuthorizationError, match=expected_msg):
        validate_static_database_target(
            canonical_env=canonical_env,
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ=env,
        )


def test_b_duplicate_and_conflicting_dotenv_and_env_sources(tmp_path: Path) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()

    # Duplicate key within one dotenv file.
    (backend_dir / ".env").write_text(
        "POSTGRES_SERVER=127.0.0.1\nPOSTGRES_DB=queless_demo\nPOSTGRES_DB=queless_demo\n",
        encoding="utf-8",
    )
    with pytest.raises(DemoDatabaseAuthorizationError, match="duplicate or ambiguous"):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )

    # Case-variant duplicate in process environment.
    (backend_dir / ".env").unlink()
    with pytest.raises(DemoDatabaseAuthorizationError, match="duplicate or ambiguous"):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_demo",
                "postgres_db": "queless_demo",
            },
        )

    # Conflicting across backend/.env and root .env.
    (backend_dir / ".env").write_text(
        "POSTGRES_SERVER=127.0.0.1\nPOSTGRES_DB=queless_demo\n", encoding="utf-8"
    )
    (tmp_path / ".env").write_text("POSTGRES_DB=queless_db\n", encoding="utf-8")
    with pytest.raises(DemoDatabaseAuthorizationError, match="conflicting POSTGRES_DB"):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={},
        )


def test_b_sensitive_values_never_leaked_in_static_errors(tmp_path: Path) -> None:
    secret_dsn = (
        "postgresql+asyncpg://secret_usr:ULTRA_SECRET_999@remote.secret.corp:5432/secret_db_name"
    )
    with pytest.raises(DemoDatabaseAuthorizationError) as exc_info:
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"DATABASE_URL": secret_dsn},
        )
    msg = str(exc_info.value)
    for sentinel in ("secret_usr", "ULTRA_SECRET_999", "remote.secret.corp", "secret_db_name"):
        assert sentinel not in msg


# ---------------------------------------------------------------------------
# C. CLI confirmation & wrapper forwarding
# ---------------------------------------------------------------------------


def test_c_cli_db_confirmation_rules() -> None:
    target = _make_target()
    # seed/reset require matching --expected-db
    for cmd in ("seed", "reset"):
        with pytest.raises(DemoDatabaseAuthorizationError, match="--expected-db is required"):
            validate_cli_db_confirmation(command=cmd, expected_db=None, authorized_target=target)
        with pytest.raises(DemoDatabaseAuthorizationError, match="--expected-db is required"):
            validate_cli_db_confirmation(command=cmd, expected_db="", authorized_target=target)
        with pytest.raises(DemoDatabaseAuthorizationError, match="does not match"):
            validate_cli_db_confirmation(command=cmd, expected_db="   ", authorized_target=target)
        with pytest.raises(DemoDatabaseAuthorizationError, match="does not match"):
            validate_cli_db_confirmation(
                command=cmd, expected_db="queless_db", authorized_target=target
            )
        assert (
            validate_cli_db_confirmation(
                command=cmd, expected_db="queless_demo", authorized_target=target
            )
            == "queless_demo"
        )
    # status allows omission, still rejects explicit mismatch
    assert (
        validate_cli_db_confirmation(command="status", expected_db=None, authorized_target=target)
        == "queless_demo"
    )
    with pytest.raises(DemoDatabaseAuthorizationError, match="does not match"):
        validate_cli_db_confirmation(
            command="status", expected_db="queless_demo_test", authorized_target=target
        )


def test_c_direct_cli_rejects_static_target_and_confirmations_before_session(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = _make_target()
    session_factory = MagicMock(side_effect=AssertionError("Session must not open"))
    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_environment", lambda: "development")
    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_database_target", lambda _: target)
    monkeypatch.setattr(demo_seeder, "_load_session_factory", lambda: session_factory)

    # seed without --expected-db
    args = demo_seeder._build_parser().parse_args(["seed"])
    with pytest.raises(DemoDatabaseAuthorizationError, match="--expected-db is required"):
        asyncio.run(demo_seeder._run_cli(args))

    # seed with wrong --expected-db
    args = demo_seeder._build_parser().parse_args(["seed", "--expected-db", "queless_db"])
    with pytest.raises(DemoDatabaseAuthorizationError, match="does not match"):
        asyncio.run(demo_seeder._run_cli(args))

    # reset without --confirm-reset-abc-college-demo (returns rc=2 before session)
    args = demo_seeder._build_parser().parse_args(["reset", "--expected-db", "queless_demo"])
    assert asyncio.run(demo_seeder._run_cli(args)) == 2

    # reset without --expected-db
    args = demo_seeder._build_parser().parse_args(["reset", "--confirm-reset-abc-college-demo"])
    with pytest.raises(DemoDatabaseAuthorizationError, match="--expected-db is required"):
        asyncio.run(demo_seeder._run_cli(args))

    # reset with wrong --expected-db
    args = demo_seeder._build_parser().parse_args(
        ["reset", "--expected-db", "queless_test", "--confirm-reset-abc-college-demo"]
    )
    with pytest.raises(DemoDatabaseAuthorizationError, match="does not match"):
        asyncio.run(demo_seeder._run_cli(args))

    session_factory.assert_not_called()


def test_c_direct_cli_subprocess_rejects_bad_db_target_before_db_session(tmp_path: Path) -> None:
    fake_backend = tmp_path / "backend"
    fake_scripts = fake_backend / "scripts"
    fake_scripts.mkdir(parents=True)
    shutil.copy2(REAL_ENV_POLICY, fake_scripts / "demo_env_policy.py")
    shutil.copy2(REAL_DB_POLICY, fake_scripts / "demo_db_policy.py")
    shutil.copy2(REAL_SEEDER, fake_scripts / "seed_demo_abc_college.py")

    probe = (
        "import runpy, sys\n"
        "class Blocker:\n"
        "    def find_spec(self, fullname, path, target=None):\n"
        "        if fullname in ('app.db', 'app.db.session') or fullname.startswith('app.db.'):\n"
        "            raise AssertionError(f'FORBIDDEN_DB_IMPORT:{fullname}')\n"
        "        return None\n"
        "sys.meta_path.insert(0, Blocker())\n"
        f"sys.argv = [{str(fake_scripts / 'seed_demo_abc_college.py')!r}, "
        "'seed', '--expected-db', 'queless_db']\n"
        f"runpy.run_path({str(fake_scripts / 'seed_demo_abc_college.py')!r}, run_name='__main__')\n"
    )
    res = subprocess.run(
        [sys.executable, "-c", probe],
        cwd=str(fake_backend),
        env={
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "PYTHONPATH": str(REPO_ROOT / "backend"),
            "PYTHONDONTWRITEBYTECODE": "1",
            "ENVIRONMENT": "development",
            "POSTGRES_SERVER": "127.0.0.1",
            "POSTGRES_DB": "queless_db",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 1
    assert "FORBIDDEN_DB_IMPORT" not in res.stderr
    assert "prohibited" in res.stderr


def test_c_wrapper_forwards_expected_db_and_reset_flags(tmp_path: Path) -> None:
    scripts_dir = tmp_path / "scripts"
    backend_dir = tmp_path / "backend"
    backend_scripts = backend_dir / "scripts"
    scripts_dir.mkdir(parents=True)
    backend_scripts.mkdir(parents=True)
    wrapper = scripts_dir / "demo_env.sh"
    shutil.copy2(REAL_WRAPPER, wrapper)
    shutil.copy2(REAL_ENV_POLICY, backend_scripts / "demo_env_policy.py")
    (backend_scripts / "seed_demo_abc_college.py").write_text(
        "import sys; print('FWD_ARGS=' + ' '.join(sys.argv[1:]))\n", encoding="utf-8"
    )
    res = subprocess.run(
        [
            str(wrapper),
            "reset",
            "--expected-db",
            "queless_demo",
            "--confirm-reset-abc-college-demo",
        ],
        env={
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "QB_PYTHON": sys.executable,
            "ENVIRONMENT": "development",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0
    assert (
        "FWD_ARGS=reset --expected-db queless_demo --confirm-reset-abc-college-demo" in res.stdout
    )


# ---------------------------------------------------------------------------
# D. Live identity and protected authorization marker (mocked only)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("actual_db", "marker_rows", "expected_msg"),
    [
        ("queless_db", [_valid_marker_row()], "does not match authorized target"),
        (None, [_valid_marker_row()], "empty or invalid"),
        ("", [_valid_marker_row()], "empty or invalid"),
        ("queless_demo", [], "missing authorization marker"),
        ("queless_demo", [_valid_marker_row(), _valid_marker_row()], "multiple"),
        ("queless_demo", [_valid_marker_row(is_authorized=False)], "disabled"),
        ("queless_demo", [_valid_marker_row(version=2)], "version is unsupported"),
        ("queless_demo", [_valid_marker_row(version=True)], "version is unsupported"),
        ("queless_demo", [_valid_marker_row(app_id="other-app")], "application identity"),
        ("queless_demo", [_valid_marker_row(db_name="queless_demo_test")], "database identity"),
        ("queless_demo", [_valid_marker_row(env="test")], "environment does not match"),
        ("queless_demo", [_valid_marker_row(purpose="other")], "purpose is invalid"),
        ("queless_demo", [("bad",)], "malformed"),
    ],
)
async def test_d_live_identity_and_marker_rejections(
    actual_db, marker_rows, expected_msg: str
) -> None:
    target = _make_target()

    async def _exec(sql: str, sess: _FakeSession):
        assert sess.no_autoflush_active is True
        if "current_database()" in sql:
            return _FakeResult(scalar_val=actual_db)
        if "qb_demo_meta.authorization_marker" in sql:
            return _FakeResult(rows=marker_rows)
        raise AssertionError(f"Unexpected SQL: {sql}")

    session = _FakeSession(execute_fn=_exec)
    with pytest.raises(DemoDatabaseAuthorizationError, match=expected_msg):
        await verify_live_database_authorization(
            session, authorized_target=target, expected_db="queless_demo"
        )
    assert session.no_autoflush_entered is True
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "exc_msg",
    [
        "relation qb_demo_meta.authorization_marker does not exist (dsn=SECRET_DSN_123)",
        "permission denied for schema qb_demo_meta (pw=SECRET_PW_456)",
        "driver boom user=SECRET_USR_789",
    ],
)
async def test_d_marker_query_exceptions_are_sanitized(exc_msg: str) -> None:
    target = _make_target()

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            return _FakeResult(scalar_val="queless_demo")
        raise RuntimeError(exc_msg)

    session = _FakeSession(execute_fn=_exec)
    with pytest.raises(DemoDatabaseAuthorizationError, match="RuntimeError") as exc_info:
        await verify_live_database_authorization(
            session, authorized_target=target, expected_db="queless_demo"
        )
    err_text = str(exc_info.value)
    for sentinel in ("SECRET_DSN_123", "SECRET_PW_456", "SECRET_USR_789"):
        assert sentinel not in err_text
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_d_live_identity_and_valid_marker_succeed_without_commit() -> None:
    target = _make_target()

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            return _FakeResult(scalar_val="queless_demo")
        if "qb_demo_meta.authorization_marker" in sql:
            return _FakeResult(rows=[_valid_marker_row()])
        raise AssertionError(f"Unexpected SQL: {sql}")

    session = _FakeSession(execute_fn=_exec)
    result = await verify_live_database_authorization(
        session, authorized_target=target, expected_db="queless_demo"
    )
    assert result == "queless_demo"
    assert len(session.calls) == 2
    assert "qb_demo_meta.authorization_marker" in session.calls[1]
    session.commit.assert_not_awaited()


# ---------------------------------------------------------------------------
# E. Mutation prevention, execution order & same-session reuse
# ---------------------------------------------------------------------------


def test_e_failed_live_auth_prevents_mutation_and_commit_and_rolls_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = _make_target()

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            return _FakeResult(scalar_val="queless_demo")
        return _FakeResult(rows=[])  # missing marker

    session = _FakeSession(execute_fn=_exec)
    seed_spy = AsyncMock(side_effect=AssertionError("seed must not run"))
    reset_spy = AsyncMock(side_effect=AssertionError("reset must not run"))
    status_spy = AsyncMock(side_effect=AssertionError("status must not run"))

    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_environment", lambda: "development")
    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_database_target", lambda _: target)
    monkeypatch.setattr(
        demo_seeder, "_load_session_factory", lambda: lambda: _FakeSessionContext(session)
    )
    monkeypatch.setattr(demo_seeder, "seed_abc_college_demo", seed_spy)
    monkeypatch.setattr(demo_seeder, "reset_abc_college_demo", reset_spy)
    monkeypatch.setattr(demo_seeder, "get_abc_college_status", status_spy)

    for argv in (
        ["seed", "--expected-db", "queless_demo", "--use-local-default"],
        [
            "reset",
            "--expected-db",
            "queless_demo",
            "--confirm-reset-abc-college-demo",
            "--use-local-default",
        ],
        ["status"],
    ):
        args = demo_seeder._build_parser().parse_args(argv)
        with pytest.raises(DemoDatabaseAuthorizationError, match="missing authorization marker"):
            asyncio.run(demo_seeder._run_cli(args))

    seed_spy.assert_not_awaited()
    reset_spy.assert_not_awaited()
    status_spy.assert_not_awaited()
    session.commit.assert_not_awaited()
    assert session.rollback.await_count == 3


def test_e_accepted_mocked_flow_verifies_before_mutation_on_same_session(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = _make_target()
    order: list[str] = []

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            order.append("verify_identity")
            return _FakeResult(scalar_val="queless_demo")
        if "qb_demo_meta.authorization_marker" in sql:
            order.append("verify_marker")
            return _FakeResult(rows=[_valid_marker_row()])
        raise AssertionError(f"Unexpected SQL: {sql}")

    session = _FakeSession(execute_fn=_exec)

    async def _fake_seed(s, **kwargs):
        assert s is session
        order.append("seed")
        return {
            "facility_id": "fac-1",
            "facility_slug": "abc-college-muzaffarpur",
            "service_id": "svc-1",
            "counter_ids": ["c1", "c2"],
            "queue_stats": {"completed_created": 0, "waiting_created": 0},
            "users_created": {},
            "display_preview_token": None,
        }

    async def _fake_reset(s, **kwargs):
        assert s is session
        order.append("reset")
        return {"removed": {}, "seeded": await _fake_seed(s, **kwargs)}

    async def _fake_status(s):
        assert s is session
        order.append("status")
        return {"present": False, "facility_slug": "abc-college-muzaffarpur"}

    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_environment", lambda: "development")
    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_database_target", lambda _: target)
    monkeypatch.setattr(
        demo_seeder, "_load_session_factory", lambda: lambda: _FakeSessionContext(session)
    )
    monkeypatch.setattr(demo_seeder, "seed_abc_college_demo", _fake_seed)
    monkeypatch.setattr(demo_seeder, "reset_abc_college_demo", _fake_reset)
    monkeypatch.setattr(demo_seeder, "get_abc_college_status", _fake_status)

    # seed
    order.clear()
    args = demo_seeder._build_parser().parse_args(
        ["seed", "--expected-db", "queless_demo", "--use-local-default"]
    )
    assert asyncio.run(demo_seeder._run_cli(args)) == 0
    assert order == ["verify_identity", "verify_marker", "seed"]
    assert session.commit.await_count == 1

    # reset with both confirmations
    order.clear()
    args = demo_seeder._build_parser().parse_args(
        [
            "reset",
            "--expected-db",
            "queless_demo",
            "--confirm-reset-abc-college-demo",
            "--use-local-default",
        ]
    )
    assert asyncio.run(demo_seeder._run_cli(args)) == 0
    assert order == ["verify_identity", "verify_marker", "reset", "seed"]
    assert session.commit.await_count == 2

    # status does not mutate or commit
    order.clear()
    args = demo_seeder._build_parser().parse_args(["status"])
    assert asyncio.run(demo_seeder._run_cli(args)) == 0
    assert order == ["verify_identity", "verify_marker", "status"]
    assert session.commit.await_count == 2


def test_e_main_formats_db_authorization_error_without_secret_leak(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(
        sys, "argv", ["seed_demo_abc_college.py", "seed", "--expected-db", "queless_demo"]
    )
    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_environment", lambda: "development")
    monkeypatch.setattr(
        demo_seeder,
        "_assert_safe_demo_database_target",
        MagicMock(
            side_effect=DemoDatabaseAuthorizationError(
                "Demo database authorization refused: missing marker."
            )
        ),
    )
    with pytest.raises(SystemExit) as exc_info:
        demo_seeder.main()
    assert exc_info.value.code == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "missing marker" in captured.err
    assert SimpleNamespace.__name__ not in captured.err


# ---------------------------------------------------------------------------
# F. QB-002-R2-A1 — Exact case-sensitive database identity enforcement
# ---------------------------------------------------------------------------

_NONCANONICAL_DEMO_DBS = (
    "QUELESS_DEMO",
    "Queless_Demo",
    " queless_demo",
    "queless_demo ",
    " queless_demo ",
    "QUELESS_DEMO_TEST",
    "Queless_Demo_Test",
    " queless_demo_test",
    "queless_demo_test ",
    "other_db",
)


@pytest.mark.parametrize("bad_db", _NONCANONICAL_DEMO_DBS)
def test_a1_exact_postgres_db_rejects_noncanonical(tmp_path: Path, bad_db: str) -> None:
    with pytest.raises(DemoDatabaseAuthorizationError):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": bad_db},
        )


@pytest.mark.parametrize(
    "bad_url",
    [
        "postgresql://u:p@127.0.0.1:5432/QUELESS_DEMO",
        "postgresql://u:p@127.0.0.1:5432/Queless_Demo",
        "postgresql://u:p@127.0.0.1:5432/%71ueless_demo",
        "postgresql://u:p@127.0.0.1:5432/queless_demo%20",
        "postgresql://u:p@127.0.0.1:5432/%20queless_demo",
        "postgresql://u:p@127.0.0.1:5432/queless%5fdemo",
        "postgresql://u:p@127.0.0.1:5432/QUELESS_DEMO_TEST",
    ],
)
def test_a1_exact_database_url_rejects_noncanonical_and_encoded(
    tmp_path: Path, bad_url: str
) -> None:
    with pytest.raises(DemoDatabaseAuthorizationError):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"DATABASE_URL": bad_url},
        )


@pytest.mark.parametrize(
    "bad_settings_db",
    ["QUELESS_DEMO", "Queless_Demo", " queless_demo", "queless_demo ", "%71ueless_demo"],
)
def test_a1_exact_settings_url_rejects_noncanonical(tmp_path: Path, bad_settings_db: str) -> None:
    with pytest.raises(DemoDatabaseAuthorizationError):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=tmp_path / "backend",
            environ={"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_demo"},
            settings_database_url=f"postgresql+asyncpg://u:p@127.0.0.1:5432/{bad_settings_db}",
            settings_provided=True,
        )


@pytest.mark.parametrize("bad_db", _NONCANONICAL_DEMO_DBS)
def test_a1_exact_cross_source_conflict_rejected(tmp_path: Path, bad_db: str) -> None:
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env").write_text(
        "POSTGRES_SERVER=127.0.0.1\nPOSTGRES_DB=queless_demo\n",
        encoding="utf-8",
    )
    with pytest.raises(DemoDatabaseAuthorizationError):
        validate_static_database_target(
            canonical_env="development",
            project_root=tmp_path,
            backend_root=backend_dir,
            environ={"POSTGRES_DB": bad_db},
        )


@pytest.mark.parametrize("bad_expected", _NONCANONICAL_DEMO_DBS)
@pytest.mark.parametrize("cmd", ["seed", "reset", "status"])
def test_a1_exact_cli_expected_db_rejects_noncanonical(cmd: str, bad_expected: str) -> None:
    target = _make_target()
    with pytest.raises(DemoDatabaseAuthorizationError):
        validate_cli_db_confirmation(
            command=cmd,
            expected_db=bad_expected,
            authorized_target=target,
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_live_db", _NONCANONICAL_DEMO_DBS)
async def test_a1_exact_live_current_database_rejects_noncanonical(bad_live_db: str) -> None:
    target = _make_target()

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            return _FakeResult(scalar_val=bad_live_db)
        raise AssertionError("Marker query must not execute after identity mismatch")

    session = _FakeSession(execute_fn=_exec)
    with pytest.raises(DemoDatabaseAuthorizationError, match="does not match") as exc_info:
        await verify_live_database_authorization(
            session, authorized_target=target, expected_db="queless_demo"
        )
    # Noncanonical values must not be echoed raw or disguised as 'queless_demo'.
    if bad_live_db != "queless_demo":
        assert bad_live_db not in str(exc_info.value)
    session.commit.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_marker_db", _NONCANONICAL_DEMO_DBS)
async def test_a1_exact_marker_database_name_rejects_noncanonical(bad_marker_db: str) -> None:
    target = _make_target()

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            return _FakeResult(scalar_val="queless_demo")
        if "qb_demo_meta.authorization_marker" in sql:
            return _FakeResult(rows=[_valid_marker_row(db_name=bad_marker_db)])
        raise AssertionError(f"Unexpected SQL: {sql}")

    session = _FakeSession(execute_fn=_exec)
    with pytest.raises(DemoDatabaseAuthorizationError, match="database identity"):
        await verify_live_database_authorization(
            session, authorized_target=target, expected_db="queless_demo"
        )
    session.commit.assert_not_awaited()


def test_a1_noncanonical_expected_db_prevents_mutation_and_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = _make_target()
    session_factory = MagicMock(side_effect=AssertionError("Session must not open"))
    seed_spy = AsyncMock(side_effect=AssertionError("seed must not run"))
    reset_spy = AsyncMock(side_effect=AssertionError("reset must not run"))

    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_environment", lambda: "development")
    monkeypatch.setattr(demo_seeder, "_assert_safe_demo_database_target", lambda _: target)
    monkeypatch.setattr(demo_seeder, "_load_session_factory", lambda: session_factory)
    monkeypatch.setattr(demo_seeder, "seed_abc_college_demo", seed_spy)
    monkeypatch.setattr(demo_seeder, "reset_abc_college_demo", reset_spy)

    for argv in (
        ["seed", "--expected-db", "Queless_Demo", "--use-local-default"],
        ["seed", "--expected-db", " queless_demo ", "--use-local-default"],
        [
            "reset",
            "--expected-db",
            "QUELESS_DEMO",
            "--confirm-reset-abc-college-demo",
            "--use-local-default",
        ],
    ):
        args = demo_seeder._build_parser().parse_args(argv)
        with pytest.raises(DemoDatabaseAuthorizationError):
            asyncio.run(demo_seeder._run_cli(args))

    session_factory.assert_not_called()
    seed_spy.assert_not_awaited()
    reset_spy.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("canonical_env", "db_name"),
    [
        ("development", "queless_demo"),
        ("test", "queless_demo_test"),
    ],
)
async def test_a1_exact_authorized_identities_accepted_with_matching_pairing(
    tmp_path: Path, canonical_env: str, db_name: str
) -> None:
    target = validate_static_database_target(
        canonical_env=canonical_env,
        project_root=tmp_path,
        backend_root=tmp_path / "backend",
        environ={"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": db_name},
    )
    assert target.database == db_name
    assert (
        validate_cli_db_confirmation(command="seed", expected_db=db_name, authorized_target=target)
        == db_name
    )

    async def _exec(sql: str, sess: _FakeSession):
        if "current_database()" in sql:
            return _FakeResult(scalar_val=db_name)
        if "qb_demo_meta.authorization_marker" in sql:
            return _FakeResult(rows=[_valid_marker_row(db_name=db_name, env=canonical_env)])
        raise AssertionError(f"Unexpected SQL: {sql}")

    session = _FakeSession(execute_fn=_exec)
    assert (
        await verify_live_database_authorization(
            session, authorized_target=target, expected_db=db_name
        )
        == db_name
    )
    session.commit.assert_not_awaited()
