"""Regression tests for QB-011 & QB-011-R1 schema checks, authorization, and startup safety."""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.db.schema_check import (
    MIGRATION_ADVISORY_LOCK_ID,
    MigrationAuthorizationError,
    MigrationLockTimeoutError,
    SchemaCompatibilityError,
    SchemaCompatibilityResult,
    _acquire_advisory_lock_bounded,
    _verify_sync_live_identity_and_marker,
    assert_schema_compatible,
    authorize_migration_target,
    check_schema_compatibility,
    evaluate_revision_compatibility,
    get_alembic_heads,
    run_locked_migrations,
    validate_lock_timeout_seconds,
)
from app.main import app, lifespan

REPO_ROOT = Path(__file__).resolve().parents[3]
START_DEV_SCRIPT = REPO_ROOT / "scripts" / "start-dev.sh"


class _FakeResult:
    def __init__(self, *, scalar_val=None, rows=None) -> None:
        self._scalar = scalar_val
        self._rows = rows if rows is not None else []

    def scalar(self):
        return self._scalar

    def all(self):
        return list(self._rows)

    def fetchall(self):
        return list(self._rows)


class _FakeAsyncConn:
    def __init__(self, *, reg="public.alembic_version", revisions=(), stall=0.0, err=None) -> None:
        self._reg = reg
        self._revisions = revisions
        self._stall = stall
        self._err = err

    async def execute(self, stmt):
        if self._stall:
            await asyncio.sleep(self._stall)
        if self._err is not None:
            raise self._err
        sql = str(stmt)
        if "to_regclass" in sql:
            return _FakeResult(scalar_val=self._reg)
        if "alembic_version" in sql:
            return _FakeResult(rows=[(r,) for r in self._revisions])
        raise AssertionError(f"Unexpected SQL: {sql}")


class _FakeAsyncEngine:
    def __init__(self, conn: _FakeAsyncConn) -> None:
        self._conn = conn

    def connect(self):
        conn = self._conn

        class _Ctx:
            async def __aenter__(self):
                return conn

            async def __aexit__(self, *args):
                return False

        return _Ctx()


def test_get_alembic_heads_is_dynamic_and_nonempty() -> None:
    heads = get_alembic_heads()
    assert len(heads) >= 1
    assert all(isinstance(h, str) and len(h) >= 8 for h in heads)


def test_evaluate_current_outdated_uninitialized_unknown() -> None:
    heads = get_alembic_heads()
    ok = evaluate_revision_compatibility(heads)
    assert ok.is_compatible is True
    assert ok.status == "ok"

    outdated = evaluate_revision_compatibility(("e5b2c9a4f301",))
    assert outdated.is_compatible is False
    assert outdated.status == "outdated"
    assert {"f6c3d1e8a402", "a7d4e2f9c503", "b8e5f3a0d614"}.issubset(outdated.pending_revisions)

    assert evaluate_revision_compatibility(()).status == "uninitialized"
    assert evaluate_revision_compatibility(("deadbeef9999",)).status == "unknown_revision"


@pytest.mark.asyncio
async def test_check_schema_compatibility_states_and_sanitization() -> None:
    heads = get_alembic_heads()
    assert (
        await check_schema_compatibility(
            db_engine=_FakeAsyncEngine(_FakeAsyncConn(revisions=heads))
        )
    ).is_compatible is True
    assert (
        await check_schema_compatibility(db_engine=_FakeAsyncEngine(_FakeAsyncConn(reg=None)))
    ).status == "uninitialized"

    t_res = await check_schema_compatibility(
        db_engine=_FakeAsyncEngine(_FakeAsyncConn(stall=2.0)),
        timeout_seconds=0.05,
    )
    assert t_res.status == "unavailable"
    assert "timed out" in t_res.safe_message

    err_res = await check_schema_compatibility(
        db_engine=_FakeAsyncEngine(
            _FakeAsyncConn(err=RuntimeError("postgresql://u:SECRET_PW_99@h/db"))
        )
    )
    assert err_res.status == "unavailable"
    assert "SECRET_PW_99" not in err_res.safe_message
    assert "RuntimeError" in err_res.safe_message


