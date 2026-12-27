"""Migration safety & DB constraint tests for Phase 3A.2A (`b8e5f3a0d614`)."""

import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    LocationStatus,
    ObservationSource,
    QueueSessionStatus,
    ServiceStatus,
    UserRole,
)
from app.domain.models import Location, QueueSession, Service, User, WaitObservation

BACKEND_DIR = Path(__file__).resolve().parents[2]
PREV_REV = "a7d4e2f9c503"
NEW_REV = "b8e5f3a0d614"


def _run_alembic(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(BACKEND_DIR),
        capture_output=True,
        text=True,
    )


async def _seed_service_and_user(db: AsyncSession) -> tuple[Location, Service, User]:
    loc = Location(
        slug=f"m3a2a-{uuid.uuid4().hex[:8]}",
        name="Phase 3A.2A Test Facility",
        category=LocationCategory.HOSPITAL.value,
        address="1 Civic Way",
        city="Pune",
        city_code="pune",
        state="Maharashtra",
        state_code="maharashtra",
        status=LocationStatus.ACTIVE.value,
        data_provenance=DataProvenance.SIMULATED.value,
    )
    db.add(loc)
    await db.flush()

    svc = Service(
        location_id=loc.id,
        name="General Queue",
        status=ServiceStatus.ACTIVE.value,
        data_provenance=DataProvenance.SIMULATED.value,
    )
    user = User(
        email=f"cit-{uuid.uuid4().hex[:8]}@example.test",
        full_name="Test Citizen",
        role=UserRole.CITIZEN.value,
        is_active=True,
    )
    db.add_all([svc, user])
    await db.commit()
    return loc, svc, user


