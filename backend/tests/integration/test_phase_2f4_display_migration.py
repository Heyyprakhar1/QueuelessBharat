"""Migration safety tests for Phase 2F.4 (`a7d4e2f9c503` from `f6c3d1e8a402`)."""

import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings

BACKEND_DIR = Path(__file__).resolve().parents[2]
PARENT_REV = "f6c3d1e8a402"
PHASE_2F4_REV = "a7d4e2f9c503"


def _sync_db_url(raw_url: str) -> str:
    return raw_url.replace("+asyncpg", "").replace("postgresql+psycopg://", "postgresql://")


def _run_alembic(db_url: str, *args: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["DATABASE_URL"] = db_url
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
    )


def _fresh_temp_db(admin_url: str, db_name: str) -> str:
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}"'))
        conn.execute(text(f'CREATE DATABASE "{db_name}"'))
    admin_engine.dispose()
    base = admin_url.rsplit("/", 1)[0]
    return f"{base}/{db_name}"


def _drop_temp_db(admin_url: str, db_name: str) -> None:
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(
            text(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                f"WHERE datname = '{db_name}' AND pid <> pg_backend_pid()"
            )
        )
        conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}"'))
    admin_engine.dispose()


@pytest.fixture
def temp_pg_url():
    base_url = (
        os.environ.get("TEST_DATABASE_URL")
        or os.environ.get("DATABASE_URL")
        or get_settings().sync_database_url
    )
    if not base_url:
        pytest.fail("PostgreSQL URL not configured for Phase 2F.4 migration tests")
    sync_base = _sync_db_url(base_url)
    admin_url = sync_base.rsplit("/", 1)[0] + "/postgres"
    db_name = f"qb_2f4_mig_{uuid.uuid4().hex[:8]}"
    url = _fresh_temp_db(admin_url, db_name)
    try:
        yield url
    finally:
        _drop_temp_db(admin_url, db_name)