@pytest.mark.asyncio
async def test_assert_schema_compatible_raises_and_passes() -> None:
    heads = get_alembic_heads()
    assert (
        await assert_schema_compatible(db_engine=_FakeAsyncEngine(_FakeAsyncConn(revisions=heads)))
    ).is_compatible is True
    with pytest.raises(SchemaCompatibilityError, match="uninitialized"):
        await assert_schema_compatible(db_engine=_FakeAsyncEngine(_FakeAsyncConn(reg=None)))


# ---------------------------------------------------------------------------
# Remediation 3: Startup resource cleanup on schema failure
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_lifespan_cleans_up_rate_limit_store_on_schema_failure() -> None:
    mock_close = AsyncMock()
    with (
        patch("app.main.init_rate_limit_store", new_callable=AsyncMock) as mock_init,
        patch("app.main.close_rate_limit_store", mock_close),
        patch(
            "app.main.assert_schema_compatible",
            side_effect=SchemaCompatibilityError("Schema outdated"),
        ),
    ):
        with pytest.raises(SchemaCompatibilityError, match="Schema outdated"):
            async with lifespan(app):
                raise AssertionError("Must not yield on incompatible schema")
    mock_init.assert_awaited_once()
    mock_close.assert_awaited_once()


# ---------------------------------------------------------------------------
# Remediation 4: Readiness accuracy (ready / incompatible / unknown)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_health_readiness_distinguishes_ready_incompatible_unavailable() -> None:
    heads = get_alembic_heads()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        live = await ac.get("/api/v1/health/live")
        assert live.status_code == 200
        assert live.json() == {"status": "ok"}

        with (
            patch(
                "app.api.v1.endpoints.health.check_db_connectivity",
                new_callable=AsyncMock,
                return_value=True,
            ),
            patch(
                "app.api.v1.endpoints.health.check_schema_compatibility",
                new_callable=AsyncMock,
                return_value=SchemaCompatibilityResult(True, "ok", heads, heads, (), "ok"),
            ),
        ):
            r = await ac.get("/api/v1/health/ready")
            assert r.status_code == 200
            assert r.json()["schema_status"] == "ready"
            assert heads[0] not in r.text

        with (
            patch(
                "app.api.v1.endpoints.health.check_db_connectivity",
                new_callable=AsyncMock,
                return_value=True,
            ),
            patch(
                "app.api.v1.endpoints.health.check_schema_compatibility",
                new_callable=AsyncMock,
                return_value=SchemaCompatibilityResult(
                    False, "outdated", ("e5b2c9a4f301",), heads, ("f6c3d1e8a402",), "outdated"
                ),
            ),
        ):
            r = await ac.get("/api/v1/health")
            assert r.status_code == 503
            assert r.json()["schema_status"] == "incompatible"
            assert "e5b2c9a4f301" not in r.text

        with (
            patch(
                "app.api.v1.endpoints.health.check_db_connectivity",
                new_callable=AsyncMock,
                return_value=True,
            ),
            patch(
                "app.api.v1.endpoints.health.check_schema_compatibility",
                new_callable=AsyncMock,
                return_value=SchemaCompatibilityResult(
                    False, "unavailable", (), heads, (), "timeout"
                ),
            ),
        ):
            r = await ac.get("/api/v1/health/ready")
            assert r.status_code == 503
            assert r.json()["status"] == "degraded"
            assert r.json()["database"] == "connected"
            # Unavailable/timed-out check must NOT be misreported as incompatible!
            assert r.json()["schema_status"] == "unknown"


# ---------------------------------------------------------------------------
# Remediation 1: Python-level migration authorization
# ---------------------------------------------------------------------------