@pytest.mark.database
class TestPhase3A2AMigrationAndConstraints:
    """Verifies preflight refusal, guarded downgrade, partial unique index, and checks."""

    async def test_preflight_refuses_duplicate_active_citizen_sessions_without_mutating(
        self, db_session: AsyncSession
    ):
        _, svc, user = await _seed_service_and_user(db_session)
        now = datetime.now(UTC)

        # Downgrade to previous revision cleanly (table empty of attributed obs)
        down = _run_alembic("downgrade", PREV_REV)
        assert down.returncode == 0, down.stderr

        try:
            # Insert two duplicate WAITING citizen-owned rows directly
            q1 = QueueSession(
                service_id=svc.id,
                user_uuid=user.id,
                token_code="DUP-001",
                status=QueueSessionStatus.WAITING.value,
                checked_in_at=now,
            )
            q2 = QueueSession(
                service_id=svc.id,
                user_uuid=user.id,
                token_code="DUP-002",
                status=QueueSessionStatus.CALLED.value,
                checked_in_at=now,
            )
            db_session.add_all([q1, q2])
            await db_session.commit()

            blocked = _run_alembic("upgrade", NEW_REV)
            assert blocked.returncode != 0
            assert "duplicate active citizen queue sessions detected" in blocked.stderr

            # Verify historical rows were NOT silently deleted or modified
            count = (
                await db_session.execute(
                    text("SELECT COUNT(*) FROM queue_sessions WHERE user_uuid = :uid"),
                    {"uid": user.id},
                )
            ).scalar_one()
            assert count == 2
        finally:
            await db_session.execute(
                text("DELETE FROM queue_sessions WHERE user_uuid = :uid"),
                {"uid": user.id},
            )
            await db_session.commit()
            up = _run_alembic("upgrade", NEW_REV)
            assert up.returncode == 0, up.stderr

    async def test_preflight_refuses_out_of_bounds_wait_observations(
        self, db_session: AsyncSession
    ):
        _, svc, _ = await _seed_service_and_user(db_session)
        now = datetime.now(UTC)

        down = _run_alembic("downgrade", PREV_REV)
        assert down.returncode == 0, down.stderr

        try:
            await db_session.execute(
                text(
                    """
                    INSERT INTO wait_observations
                        (id, service_id, observed_at, people_ahead, active_counters, source)
                    VALUES (:id, :sid, :obs_at, 6000, 1, 'USER_REPORTED')
                    """
                ),
                {"id": uuid.uuid4(), "sid": svc.id, "obs_at": now},
            )
            await db_session.commit()

            blocked = _run_alembic("upgrade", NEW_REV)
            assert blocked.returncode != 0
            assert "exceeding API upper bounds" in blocked.stderr
        finally:
            await db_session.execute(
                text("DELETE FROM wait_observations WHERE service_id = :sid"),
                {"sid": svc.id},
            )
            await db_session.commit()
            up = _run_alembic("upgrade", NEW_REV)
            assert up.returncode == 0, up.stderr

    async def test_guarded_downgrade_refuses_attributed_observations(
        self, db_session: AsyncSession
    ):
        _, svc, user = await _seed_service_and_user(db_session)
        now = datetime.now(UTC)
        obs = WaitObservation(
            service_id=svc.id,
            submitted_by_user_id=user.id,
            observed_at=now,
            people_ahead=3,
            active_counters=1,
            source=ObservationSource.USER_REPORTED.value,
        )
        db_session.add(obs)
        await db_session.commit()

        blocked = _run_alembic("downgrade", PREV_REV)
        assert blocked.returncode != 0
        assert "submitted_by_user_id attribution" in blocked.stderr

        # Clean up and verify clean downgrade + re-upgrade
        await db_session.execute(
            text("DELETE FROM wait_observations WHERE id = :oid"), {"oid": obs.id}
        )
        await db_session.commit()

        down = _run_alembic("downgrade", PREV_REV)
        assert down.returncode == 0, down.stderr
        up = _run_alembic("upgrade", NEW_REV)
        assert up.returncode == 0, up.stderr

    async def test_partial_unique_index_and_observation_check_constraints(
        self, db_session: AsyncSession
    ):
        _, svc, user = await _seed_service_and_user(db_session)
        svc_id = svc.id
        user_id = user.id
        now = datetime.now(UTC)

        # Active citizen session succeeds
        s1 = QueueSession(
            service_id=svc_id,
            user_uuid=user_id,
            token_code="U-001",
            status=QueueSessionStatus.WAITING.value,
            checked_in_at=now,
        )
        db_session.add(s1)
        await db_session.commit()
        s1_id = s1.id

        # Duplicate active citizen session fails at DB constraint level
        s2 = QueueSession(
            service_id=svc_id,
            user_uuid=user_id,
            token_code="U-002",
            status=QueueSessionStatus.IN_SERVICE.value,
            checked_in_at=now,
        )
        db_session.add(s2)
        with pytest.raises((IntegrityError, DBAPIError)):
            await db_session.commit()
        await db_session.rollback()

        # Walk-ins (user_uuid IS NULL) are permitted in parallel
        w1 = QueueSession(
            service_id=svc_id,
            user_uuid=None,
            user_id="Walk-in 1",
            token_code="W-001",
            status=QueueSessionStatus.WAITING.value,
            checked_in_at=now,
        )
        w2 = QueueSession(
            service_id=svc_id,
            user_uuid=None,
            user_id="Walk-in 2",
            token_code="W-002",
            status=QueueSessionStatus.WAITING.value,
            checked_in_at=now,
        )
        db_session.add_all([w1, w2])
        await db_session.commit()

        # Terminal state allows rejoin at DB level
        s1 = await db_session.get(QueueSession, s1_id)
        assert s1 is not None
        s1.status = QueueSessionStatus.COMPLETED.value
        s1.completed_at = now
        await db_session.commit()

        s3 = QueueSession(
            service_id=svc_id,
            user_uuid=user_id,
            token_code="U-003",
            status=QueueSessionStatus.WAITING.value,
            checked_in_at=now,
        )
        db_session.add(s3)
        await db_session.commit()

        # Upper-bound check constraints on wait_observations
        for kwargs in (
            {"people_ahead": 5001, "active_counters": 1, "reported_wait_minutes": None},
            {"people_ahead": 1, "active_counters": 101, "reported_wait_minutes": None},
            {"people_ahead": 1, "active_counters": 1, "reported_wait_minutes": 1441.0},
        ):
            bad_obs = WaitObservation(
                service_id=svc_id,
                submitted_by_user_id=user_id,
                observed_at=now,
                source=ObservationSource.USER_REPORTED.value,
                **kwargs,
            )
            db_session.add(bad_obs)
            with pytest.raises((IntegrityError, DBAPIError)):
                await db_session.commit()
            await db_session.rollback()
