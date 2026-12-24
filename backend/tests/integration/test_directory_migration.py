"""Isolated Alembic migration tests for Sprint 1A civic directory provenance."""

import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings
from app.core.test_safety import validate_test_database_config

BACKEND_ROOT = Path(__file__).resolve().parents[2]


def _run_alembic(*args: str) -> None:
    env = os.environ.copy()
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(BACKEND_ROOT),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise AssertionError(
            f"alembic {' '.join(args)} failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}"
        )


@pytest.mark.database
def test_directory_migration_backfill_constraints_and_roundtrip():
    """Verifies downgrade -> legacy rows -> upgrade backfill -> DB constraints -> roundtrip."""
    settings = get_settings()
    validate_test_database_config(settings)
    sync_url = settings.sync_database_url
    engine = create_engine(sync_url)
    try:
        # 1. Downgrade to prior revision (2c8a4f1b9d30)
        _run_alembic("downgrade", "2c8a4f1b9d30")

        # 2. Insert legacy pre-directory rows (including duplicate city+name collision)
        loc_a = uuid.uuid4()
        loc_b = uuid.uuid4()
        svc_a = uuid.uuid4()
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO locations "
                    "(id, name, category, address, city, state, timezone, status) "
                    "VALUES (:id, 'Shared Office', 'government_office', '1 Way', "
                    "'SampleCity', 'SampleState', 'Asia/Kolkata', 'active')"
                ),
                {"id": loc_a},
            )
            conn.execute(
                text(
                    "INSERT INTO locations "
                    "(id, name, category, address, city, state, timezone, status) "
                    "VALUES (:id, 'Shared Office', 'government_office', '2 Way', "
                    "'SampleCity', 'SampleState', 'Asia/Kolkata', 'active')"
                ),
                {"id": loc_b},
            )
            conn.execute(
                text(
                    "INSERT INTO services (id, location_id, name, status) "
                    "VALUES (:id, :loc_id, 'Legacy Service', 'active')"
                ),
                {"id": svc_a, "loc_id": loc_a},
            )

        # 3. Upgrade to head (7b4e9c2d1f10)
        _run_alembic("upgrade", "head")

        # 4. Verify honest backfill classification and collision-free slugs
        with engine.connect() as conn:
            rows = conn.execute(
                text(
                    "SELECT id, slug, city_code, state_code, ownership_type, verification_status, "
                    "partnership_status, publication_status, data_provenance, is_archived "
                    "FROM locations WHERE id IN (:a, :b)"
                ),
                {"a": loc_a, "b": loc_b},
            ).fetchall()
            assert len(rows) == 2
            slugs = {r[1] for r in rows}
            assert len(slugs) == 2
            for row in rows:
                assert row[2] == "samplecity"
                assert row[3] == "samplestate"
                assert row[4] == "unknown"
                assert row[5] == "unverified"
                assert row[6] == "unpartnered"
                assert row[7] == "draft"
                assert row[8] == "simulated"
                assert row[9] is False

            svc_row = conn.execute(
                text(
                    "SELECT publication_status, data_provenance, verification_status, "
                    "availability_status, is_archived FROM services WHERE id = :s"
                ),
                {"s": svc_a},
            ).one()
            assert svc_row == ("draft", "simulated", "unverified", "unknown", False)

        # 5. Verify DB check constraints block simulated+verified and simulated+active_partner
        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                conn.execute(
                    text(
                        "UPDATE locations SET verification_status = 'verified', "
                        "last_verified_at = now() WHERE id = :id"
                    ),
                    {"id": loc_a},
                )
        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                conn.execute(
                    text(
                        "UPDATE locations SET partnership_status = 'active_partner' WHERE id = :id"
                    ),
                    {"id": loc_a},
                )

        # 6. Verify clean downgrade and re-upgrade round-trip
        _run_alembic("downgrade", "2c8a4f1b9d30")
        _run_alembic("upgrade", "head")
    finally:
        # Clean test rows and ensure DB stays at head
        try:
            _run_alembic("upgrade", "head")
            with engine.begin() as conn:
                conn.execute(text("DELETE FROM services WHERE name = 'Legacy Service'"))
                conn.execute(text("DELETE FROM locations WHERE name = 'Shared Office'"))
        finally:
            engine.dispose()