def test_authorize_migration_target_approved_modes() -> None:
    t_dev = authorize_migration_target(
        mode="local-dev",
        expected_db="queless_db",
        environ={
            "ENVIRONMENT": "development",
            "POSTGRES_SERVER": "127.0.0.1",
            "POSTGRES_DB": "queless_db",
        },
    )
    assert t_dev.database == "queless_db"
    assert t_dev.requires_demo_marker is False

    t_demo = authorize_migration_target(
        mode="local-dev",
        expected_db="queless_demo",
        environ={
            "ENVIRONMENT": "local",
            "POSTGRES_SERVER": "[::1]",
            "POSTGRES_DB": "queless_demo",
        },
    )
    assert t_demo.host == "::1"
    assert t_demo.requires_demo_marker is True

    t_test = authorize_migration_target(
        mode="local-dev",
        expected_db="queless_test",
        environ={
            "ENVIRONMENT": "testing",
            "DATABASE_URL": "postgresql+psycopg://u:p@localhost:5433/queless_test",
        },
    )
    assert t_test.canonical_env == "test"
    assert t_test.port == 5433

    t_docker = authorize_migration_target(
        mode="docker-entrypoint",
        expected_db="queless_prod",
        environ={
            "ENVIRONMENT": "production",
            "RUN_MIGRATIONS": "true",
            "POSTGRES_SERVER": "postgres",
            "POSTGRES_DB": "queless_prod",
        },
    )
    assert t_docker.mode == "docker-entrypoint"
    assert t_docker.database == "queless_prod"


@pytest.mark.parametrize(
    ("mode", "expected_db", "env", "match"),
    [
        (
            "local-dev",
            "queless_db",
            {"POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_db"},
            "ENVIRONMENT",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "production",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
            },
            "development/test",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "db.remote.io",
                "POSTGRES_DB": "queless_db",
            },
            "loopback",
        ),
        (
            "local-dev",
            "queueless_uat",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queueless_uat",
            },
            "protected",
        ),
        (
            "docker-entrypoint",
            "queueless_uat",
            {
                "ENVIRONMENT": "development",
                "RUN_MIGRATIONS": "true",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queueless_uat",
            },
            "protected",
        ),
        (
            "docker-entrypoint",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "postgres",
                "POSTGRES_DB": "queless_db",
            },
            "RUN_MIGRATIONS=true",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "postgres",
            },
            "protected",
        ),
        (
            "local-dev",
            "queless_test",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_test",
            },
            "not authorized",
        ),
        (
            "local-dev",
            "queless_db",
            {"ENVIRONMENT": "test", "POSTGRES_SERVER": "127.0.0.1", "POSTGRES_DB": "queless_db"},
            "not authorized",
        ),
        (
            "local-dev",
            None,
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
            },
            "--expected-db",
        ),
        (
            "local-dev",
            "Queless_Db",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
            },
            "does not match",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "DATABASE_URL": "postgresql://u:p@127.0.0.1/queless_db",
                "POSTGRES_DB": "other",
            },
            "disagrees",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "DATABASE_URL": "postgresql://u:p@127.0.0.1/queless_db?host=evil",
            },
            "query",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
                "PGHOST": "evil",
            },
            "libpq",
        ),
        (
            "local-dev",
            "queless_db",
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
                "postgres_db": "queless_db",
            },
            "duplicate",
        ),
        ("local-dev", "queless_db", {"ENVIRONMENT": "development"}, "explicit DATABASE_URL"),
    ],
)
def test_authorize_migration_target_refusals(
    mode: str, expected_db: str | None, env: dict[str, str], match: str
) -> None:
    with pytest.raises(MigrationAuthorizationError, match=match):
        authorize_migration_target(mode=mode, expected_db=expected_db, environ=env)


def test_authorize_migration_target_rejects_settings_mismatch() -> None:
    with pytest.raises(MigrationAuthorizationError, match="disagrees"):
        authorize_migration_target(
            mode="local-dev",
            expected_db="queless_db",
            environ={
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
            },
            settings_environment="development",
            settings_database_url="postgresql+psycopg://u:p@127.0.0.1:5432/other_db",
            settings_provided=True,
        )


