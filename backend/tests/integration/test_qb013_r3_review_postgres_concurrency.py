"""Real PostgreSQL concurrency and atomicity integration tests for directory reviews.

Executed automatically inside CI against an ephemeral postgres:16-alpine container
(and fail-closed guarded by `assert_safe_test_database` in `conftest.py`).
Never mocks database sessions or row locks.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app.core.security import get_password_hash
from app.core.test_safety import assert_safe_test_database
from app.db.session import async_session_factory
from app.domain.enums import DataProvenance, UserRole, VerificationStatus
from app.domain.exceptions import ConflictError, DomainError
from app.domain.models import DirectoryAuditLog, Location, User
from app.schemas.directory import AdminVerificationReviewRequest
from app.services.directory_service import DirectoryService


async def _seed_admin_and_facility(
    *,
    name_suffix: str,
    provenance: str = DataProvenance.VERIFIED_SOURCE.value,
) -> tuple[uuid.UUID, uuid.UUID, datetime]:
    async with async_session_factory() as session:
        await assert_safe_test_database(session)
        admin = User(
            email=f"r3.pg.{uuid.uuid4().hex[:8]}@example.test",
            full_name="R3 PG Admin",
            hashed_password=get_password_hash("StrongTestPass!2026"),
            role=UserRole.ADMIN,
            is_active=True,
        )
        loc = Location(
            id=uuid.uuid4(),
            slug=f"r3-pg-{uuid.uuid4().hex[:10]}",
            name=f"R3 Postgres Civic Office {name_suffix}",
            category="government_office",
            address="10 Isolation Road",
            city="Pune",
            city_code="pune",
            state="Maharashtra",
            state_code="maharashtra",
            timezone="Asia/Kolkata",
            status="active",
            ownership_type="government",
            verification_status=VerificationStatus.IN_REVIEW.value,
            partnership_status="unpartnered",
            publication_status="draft",
            data_provenance=provenance,
            source_title="Official Gazette",
            source_url="https://example.org/gazette",
            is_archived=False,
        )
        session.add(admin)
        session.add(loc)
        await session.commit()
        await session.refresh(loc)
        return admin.id, loc.id, loc.updated_at


async def _run_review_in_independent_session(
    facility_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_status: VerificationStatus,
    expected_updated_at: datetime,
    note: str,
    barrier: asyncio.Barrier | None = None,
) -> tuple[str, datetime | None]:
    async with async_session_factory() as session:
        await assert_safe_test_database(session)
        if barrier is not None:
            await barrier.wait()
        svc = DirectoryService(session)
        try:
            resp = await svc.admin_review_facility(
                facility_id,
                AdminVerificationReviewRequest(
                    verification_status=target_status,
                    expected_updated_at=expected_updated_at,
                    note=note,
                ),
                actor_user_id=actor_id,
            )
            return "ok", resp.updated_at
        except ConflictError:
            await session.rollback()
            return "conflict", None


@pytest.mark.asyncio
async def test_a_ten_contention_iterations_exactly_one_commits() -> None:
    for iteration in range(10):
        admin_id, fac_id, v1 = await _seed_admin_and_facility(name_suffix=f"iter-{iteration}")
        barrier = asyncio.Barrier(2)

        res_a, res_b = await asyncio.wait_for(
            asyncio.gather(
                _run_review_in_independent_session(
                    fac_id,
                    admin_id,
                    VerificationStatus.VERIFIED,
                    v1,
                    f"Reviewer A iter {iteration}",
                    barrier,
                ),
                _run_review_in_independent_session(
                    fac_id,
                    admin_id,
                    VerificationStatus.REJECTED,
                    v1,
                    f"Reviewer B iter {iteration}",
                    barrier,
                ),
            ),
            timeout=15.0,
        )

        outcomes = sorted([res_a[0], res_b[0]])
        assert outcomes == ["conflict", "ok"], f"Iteration {iteration} outcomes={outcomes}"

        async with async_session_factory() as check_session:
            await assert_safe_test_database(check_session)
            loc = (
                await check_session.execute(select(Location).where(Location.id == fac_id))
            ).scalar_one()
            audit_count = (
                await check_session.execute(
                    select(func.count(DirectoryAuditLog.id)).where(
                        DirectoryAuditLog.entity_id == fac_id,
                        DirectoryAuditLog.action == "facility.reviewed",
                    )
                )
            ).scalar_one()
            assert loc.verification_status in {
                VerificationStatus.VERIFIED.value,
                VerificationStatus.REJECTED.value,
            }
            assert loc.updated_at > v1
            assert audit_count == 1


@pytest.mark.asyncio
async def test_b_and_h_concurrent_identical_and_stale_retry_produce_single_audit() -> None:
    admin_id, fac_id, v1 = await _seed_admin_and_facility(name_suffix="identical")
    barrier = asyncio.Barrier(2)

    res_a, res_b = await asyncio.wait_for(
        asyncio.gather(
            _run_review_in_independent_session(
                fac_id, admin_id, VerificationStatus.VERIFIED, v1, "Same intent", barrier
            ),
            _run_review_in_independent_session(
                fac_id, admin_id, VerificationStatus.VERIFIED, v1, "Same intent", barrier
            ),
        ),
        timeout=15.0,
    )
    assert sorted([res_a[0], res_b[0]]) == ["conflict", "ok"]

    # Retry simulating lost network response with stale V1 must conflict safely
    retry_outcome, _ = await _run_review_in_independent_session(
        fac_id, admin_id, VerificationStatus.VERIFIED, v1, "Retry lost response"
    )
    assert retry_outcome == "conflict"

    async with async_session_factory() as check_session:
        audit_count = (
            await check_session.execute(
                select(func.count(DirectoryAuditLog.id)).where(
                    DirectoryAuditLog.entity_id == fac_id,
                    DirectoryAuditLog.action == "facility.reviewed",
                )
            )
        ).scalar_one()
        assert audit_count == 1


@pytest.mark.asyncio
async def test_c_delayed_stale_submission_preserves_newer_version() -> None:
    admin_id, fac_id, v1 = await _seed_admin_and_facility(name_suffix="delayed")
    outcome_b, v2 = await _run_review_in_independent_session(
        fac_id, admin_id, VerificationStatus.VERIFIED, v1, "B commits V2"
    )
    assert outcome_b == "ok" and v2 is not None and v2 > v1

    outcome_a, _ = await _run_review_in_independent_session(
        fac_id, admin_id, VerificationStatus.REJECTED, v1, "A submits stale V1"
    )
    assert outcome_a == "conflict"

    async with async_session_factory() as check_session:
        loc = (
            await check_session.execute(select(Location).where(Location.id == fac_id))
        ).scalar_one()
        assert loc.verification_status == VerificationStatus.VERIFIED.value
        assert loc.updated_at == v2


@pytest.mark.asyncio
async def test_e_and_f_audit_failure_rolls_back_facility_update() -> None:
    admin_id, fac_id, v1 = await _seed_admin_and_facility(name_suffix="rollback")

    async with async_session_factory() as session:
        await assert_safe_test_database(session)
        svc = DirectoryService(session)

        async def _boom(*_args, **_kwargs) -> None:
            raise RuntimeError("Simulated audit write failure")

        svc._record_audit = _boom  # type: ignore[method-assign]
        with pytest.raises(RuntimeError, match="Simulated audit write failure"):
            await svc.admin_review_facility(
                fac_id,
                AdminVerificationReviewRequest(
                    verification_status=VerificationStatus.VERIFIED,
                    expected_updated_at=v1,
                    note="Should rollback cleanly",
                ),
                actor_user_id=admin_id,
            )
        await session.rollback()

    async with async_session_factory() as check_session:
        loc = (
            await check_session.execute(select(Location).where(Location.id == fac_id))
        ).scalar_one()
        audit_count = (
            await check_session.execute(
                select(func.count(DirectoryAuditLog.id)).where(
                    DirectoryAuditLog.entity_id == fac_id,
                    DirectoryAuditLog.action == "facility.reviewed",
                )
            )
        ).scalar_one()
        assert loc.verification_status == VerificationStatus.IN_REVIEW.value
        assert loc.updated_at == v1
        assert audit_count == 0


@pytest.mark.asyncio
async def test_g_independent_facilities_review_concurrently() -> None:
    admin_1, fac_1, v1_1 = await _seed_admin_and_facility(name_suffix="indep-1")
    admin_2, fac_2, v1_2 = await _seed_admin_and_facility(name_suffix="indep-2")
    barrier = asyncio.Barrier(2)

    res_1, res_2 = await asyncio.wait_for(
        asyncio.gather(
            _run_review_in_independent_session(
                fac_1, admin_1, VerificationStatus.VERIFIED, v1_1, "Facility 1", barrier
            ),
            _run_review_in_independent_session(
                fac_2, admin_2, VerificationStatus.NEEDS_REVERIFICATION, v1_2, "Facility 2", barrier
            ),
        ),
        timeout=15.0,
    )
    assert res_1[0] == "ok" and res_2[0] == "ok"


@pytest.mark.asyncio
async def test_i_eligibility_change_revalidated_before_commit() -> None:
    admin_id, fac_id, v1 = await _seed_admin_and_facility(name_suffix="eligibility")

    # Simulate another transaction reclassifying the record to SIMULATED
    async with async_session_factory() as session:
        loc = (await session.execute(select(Location).where(Location.id == fac_id))).scalar_one()
        loc.data_provenance = DataProvenance.SIMULATED.value
        loc.updated_at = v1 + timedelta(microseconds=5)
        await session.commit()
        v2 = loc.updated_at

    async with async_session_factory() as session:
        svc = DirectoryService(session)
        with pytest.raises(DomainError, match="Simulated facilities cannot be marked"):
            await svc.admin_review_facility(
                fac_id,
                AdminVerificationReviewRequest(
                    verification_status=VerificationStatus.VERIFIED,
                    expected_updated_at=v2,
                    note="Attempt to verify simulated facility",
                ),
                actor_user_id=admin_id,
            )


@pytest.mark.asyncio
async def test_j_version_precision_utc_equivalence_and_rapid_advancement() -> None:
    admin_id, fac_id, v1 = await _seed_admin_and_facility(name_suffix="precision")

    # 1us mismatch must fail with ConflictError
    mismatch_outcome, _ = await _run_review_in_independent_session(
        fac_id,
        admin_id,
        VerificationStatus.VERIFIED,
        v1 - timedelta(microseconds=1),
        "1us mismatch",
    )
    assert mismatch_outcome == "conflict"

    # Equivalent IST offset for exact UTC instant must succeed
    ist_v1 = v1.astimezone(timezone(timedelta(hours=5, minutes=30)))
    ok_outcome, v2 = await _run_review_in_independent_session(
        fac_id, admin_id, VerificationStatus.VERIFIED, ist_v1, "IST equivalent"
    )
    assert ok_outcome == "ok" and v2 is not None and v2 > v1

    # Consecutive rapid review must advance strictly past V2
    ok_outcome_2, v3 = await _run_review_in_independent_session(
        fac_id, admin_id, VerificationStatus.NEEDS_REVERIFICATION, v2, "Rapid follow-up"
    )
    assert ok_outcome_2 == "ok" and v3 is not None and v3 > v2
