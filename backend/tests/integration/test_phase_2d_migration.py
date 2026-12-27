"""Migration safety tests for Phase 2D (`e5b2c9a4f301` from `d4a8e9f1b203`)."""

import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings

BACKEND_DIR = Path(__file__).resolve().parents[2]
PARENT_REV = "d4a8e9f1b203"
PHASE_2D_REV = "e5b2c9a4f301"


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


def _fresh_temp_db(admin_url: str, db_name: str):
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
        pytest.fail("PostgreSQL URL not configured for Phase 2D migration tests")
    sync_base = _sync_db_url(base_url)
    admin_url = sync_base.rsplit("/", 1)[0] + "/postgres"
    db_name = f"qb_2d_mig_{uuid.uuid4().hex[:8]}"
    url = _fresh_temp_db(admin_url, db_name)
    try:
        yield url
    finally:
        _drop_temp_db(admin_url, db_name)


def test_phase_2d_fresh_upgrade_and_constraints(temp_pg_url: str) -> None:
    res = _run_alembic(temp_pg_url, "upgrade", PHASE_2D_REV)
    assert res.returncode == 0, res.stderr

    engine = create_engine(temp_pg_url)
    try:
        insp = inspect(engine)
        assert "partnership_applications" in insp.get_table_names()

        loc_cols = {c["name"] for c in insp.get_columns("locations")}
        assert {
            "advisory_no_show_minutes",
            "operating_hours",
            "operational_support_contact",
        }.issubset(loc_cols)

        idem_indexes = {idx["name"] for idx in insp.get_indexes("queue_idempotency_keys")}
        assert "ix_queue_idempotency_created_at" in idem_indexes

        with engine.begin() as conn:
            rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
            assert rev == PHASE_2D_REV

            loc_id = uuid.uuid4()
            conn.execute(
                text(
                    "INSERT INTO locations (id, slug, name, category, address, city, city_code, "
                    "state, state_code, timezone, status, ownership_type, verification_status, "
                    "partnership_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :slug, 'Mig Test Clinic', 'hospital', '1 Road', 'Jaipur', "
                    "'jaipur', 'Rajasthan', 'rajasthan', 'Asia/Kolkata', 'active', 'private', "
                    "'unverified', 'unpartnered', 'draft', 'manually_maintained', false)"
                ),
                {"id": loc_id, "slug": f"mig-{uuid.uuid4().hex[:6]}"},
            )

            # Invalid advisory_no_show_minutes rejected by DB check constraint
            with pytest.raises(IntegrityError):
                with conn.begin_nested():
                    conn.execute(
                        text("UPDATE locations SET advisory_no_show_minutes = 0 WHERE id = :id"),
                        {"id": loc_id},
                    )

            # representative_verified=true without timestamp rejected
            with pytest.raises(IntegrityError):
                with conn.begin_nested():
                    conn.execute(
                        text(
                            "INSERT INTO partnership_applications "
                            "(id, location_id, official_facility_name, representative_name, "
                            "work_email, representative_verified, status) "
                            "VALUES (:id, :loc, 'Clinic', 'Rep', 'rep@example.org', true, "
                            "'submitted')"
                        ),
                        {"id": uuid.uuid4(), "loc": loc_id},
                    )

            # Valid advisory_no_show_minutes + paused service/counter succeed
            conn.execute(
                text("UPDATE locations SET advisory_no_show_minutes = 15 WHERE id = :id"),
                {"id": loc_id},
            )
            svc_id = uuid.uuid4()
            conn.execute(
                text(
                    "INSERT INTO services (id, location_id, name, status, availability_status, "
                    "verification_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :loc, 'OPD', 'active', 'paused', 'unverified', 'draft', "
                    "'manually_maintained', false)"
                ),
                {"id": svc_id, "loc": loc_id},
            )
            cnt_id = uuid.uuid4()
            conn.execute(
                text(
                    "INSERT INTO counters (id, service_id, name, status) "
                    "VALUES (:id, :svc, 'Counter 1', 'paused')"
                ),
                {"id": cnt_id, "svc": svc_id},
            )
    finally:
        engine.dispose()


def test_phase_2d_populated_upgrade_guarded_downgrade_and_reupgrade(temp_pg_url: str) -> None:
    res = _run_alembic(temp_pg_url, "upgrade", PARENT_REV)
    assert res.returncode == 0, res.stderr

    engine = create_engine(temp_pg_url)
    try:
        loc_id = uuid.uuid4()
        svc_id = uuid.uuid4()
        cnt_id = uuid.uuid4()
        qs_id = uuid.uuid4()
        now = datetime.now(UTC)
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO locations (id, slug, name, category, address, city, city_code, "
                    "state, state_code, timezone, status, ownership_type, verification_status, "
                    "partnership_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :slug, 'Existing Hospital', 'hospital', '2 Main', 'Indore', "
                    "'indore', 'Madhya Pradesh', 'madhya-pradesh', 'Asia/Kolkata', 'active', "
                    "'government', 'unverified', 'unpartnered', 'draft', 'manually_maintained', "
                    "false)"
                ),
                {"id": loc_id, "slug": f"pop-{uuid.uuid4().hex[:6]}"},
            )
            conn.execute(
                text(
                    "INSERT INTO services (id, location_id, name, status, availability_status, "
                    "verification_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :loc, 'General Desk', 'active', 'available', 'unverified', "
                    "'draft', 'manually_maintained', false)"
                ),
                {"id": svc_id, "loc": loc_id},
            )
            conn.execute(
                text(
                    "INSERT INTO counters (id, service_id, name, status) "
                    "VALUES (:id, :svc, 'C1', 'active')"
                ),
                {"id": cnt_id, "svc": svc_id},
            )
            conn.execute(
                text(
                    "INSERT INTO queue_sessions (id, service_id, token_code, token_is_legacy, "
                    "status, checked_in_at) "
                    "VALUES (:id, :svc, 'GEN-001', false, 'WAITING', :now)"
                ),
                {"id": qs_id, "svc": svc_id, "now": now},
            )

        # Upgrade populated DB to Phase 2D
        up = _run_alembic(temp_pg_url, "upgrade", PHASE_2D_REV)
        assert up.returncode == 0, up.stderr

        # Existing record preserved untouched
        with engine.connect() as conn:
            token = conn.execute(
                text("SELECT token_code FROM queue_sessions WHERE id = :id"), {"id": qs_id}
            ).scalar_one()
            assert token == "GEN-001"

        # Guarded downgrade refuses when Phase 2D application data exists
        app_id = uuid.uuid4()
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO partnership_applications "
                    "(id, location_id, official_facility_name, representative_name, work_email, "
                    "status) VALUES (:id, :loc, 'Existing Hospital', 'Dr. Rao', "
                    "'rao@example.org', 'submitted')"
                ),
                {"id": app_id, "loc": loc_id},
            )
        blocked_down = _run_alembic(temp_pg_url, "downgrade", PARENT_REV)
        assert blocked_down.returncode != 0
        assert "partnership_applications" in (blocked_down.stderr + blocked_down.stdout)

        # Clean data allows downgrade to parent revision and clean re-upgrade
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM partnership_applications WHERE id = :id"), {"id": app_id}
            )
        ok_down = _run_alembic(temp_pg_url, "downgrade", PARENT_REV)
        assert ok_down.returncode == 0, ok_down.stderr

        re_up = _run_alembic(temp_pg_url, "upgrade", PHASE_2D_REV)
        assert re_up.returncode == 0, re_up.stderr
    finally:
        engine.dispose()