def test_verify_sync_live_identity_and_demo_marker() -> None:
    class _Conn:
        def __init__(self, actual_db: str, marker_rows):
            self.actual_db = actual_db
            self.marker_rows = marker_rows

        def execute(self, stmt):
            sql = str(stmt)
            if "current_database()" in sql:
                return _FakeResult(scalar_val=self.actual_db)
            return _FakeResult(rows=self.marker_rows)

    demo_target = authorize_migration_target(
        mode="local-dev",
        expected_db="queless_demo",
        environ={
            "ENVIRONMENT": "development",
            "POSTGRES_SERVER": "127.0.0.1",
            "POSTGRES_DB": "queless_demo",
        },
    )
    with pytest.raises(MigrationAuthorizationError, match="live connected database"):
        _verify_sync_live_identity_and_marker(_Conn("queless_db", []), demo_target)
    with pytest.raises(MigrationAuthorizationError, match="missing or ambiguous"):
        _verify_sync_live_identity_and_marker(_Conn("queless_demo", []), demo_target)
    with pytest.raises(MigrationAuthorizationError, match="does not authorize"):
        _verify_sync_live_identity_and_marker(
            _Conn(
                "queless_demo",
                [
                    (
                        "queuelessbharat",
                        "queless_demo",
                        "development",
                        "abc_college_local_demo",
                        1,
                        False,
                    )
                ],
            ),
            demo_target,
        )
    # Valid marker passes
    _verify_sync_live_identity_and_marker(
        _Conn(
            "queless_demo",
            [("queuelessbharat", "queless_demo", "development", "abc_college_local_demo", 1, True)],
        ),
        demo_target,
    )


# ---------------------------------------------------------------------------
# Remediation 2: Bounded advisory lock timeout & guaranteed cleanup
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("bad", [0, -1, 301, float("nan"), float("inf"), True, "bad"])
def test_validate_lock_timeout_seconds_rejects_invalid(bad) -> None:
    with pytest.raises(MigrationAuthorizationError):
        validate_lock_timeout_seconds(bad)


def test_acquire_advisory_lock_bounded_timeout_and_retry() -> None:
    class _Conn:
        def __init__(self, answers):
            self._answers = iter(answers)

        def execute(self, stmt, params=None):
            assert params == {"lock_id": MIGRATION_ADVISORY_LOCK_ID}
            return _FakeResult(scalar_val=next(self._answers, False))

    with pytest.raises(MigrationLockTimeoutError, match="Timed out"):
        _acquire_advisory_lock_bounded(_Conn([False, False, False]), timeout_seconds=0.1)

    _acquire_advisory_lock_bounded(_Conn([False, True]), timeout_seconds=1.0)


def _make_fake_sync_engine(
    revisions_seq: list[tuple[str, ...]], *, actual_db="queless_test", lock_ok=True
):
    events: list[str] = []
    idx = {"i": 0}

    class _Conn:
        def execute(self, stmt, params=None):
            sql = str(stmt)
            if "pg_try_advisory_lock" in sql:
                assert params == {"lock_id": MIGRATION_ADVISORY_LOCK_ID}
                events.append("try_lock" if lock_ok else "try_lock_busy")
                return _FakeResult(scalar_val=lock_ok)
            if "pg_advisory_unlock" in sql:
                events.append("unlock")
                return _FakeResult()
            if "current_database()" in sql:
                return _FakeResult(scalar_val=actual_db)
            if "to_regclass" in sql:
                return _FakeResult(scalar_val="public.alembic_version")
            if "alembic_version" in sql:
                pos = min(idx["i"], len(revisions_seq) - 1)
                idx["i"] += 1
                return _FakeResult(rows=[(r,) for r in revisions_seq[pos]])
            raise AssertionError(sql)

    class _Engine:
        def connect(self):
            class _Ctx:
                def __enter__(self):
                    return _Conn()

                def __exit__(self, *args):
                    return False

            return _Ctx()

        def dispose(self):
            events.append("dispose")

    return _Engine(), events


def _test_env() -> dict[str, str]:
    return {
        "ENVIRONMENT": "test",
        "POSTGRES_SERVER": "127.0.0.1",
        "POSTGRES_PORT": "5433",
        "POSTGRES_DB": "queless_test",
    }


def _test_settings() -> SimpleNamespace:
    return SimpleNamespace(
        ENVIRONMENT="test",
        sync_database_url="postgresql+psycopg://u:p@127.0.0.1:5433/queless_test",
    )


