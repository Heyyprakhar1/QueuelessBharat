"""QB-013-R2 regression tests for review optimistic concurrency and freshness constants."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.domain.enums import DataProvenance, VerificationStatus
from app.domain.exceptions import ConflictError
from app.domain.models import Location
from app.schemas.directory import AdminVerificationReviewRequest
from app.services.directory_service import DirectoryService
from app.services.estimation_service import ESTIMATE_FRESHNESS_MAX_SECONDS


def _make_location(
    updated_at: datetime, *, provenance: str = DataProvenance.VERIFIED_SOURCE.value
) -> Location:
    return Location(
        id=uuid.uuid4(),
        slug="test-r2-office",
        name="Test R2 Civic Office",
        category="government_office",
        address="1 Test Road",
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
        source_title="Official Notice",
        source_url="https://example.org/notice",
        is_archived=False,
        created_at=updated_at,
        updated_at=updated_at,
    )


def _mock_session_returning(loc: Location) -> AsyncMock:
    session = AsyncMock()
    exec_result = MagicMock()
    exec_result.scalar_one_or_none.return_value = loc
    counts_result = MagicMock()
    counts_result.all.return_value = [(loc.id, 1)]
    session.execute.side_effect = [exec_result, counts_result]
    session.add = MagicMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()
    return session


@pytest.mark.asyncio
async def test_review_rejects_stale_expected_updated_at_with_conflict() -> None:
    current_ts = datetime(2026, 10, 1, 10, 5, 0, tzinfo=UTC)
    stale_ts = current_ts - timedelta(minutes=5)
    loc = _make_location(current_ts)
    session = _mock_session_returning(loc)
    svc = DirectoryService(session)

    req = AdminVerificationReviewRequest(
        verification_status=VerificationStatus.VERIFIED,
        expected_updated_at=stale_ts,
        note="Stale concurrent attempt",
    )

    with pytest.raises(ConflictError):
        await svc.admin_review_facility(loc.id, req, actor_user_id=uuid.uuid4())

    assert loc.verification_status == VerificationStatus.IN_REVIEW.value
    session.commit.assert_not_awaited()
    session.add.assert_not_called()


@pytest.mark.asyncio
async def test_review_succeeds_with_matching_expected_updated_at_and_advances_timestamp() -> None:
    original_ts = datetime(2026, 10, 1, 10, 0, 0, tzinfo=UTC)
    loc = _make_location(original_ts)
    session = _mock_session_returning(loc)
    svc = DirectoryService(session)
    actor_id = uuid.uuid4()

    req = AdminVerificationReviewRequest(
        verification_status=VerificationStatus.VERIFIED,
        expected_updated_at=original_ts,
        note="Matched optimistic version",
    )

    resp = await svc.admin_review_facility(loc.id, req, actor_user_id=actor_id)

    assert resp.verification_status == VerificationStatus.VERIFIED.value
    assert loc.updated_at > original_ts
    session.commit.assert_awaited_once()
    session.add.assert_called_once()


def test_estimate_freshness_threshold_single_source() -> None:
    assert ESTIMATE_FRESHNESS_MAX_SECONDS == 1800