def test_phase_2f4_upgrade_constraints_and_guarded_downgrade(temp_pg_url: str) -> None:
    up = _run_alembic(temp_pg_url, "upgrade", PHASE_2F4_REV)
    assert up.returncode == 0, up.stderr

    engine = create_engine(temp_pg_url)
    try:
        insp = inspect(engine)
        assert "facility_display_tokens" in insp.get_table_names()
        cols = {c["name"] for c in insp.get_columns("facility_display_tokens")}
        assert {
            "id",
            "location_id",
            "label",
            "token_hash",
            "mode",
            "allowed_service_ids",
            "created_by_user_id",
            "rotated_from_token_id",
            "revoked_by_user_id",
            "revoked_at",
            "revoked_reason",
            "last_seen_at",
            "created_at",
            "expires_at",
        }.issubset(cols)
        # No plaintext secret column exists
        assert "token" not in cols
        assert "raw_token" not in cols
        assert "secret" not in cols

        idx_names = {i["name"] for i in insp.get_indexes("facility_display_tokens")}
        assert "ix_facility_display_tokens_location_active" in idx_names
        assert "ix_facility_display_tokens_expires_at" in idx_names

        loc_id = uuid.uuid4()
        tok_id = uuid.uuid4()
        audit_id = uuid.uuid4()
        now = datetime.now(UTC)

        with engine.begin() as conn:
            rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
            assert rev == PHASE_2F4_REV

            conn.execute(
                text(
                    "INSERT INTO locations (id, slug, name, category, address, city, city_code, "
                    "state, state_code, timezone, status, ownership_type, verification_status, "
                    "partnership_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :slug, 'Display Mig Clinic', 'hospital', '1 Road', 'Jaipur', "
                    "'jaipur', 'Rajasthan', 'rajasthan', 'Asia/Kolkata', 'active', 'private', "
                    "'unverified', 'unpartnered', 'draft', 'manually_maintained', false)"
                ),
                {"id": loc_id, "slug": f"dmig-{uuid.uuid4().hex[:6]}"},
            )

            # Reject invalid mode
            with pytest.raises(IntegrityError):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO facility_display_tokens "
                            "(id, location_id, label, token_hash, mode, created_at, expires_at) "
                            "VALUES (:id, :loc, 'Lobby', :hash, 'invalid', :now, :exp)"
                        ),
                        {
                            "id": uuid.uuid4(),
                            "loc": loc_id,
                            "hash": "a" * 64,
                            "now": now,
                            "exp": now + timedelta(days=7),
                        },
                    )

            # Reject blank label
            with pytest.raises(IntegrityError):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO facility_display_tokens "
                            "(id, location_id, label, token_hash, mode, created_at, expires_at) "
                            "VALUES (:id, :loc, '   ', :hash, 'live', :now, :exp)"
                        ),
                        {
                            "id": uuid.uuid4(),
                            "loc": loc_id,
                            "hash": "b" * 64,
                            "now": now,
                            "exp": now + timedelta(days=7),
                        },
                    )

            # Reject >30 days validity
            with pytest.raises(IntegrityError):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO facility_display_tokens "
                            "(id, location_id, label, token_hash, mode, created_at, expires_at) "
                            "VALUES (:id, :loc, 'Too Long', :hash, 'live', :now, :exp)"
                        ),
                        {
                            "id": uuid.uuid4(),
                            "loc": loc_id,
                            "hash": "c" * 64,
                            "now": now,
                            "exp": now + timedelta(days=31),
                        },
                    )

            # Reject short hash (<64 chars)
            with pytest.raises(IntegrityError):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO facility_display_tokens "
                            "(id, location_id, label, token_hash, mode, created_at, expires_at) "
                            "VALUES (:id, :loc, 'Bad Hash', 'short', 'live', :now, :exp)"
                        ),
                        {
                            "id": uuid.uuid4(),
                            "loc": loc_id,
                            "now": now,
                            "exp": now + timedelta(days=7),
                        },
                    )

            # Valid row + display_token audit row succeed
            conn.execute(
                text(
                    "INSERT INTO facility_display_tokens "
                    "(id, location_id, label, token_hash, mode, created_at, expires_at) "
                    "VALUES (:id, :loc, 'Main Lobby', :hash, 'live', :now, :exp)"
                ),
                {
                    "id": tok_id,
                    "loc": loc_id,
                    "hash": "d" * 64,
                    "now": now,
                    "exp": now + timedelta(days=7),
                },
            )
            conn.execute(
                text(
                    "INSERT INTO directory_audit_logs "
                    "(id, entity_type, entity_id, action, changes) "
                    "VALUES (:id, 'display_token', :ent, 'display_token.created', '{}'::jsonb)"
                ),
                {"id": audit_id, "ent": tok_id},
            )

        # Guarded downgrade refuses while display tokens exist
        blocked = _run_alembic(temp_pg_url, "downgrade", PARENT_REV)
        assert blocked.returncode != 0
        assert "facility_display_tokens" in (blocked.stderr + blocked.stdout)

        # Delete token row — downgrade still refuses while display_token audit row exists
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM facility_display_tokens WHERE id = :id"), {"id": tok_id})
        blocked_audit = _run_alembic(temp_pg_url, "downgrade", PARENT_REV)
        assert blocked_audit.returncode != 0
        assert "display_token" in (blocked_audit.stderr + blocked_audit.stdout)

        # Clean audit row — downgrade and re-upgrade succeed cleanly
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM directory_audit_logs WHERE id = :id"), {"id": audit_id})
        ok_down = _run_alembic(temp_pg_url, "downgrade", PARENT_REV)
        assert ok_down.returncode == 0, ok_down.stderr

        re_up = _run_alembic(temp_pg_url, "upgrade", PHASE_2F4_REV)
        assert re_up.returncode == 0, re_up.stderr
    finally:
        engine.dispose()
