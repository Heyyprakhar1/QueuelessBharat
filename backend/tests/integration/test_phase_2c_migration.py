"""Migration upgrade/downgrade safety tests for Phase 2C revision d4a8e9f1b203."""

import os
import subprocess
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import text

from app.db.session import async_session_factory, engine

BACKEND_DIR = Path(__file__).resolve().parents[2]


def _run_alembic(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [str(BACKEND_DIR / ".venv" / "bin" / "python"), "-m", "alembic", *args],
        cwd=str(BACKEND_DIR),
        env=os.environ.copy(),
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.database
async def test_phase_2c_migration_backfill_conflict_guard_and_downgrade():
    """Tests legacy backfill, conflicting active-session refusal, and guarded downgrade."""
    await engine.dispose()
    res_down = _run_alembic("downgrade", "a3f1c8e2d901")
    assert res_down.returncode == 0, res_down.stderr

    loc_id = uuid.uuid4()
    svc_id = uuid.uuid4()
    cnt_id = uuid.uuid4()
    qs_wait_id = uuid.uuid4()
    qs_in_id = uuid.uuid4()
    now = datetime.now(UTC)

    async with async_session_factory() as session:
        await session.execute(
            text(
                """
                INSERT INTO locations (id, slug, name, category, address, city, city_code, state,
                    state_code, timezone, status, ownership_type, verification_status,
                    partnership_status, publication_status, data_provenance, is_archived)
                VALUES (:id, 'p2c-mig-loc', 'Mig Hospital', 'hospital', '1 Rd', 'MigC',
                    'migc', 'MigS', 'migs', 'Asia/Kolkata', 'active', 'government',
                    'unverified', 'active_partner', 'draft', 'manually_maintained', false)
                """
            ),
            {"id": loc_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO services (id, location_id, name, status, publication_status,
                    data_provenance, verification_status, availability_status, is_archived)
                VALUES (:id, :loc_id, 'OPD General', 'active', 'draft',
                    'manually_maintained', 'unverified', 'available', false)
                """
            ),
            {"id": svc_id, "loc_id": loc_id},
        )
        await session.execute(
            text(
                "INSERT INTO counters (id, service_id, name, status) "
                "VALUES (:id, :svc_id, 'Counter 1', 'active')"
            ),
            {"id": cnt_id, "svc_id": svc_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO queue_sessions (id, service_id, status, checked_in_at)
                VALUES (:w_id, :svc_id, 'WAITING', :now),
                       (:i_id, :svc_id, 'IN_SERVICE', :now)
                """
            ),
            {"w_id": qs_wait_id, "i_id": qs_in_id, "svc_id": svc_id, "now": now},
        )
        await session.execute(
            text(
                """
                INSERT INTO service_sessions (id, queue_session_id, service_id, counter_id,
                    started_at)
                VALUES (:id, :qs_id, :svc_id, :cnt_id, :now)
                """
            ),
            {"id": uuid.uuid4(), "qs_id": qs_in_id, "svc_id": svc_id, "cnt_id": cnt_id, "now": now},
        )
        await session.execute(
            text(
                """
                INSERT INTO queue_events (id, queue_session_id, event_type, event_time, metadata)
                VALUES (:id, :qs_id, 'CHECKED_IN', :now, '{}'::jsonb)
                """
            ),
            {"id": uuid.uuid4(), "qs_id": qs_wait_id, "now": now},
        )
        # Second conflicting IN_SERVICE session occupying same counter -> upgrade MUST abort!
        qs_conflict_id = uuid.uuid4()
        await session.execute(
            text(
                """
                INSERT INTO queue_sessions (id, service_id, status, checked_in_at)
                VALUES (:id, :svc_id, 'IN_SERVICE', :now)
                """
            ),
            {"id": qs_conflict_id, "svc_id": svc_id, "now": now},
        )
        await session.execute(
            text(
                """
                INSERT INTO service_sessions (id, queue_session_id, service_id, counter_id,
                    started_at)
                VALUES (:id, :qs_id, :svc_id, :cnt_id, :now)
                """
            ),
            {
                "id": uuid.uuid4(),
                "qs_id": qs_conflict_id,
                "svc_id": svc_id,
                "cnt_id": cnt_id,
                "now": now,
            },
        )
        await session.commit()
    await engine.dispose()

    blocked_up = _run_alembic("upgrade", "head")
    assert blocked_up.returncode != 0
    assert "multiple IN_SERVICE queue_sessions occupy" in (blocked_up.stderr + blocked_up.stdout)

    # Reconcile conflicting test row explicitly (delete only synthetic conflict row)
    async with async_session_factory() as session:
        await session.execute(
            text("DELETE FROM service_sessions WHERE queue_session_id = :id"),
            {"id": qs_conflict_id},
        )
        await session.execute(
            text("DELETE FROM queue_sessions WHERE id = :id"), {"id": qs_conflict_id}
        )
        await session.commit()
    await engine.dispose()

    # Now upgrade succeeds cleanly!
    res_up = _run_alembic("upgrade", "head")
    assert res_up.returncode == 0, res_up.stderr

    async with async_session_factory() as session:
        w_row = (
            await session.execute(
                text(
                    "SELECT token_code, token_is_legacy, issued_date, active_counter_id "
                    "FROM queue_sessions WHERE id = :id"
                ),
                {"id": qs_wait_id},
            )
        ).one()
        assert w_row[0].startswith("LEG-")
        assert w_row[1] is True
        assert w_row[2] is None  # historical issuance date NOT fabricated

        i_row = (
            await session.execute(
                text("SELECT active_counter_id FROM queue_sessions WHERE id = :id"),
                {"id": qs_in_id},
            )
        ).one()
        assert i_row[0] == cnt_id

        # Historical queue_events keep NULL actor attribution (never fabricated)
        ev_actor = (
            await session.execute(
                text("SELECT actor_user_id FROM queue_events WHERE queue_session_id = :id"),
                {"id": qs_wait_id},
            )
        ).scalar_one()
        assert ev_actor is None

        # Insert CALLED session -> downgrade MUST refuse!
        await session.execute(
            text("UPDATE queue_sessions SET status = 'CALLED' WHERE id = :id"),
            {"id": qs_wait_id},
        )
        await session.commit()
    await engine.dispose()

    blocked_down = _run_alembic("downgrade", "a3f1c8e2d901")
    assert blocked_down.returncode != 0

    # Clean up and verify clean downgrade + re-upgrade to head
    async with async_session_factory() as session:
        await session.execute(
            text(
                "TRUNCATE TABLE directory_audit_logs, counter_assignments, facility_memberships, "
                "auth_refresh_tokens, auth_sessions, queue_idempotency_keys, "
                "daily_token_sequences, queue_events, service_sessions, queue_sessions, "
                "counters, services, locations, users, user_identities, "
                "wait_observations, estimates CASCADE;"
            )
        )
        await session.commit()
    await engine.dispose()

    clean_down = _run_alembic("downgrade", "a3f1c8e2d901")
    assert clean_down.returncode == 0, clean_down.stderr
    clean_up = _run_alembic("upgrade", "head")
    assert clean_up.returncode == 0, clean_up.stderr


@pytest.mark.database
async def test_phase_2c_migration_aborts_on_legacy_prefix_collision():
    """Two UUIDs sharing the first 8 hex chars in one service must abort upgrade safely."""
    await engine.dispose()
    res_down = _run_alembic("downgrade", "a3f1c8e2d901")
    assert res_down.returncode == 0, res_down.stderr

    loc_id = uuid.uuid4()
    svc_id = uuid.uuid4()
    qs1 = uuid.UUID("deadbeef-0000-4000-8000-000000000001")
    qs2 = uuid.UUID("deadbeef-0000-4000-8000-000000000002")
    now = datetime.now(UTC)

    async with async_session_factory() as session:
        await session.execute(
            text(
                """
                INSERT INTO locations (id, slug, name, category, address, city, city_code, state,
                    state_code, timezone, status, ownership_type, verification_status,
                    partnership_status, publication_status, data_provenance, is_archived)
                VALUES (:id, 'p2c-col-loc', 'Col Hospital', 'hospital', '1 Rd', 'ColC',
                    'colc', 'ColS', 'cols', 'Asia/Kolkata', 'active', 'government',
                    'unverified', 'unpartnered', 'draft', 'manually_maintained', false)
                """
            ),
            {"id": loc_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO services (id, location_id, name, status, publication_status,
                    data_provenance, verification_status, availability_status, is_archived)
                VALUES (:id, :loc_id, 'Col OPD', 'active', 'draft',
                    'manually_maintained', 'unverified', 'unknown', false)
                """
            ),
            {"id": svc_id, "loc_id": loc_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO queue_sessions (id, service_id, status, checked_in_at)
                VALUES (:q1, :svc_id, 'WAITING', :now),
                       (:q2, :svc_id, 'WAITING', :now)
                """
            ),
            {"q1": qs1, "q2": qs2, "svc_id": svc_id, "now": now},
        )
        await session.commit()
    await engine.dispose()

    blocked = _run_alembic("upgrade", "head")
    assert blocked.returncode != 0
    assert "legacy token backfill collision detected" in (blocked.stderr + blocked.stdout)

    async with async_session_factory() as session:
        await session.execute(text("TRUNCATE TABLE queue_sessions, services, locations CASCADE;"))
        await session.commit()
    await engine.dispose()

    res_up = _run_alembic("upgrade", "head")
    assert res_up.returncode == 0, res_up.stderr
