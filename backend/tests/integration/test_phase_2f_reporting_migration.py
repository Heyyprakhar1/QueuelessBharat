"""Migration safety tests for Phase 2F.2 reporting indexes (`f6c3d1e8a402` from `e5b2c9a4f301`)."""

import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text

from app.core.config import get_settings

BACKEND_DIR = Path(__file__).resolve().parents[2]
PARENT_REV = "e5b2c9a4f301"
PHASE_2F_REV = "f6c3d1e8a402"

EXPECTED_QS_INDEXES = {
    "ix_queue_sessions_service_completed_at",
    "ix_queue_sessions_service_checked_in_at",
    "ix_queue_sessions_completed_at",
    "ix_queue_sessions_issued_date",
}
EXPECTED_QE_INDEXES = {
    "ix_queue_events_service_type_time",
}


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
        pytest.fail("PostgreSQL URL not configured for Phase 2F migration tests")
    sync_base = _sync_db_url(base_url)
    admin_url = sync_base.rsplit("/", 1)[0] + "/postgres"
    db_name = f"qb_2f_mig_{uuid.uuid4().hex[:8]}"
    url = _fresh_temp_db(admin_url, db_name)
    try:
        yield url
    finally:
        _drop_temp_db(admin_url, db_name)


def test_phase_2f_fresh_upgrade_creates_indexes_and_defers_display_tokens(
    temp_pg_url: str,
) -> None:
    res = _run_alembic(temp_pg_url, "upgrade", PHASE_2F_REV)
    assert res.returncode == 0, res.stderr

    engine = create_engine(temp_pg_url)
    try:
        insp = inspect(engine)
        assert "facility_display_tokens" not in insp.get_table_names()

        qs_indexes = {idx["name"] for idx in insp.get_indexes("queue_sessions")}
        qe_indexes = {idx["name"] for idx in insp.get_indexes("queue_events")}
        assert EXPECTED_QS_INDEXES.issubset(qs_indexes)
        assert EXPECTED_QE_INDEXES.issubset(qe_indexes)

        with engine.connect() as conn:
            rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
            assert rev == PHASE_2F_REV
    finally:
        engine.dispose()


def test_phase_2f_populated_upgrade_downgrade_and_reupgrade(temp_pg_url: str) -> None:
    res = _run_alembic(temp_pg_url, "upgrade", PARENT_REV)
    assert res.returncode == 0, res.stderr

    engine = create_engine(temp_pg_url)
    try:
        loc_id = uuid.uuid4()
        svc_id = uuid.uuid4()
        qs_id = uuid.uuid4()
        now = datetime.now(UTC)
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO locations (id, slug, name, category, address, city, city_code, "
                    "state, state_code, timezone, status, ownership_type, verification_status, "
                    "partnership_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :slug, 'Report Mig Clinic', 'hospital', '1 Main', 'Pune', "
                    "'pune', 'Maharashtra', 'maharashtra', 'Asia/Kolkata', 'active', 'private', "
                    "'unverified', 'unpartnered', 'draft', 'manually_maintained', false)"
                ),
                {"id": loc_id, "slug": f"rmig-{uuid.uuid4().hex[:6]}"},
            )
            conn.execute(
                text(
                    "INSERT INTO services (id, location_id, name, status, availability_status, "
                    "verification_status, publication_status, data_provenance, is_archived) "
                    "VALUES (:id, :loc, 'OPD', 'active', 'available', 'unverified', 'draft', "
                    "'manually_maintained', false)"
                ),
                {"id": svc_id, "loc": loc_id},
            )
            conn.execute(
                text(
                    "INSERT INTO queue_sessions (id, service_id, token_code, token_is_legacy, "
                    "status, checked_in_at, completed_at) "
                    "VALUES (:id, :svc, 'OPD-001', false, 'COMPLETED', :now, :now)"
                ),
                {"id": qs_id, "svc": svc_id, "now": now},
            )

        up = _run_alembic(temp_pg_url, "upgrade", PHASE_2F_REV)
        assert up.returncode == 0, up.stderr

        down = _run_alembic(temp_pg_url, "downgrade", PARENT_REV)
        assert down.returncode == 0, down.stderr

        insp_down = inspect(engine)
        assert EXPECTED_QS_INDEXES.isdisjoint(
            {idx["name"] for idx in insp_down.get_indexes("queue_sessions")}
        )
        assert EXPECTED_QE_INDEXES.isdisjoint(
            {idx["name"] for idx in insp_down.get_indexes("queue_events")}
        )

        # Data intact after downgrade + re-upgrade
        re_up = _run_alembic(temp_pg_url, "upgrade", PHASE_2F_REV)
        assert re_up.returncode == 0, re_up.stderr
        with engine.connect() as conn:
            tok = conn.execute(
                text("SELECT token_code FROM queue_sessions WHERE id = :id"), {"id": qs_id}
            ).scalar_one()
            assert tok == "OPD-001"
    finally:
        engine.dispose()