def test_run_locked_migrations_auth_lock_timeout_and_failure_cleanup(
    capsys: pytest.CaptureFixture[str],
) -> None:
    heads = get_alembic_heads()

    # 1. Skip when already at head
    eng, ev = _make_fake_sync_engine([heads])
    with (
        patch("app.db.schema_check.get_settings", return_value=_test_settings()),
        patch("sqlalchemy.create_engine", return_value=eng),
        patch("alembic.command.upgrade") as mock_up,
    ):
        rc = run_locked_migrations(expected_db="queless_test", environ=_test_env())
    assert rc == 0
    mock_up.assert_not_called()
    assert ev == ["try_lock", "unlock", "dispose"]

    # 2. Lock timeout never calls pg_advisory_unlock
    eng_busy, ev_busy = _make_fake_sync_engine([heads], lock_ok=False)
    with (
        patch("app.db.schema_check.get_settings", return_value=_test_settings()),
        patch("sqlalchemy.create_engine", return_value=eng_busy),
        patch("alembic.command.upgrade") as mock_up,
    ):
        rc = run_locked_migrations(
            expected_db="queless_test", lock_timeout_seconds=0.1, environ=_test_env()
        )
    assert rc == 1
    mock_up.assert_not_called()
    assert "unlock" not in ev_busy
    assert "dispose" in ev_busy

    # 3. Migration failure sanitizes error and ALWAYS unlocks
    eng_fail, ev_fail = _make_fake_sync_engine([("e5b2c9a4f301",)])
    with (
        patch("app.db.schema_check.get_settings", return_value=_test_settings()),
        patch("sqlalchemy.create_engine", return_value=eng_fail),
        patch("alembic.command.upgrade", side_effect=RuntimeError("SECRET_DB_PASS_123")),
    ):
        rc = run_locked_migrations(expected_db="queless_test", environ=_test_env())
    assert rc == 1
    err = capsys.readouterr().err
    assert "SECRET_DB_PASS_123" not in err
    assert ev_fail == ["try_lock", "unlock", "dispose"]

    # 4. Live DB identity mismatch refuses without calling upgrade
    eng_mm, ev_mm = _make_fake_sync_engine([("e5b2c9a4f301",)], actual_db="queueless_uat")
    with (
        patch("app.db.schema_check.get_settings", return_value=_test_settings()),
        patch("sqlalchemy.create_engine", return_value=eng_mm),
        patch("alembic.command.upgrade") as mock_up,
    ):
        rc = run_locked_migrations(expected_db="queless_test", environ=_test_env())
    assert rc == 1
    mock_up.assert_not_called()
    assert ev_mm == ["try_lock", "unlock", "dispose"]


# ---------------------------------------------------------------------------
# scripts/start-dev.sh conflicting flags & safety checks
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("args", "env_extra", "expected_rc", "expected_err"),
    [
        (["--verify-only", "--migrate"], {}, 2, "Conflicting options"),
        (["--migrate", "--verify-only"], {}, 2, "Conflicting options"),
        (["--migrate", "--check-only"], {}, 2, "Conflicting options"),
        (["--check-only"], {"ENVIRONMENT": "production"}, 1, "disallowed"),
        (
            ["--check-only"],
            {
                "ENVIRONMENT": "development",
                "DATABASE_URL": "postgresql://u:p@db.prod.example.com:5432/queless_db",
            },
            1,
            "non-loopback",
        ),
        (
            ["--check-only"],
            {
                "ENVIRONMENT": "development",
                "POSTGRES_SERVER": "127.0.0.1",
                "POSTGRES_DB": "queless_db",
                "PGHOST": "evil.example.com",
            },
            1,
            "PGHOST",
        ),
        (
            ["--check-only"],
            {"QB_PYTHON": "/nonexistent/python", "ENVIRONMENT": "development"},
            1,
            "QB_PYTHON",
        ),
    ],
)
def test_start_dev_script_flags_and_refusals(
    args: list[str], env_extra: dict[str, str], expected_rc: int, expected_err: str
) -> None:
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "QB_PYTHON": sys.executable}
    env.update(env_extra)
    res = subprocess.run(
        [str(START_DEV_SCRIPT), *args],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == expected_rc
    assert expected_err in res.stderr
