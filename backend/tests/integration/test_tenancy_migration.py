"""Migration upgrade/downgrade safety tests for Phase 2B revision a3f1c8e2d901."""

import os
import subprocess
import uuid
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.db.session import async_session_factory, engine

BACKEND_DIR = Path(__file__).resolve().parents[2]


def _run_alembic(*args: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    return subprocess.run(
        [str(BACKEND_DIR / ".venv" / "bin" / "python"), "-m", "alembic", *args],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.database
async def test_phase_2b_migration_upgrade_preserves_legacy_data_and_downgrade_guard():
    """Tests downgrade -> seed legacy 1C rows -> upgrade -> verify -> guarded downgrade."""
    # Ensure clean slate before downgrading to 7b4e9c2d1f10
    await engine.dispose()
    res_down = _run_alembic("downgrade", "7b4e9c2d1f10")
    assert res_down.returncode == 0, res_down.stderr

    # Insert representative Sprint 1C legacy records at revision 7b4e9c2d1f10
    loc_id = uuid.uuid4()
    svc_id = uuid.uuid4()
    user_id = uuid.uuid4()
    async with async_session_factory() as session:
        await session.execute(
            text(
                """
                INSERT INTO locations (id, slug, name, category, address, city, city_code, state,
                    state_code, timezone, status, ownership_type, verification_status,
                    partnership_status, publication_status, data_provenance, is_archived)
                VALUES (:id, 'legacy-mig-loc', 'Legacy Clinic', 'hospital', '1 Road', 'CityM',
                    'citym', 'StateM', 'statem', 'Asia/Kolkata', 'active', 'government',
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
                VALUES (:id, :loc_id, 'Legacy OPD', 'active', 'draft',
                    'manually_maintained', 'unverified', 'unknown', false)
                """
            ),
            {"id": svc_id, "loc_id": loc_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO users (id, email, full_name, role, is_active, assigned_service_id)
                VALUES (:id, 'legacy.op@example.org', 'Legacy Op', 'OPERATOR', true, :svc_id)
                """
            ),
            {"id": user_id, "svc_id": svc_id},
        )
        await session.commit()
    await engine.dispose()

    # Upgrade to head (a3f1c8e2d901)
    res_up = _run_alembic("upgrade", "head")
    assert res_up.returncode == 0, res_up.stderr

    # Verify legacy records preserved & NO automatic partnership or membership created
    async with async_session_factory() as session:
        p_status = (
            await session.execute(
                text("SELECT partnership_status FROM locations WHERE id = :id"), {"id": loc_id}
            )
        ).scalar_one()
        assert p_status == "unpartnered"

        fm_count = (
            await session.execute(text("SELECT count(*) FROM facility_memberships"))
        ).scalar_one()
        assert fm_count == 0

        # DB constraint enforces OPERATOR membership must have assigned_service_id
        with pytest.raises(IntegrityError):
            await session.execute(
                text(
                    """
                    INSERT INTO facility_memberships
                        (id, location_id, user_id, facility_role, assigned_service_id, is_active)
                    VALUES (:id, :loc_id, :user_id, 'OPERATOR', NULL, true)
                    """
                ),
                {"id": uuid.uuid4(), "loc_id": loc_id, "user_id": user_id},
            )
        await session.rollback()

        # Verify composite FK & user-level active assignment uniqueness across 2 facilities
        loc_b_id = uuid.uuid4()
        svc_b_id = uuid.uuid4()
        cnt_a_id = uuid.uuid4()
        cnt_b_id = uuid.uuid4()
        other_user_id = uuid.uuid4()
        fm_a_id = uuid.uuid4()
        fm_b_id = uuid.uuid4()
        await session.execute(
            text(
                """
                INSERT INTO locations (id, slug, name, category, address, city, city_code, state,
                    state_code, timezone, status, ownership_type, verification_status,
                    partnership_status, publication_status, data_provenance, is_archived)
                VALUES (:id, 'legacy-mig-loc-b', 'Legacy Clinic B', 'hospital', '2 Road', 'CityM',
                    'citym', 'StateM', 'statem', 'Asia/Kolkata', 'active', 'government',
                    'unverified', 'unpartnered', 'draft', 'manually_maintained', false)
                """
            ),
            {"id": loc_b_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO services (id, location_id, name, status, publication_status,
                    data_provenance, verification_status, availability_status, is_archived)
                VALUES (:id, :loc_id, 'Legacy OPD B', 'active', 'draft',
                    'manually_maintained', 'unverified', 'unknown', false)
                """
            ),
            {"id": svc_b_id, "loc_id": loc_b_id},
        )
        await session.execute(
            text(
                "INSERT INTO counters (id, service_id, name, status) "
                "VALUES (:id, :svc_id, 'C-A1', 'active')"
            ),
            {"id": cnt_a_id, "svc_id": svc_id},
        )
        await session.execute(
            text(
                "INSERT INTO counters (id, service_id, name, status) "
                "VALUES (:id, :svc_id, 'C-B1', 'active')"
            ),
            {"id": cnt_b_id, "svc_id": svc_b_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO users (id, email, full_name, role, is_active)
                VALUES (:id, 'other.op@example.org', 'Other Op', 'OPERATOR', true)
                """
            ),
            {"id": other_user_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO facility_memberships
                    (id, location_id, user_id, facility_role, assigned_service_id, is_active)
                VALUES (:id, :loc_id, :user_id, 'OPERATOR', :svc_id, true)
                """
            ),
            {"id": fm_a_id, "loc_id": loc_id, "user_id": user_id, "svc_id": svc_id},
        )
        await session.execute(
            text(
                """
                INSERT INTO facility_memberships
                    (id, location_id, user_id, facility_role, assigned_service_id, is_active)
                VALUES (:id, :loc_id, :user_id, 'OPERATOR', :svc_id, true)
                """
            ),
            {"id": fm_b_id, "loc_id": loc_b_id, "user_id": user_id, "svc_id": svc_b_id},
        )
        await session.commit()

        # Composite FK rejects mismatched counter_assignments.user_id
        with pytest.raises(IntegrityError):
            await session.execute(
                text(
                    """
                    INSERT INTO counter_assignments
                        (id, counter_id, facility_membership_id, user_id)
                    VALUES (:id, :cnt_id, :fm_id, :wrong_uid)
                    """
                ),
                {
                    "id": uuid.uuid4(),
                    "cnt_id": cnt_a_id,
                    "fm_id": fm_a_id,
                    "wrong_uid": other_user_id,
                },
            )
        await session.rollback()

        # First active assignment succeeds; second active assignment for SAME user
        # across Facility B membership is rejected by uq_counter_assignments_active_user
        await session.execute(
            text(
                """
                INSERT INTO counter_assignments (id, counter_id, facility_membership_id, user_id)
                VALUES (:id, :cnt_id, :fm_id, :uid)
                """
            ),
            {"id": uuid.uuid4(), "cnt_id": cnt_a_id, "fm_id": fm_a_id, "uid": user_id},
        )
        await session.commit()
        with pytest.raises(IntegrityError):
            await session.execute(
                text(
                    """
                    INSERT INTO counter_assignments
                        (id, counter_id, facility_membership_id, user_id)
                    VALUES (:id, :cnt_id, :fm_id, :uid)
                    """
                ),
                {"id": uuid.uuid4(), "cnt_id": cnt_b_id, "fm_id": fm_b_id, "uid": user_id},
            )
        await session.rollback()

        # Insert tenancy audit row -> downgrade must fail safely to preserve immutable history
        audit_id = uuid.uuid4()
        await session.execute(
            text(
                """
                INSERT INTO directory_audit_logs (id, actor_user_id, entity_type, entity_id,
                    action, changes)
                VALUES (:id, :user_id, 'facility_membership', :eid,
                    'facility_membership.created', '{}'::jsonb)
                """
            ),
            {"id": audit_id, "user_id": user_id, "eid": uuid.uuid4()},
        )
        await session.commit()
    await engine.dispose()

    blocked_down = _run_alembic("downgrade", "7b4e9c2d1f10")
    assert blocked_down.returncode != 0

    # Clean up test rows in disposable DB so subsequent tests start cleanly at head
    async with async_session_factory() as session:
        await session.execute(
            text(
                "TRUNCATE TABLE directory_audit_logs, counter_assignments, facility_memberships, "
                "auth_refresh_tokens, auth_sessions, users, user_identities, locations, services, "
                "counters, queue_sessions, queue_events, service_sessions, "
                "wait_observations, estimates CASCADE;"
            )
        )
        await session.commit()
    await engine.dispose()

    # With no tenancy audit rows, downgrade & re-upgrade succeed cleanly
    clean_down = _run_alembic("downgrade", "7b4e9c2d1f10")
    assert clean_down.returncode == 0, clean_down.stderr
    clean_up = _run_alembic("upgrade", "head")
    assert clean_up.returncode == 0, clean_up.stderr
