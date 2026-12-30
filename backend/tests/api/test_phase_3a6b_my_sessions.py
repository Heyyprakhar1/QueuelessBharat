"""Phase 3A.6B Batch 2: Server-backed GET /api/v1/queue/me/sessions tests."""

from datetime import UTC, datetime

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import InMemoryRateLimitStore, set_rate_limit_store
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    UserRole,
    VerificationStatus,
)
from app.domain.models import Counter, Location, Service


async def _seed_live_facility_with_two_services(
    db: AsyncSession,
) -> tuple[Location, Service, Service]:
    now = datetime.now(UTC)
    loc = Location(
        name="Apex Civic Desk",
        slug="apex-civic-desk",
        category=LocationCategory.COLLEGE,
        address="10 Main Road",
        city="Pune",
        city_code="PNQ",
        state="Maharashtra",
        state_code="MH",
        timezone="Asia/Kolkata",
        status=LocationStatus.ACTIVE,
        verification_status=VerificationStatus.VERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        partnership_status=PartnershipStatus.ACTIVE_PARTNER,
        data_provenance=DataProvenance.VERIFIED_SOURCE,
        source_title="Official test fixture",
        last_verified_at=now,
    )
    db.add(loc)
    await db.flush()

    svc_a = Service(
        location_id=loc.id,
        name="Bonafide Certificate",
        status=ServiceStatus.ACTIVE,
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        token_prefix="BN",
        verification_status=VerificationStatus.VERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=DataProvenance.VERIFIED_SOURCE,
        source_title="Official test fixture",
        last_verified_at=now,
    )
    svc_b = Service(
        location_id=loc.id,
        name="Fee Receipt Copy",
        status=ServiceStatus.ACTIVE,
        availability_status=ServiceAvailabilityStatus.AVAILABLE,
        token_prefix="FR",
        verification_status=VerificationStatus.VERIFIED,
        publication_status=PublicationStatus.PUBLISHED,
        data_provenance=DataProvenance.VERIFIED_SOURCE,
        source_title="Official test fixture",
        last_verified_at=now,
    )
    db.add_all([svc_a, svc_b])
    await db.flush()

    c1 = Counter(service_id=svc_a.id, name="Counter A1", status=CounterStatus.ACTIVE)
    c2 = Counter(service_id=svc_b.id, name="Counter B1", status=CounterStatus.ACTIVE)
    db.add_all([c1, c2])
    await db.commit()
    return loc, svc_a, svc_b


@pytest.mark.asyncio
async def test_my_sessions_ownership_isolation_multi_service_and_headers(
    unauth_client: httpx.AsyncClient,
    db_session: AsyncSession,
    make_user,
) -> None:
    loc, svc_a, svc_b = await _seed_live_facility_with_two_services(db_session)

    _, _, cit1_headers = await make_user("cit1@example.test", UserRole.CITIZEN, "Citizen One")
    _, _, cit2_headers = await make_user("cit2@example.test", UserRole.CITIZEN, "Citizen Two")
    _, _, admin_headers = await make_user("adm@example.test", UserRole.ADMIN, "Admin One")

    # Unauthenticated callers denied
    r_unauth = await unauth_client.get("/api/v1/queue/me/sessions")
    assert r_unauth.status_code == 401

    # Citizen 2 checks in FIRST on svc_a (so Citizen 1 is position 2, people_ahead 1)
    r_c2_a = await unauth_client.post(
        "/api/v1/queue/check-in",
        json={"service_id": str(svc_a.id)},
        headers=cit2_headers,
    )
    assert r_c2_a.status_code == 201
    c2_session_id = r_c2_a.json()["id"]

    # Admin creates a walk-in (user_uuid=None) — must never appear in citizen list
    r_walkin = await unauth_client.post(
        "/api/v1/queue/check-in",
        json={"service_id": str(svc_a.id), "user_id": "Walk-in Visitor"},
        headers=admin_headers,
    )
    assert r_walkin.status_code == 201

    # Citizen 1 checks into BOTH Service A and Service B (permitted across distinct services)
    r_c1_a = await unauth_client.post(
        "/api/v1/queue/check-in",
        json={"service_id": str(svc_a.id)},
        headers=cit1_headers,
    )
    assert r_c1_a.status_code == 201
    c1_a_id = r_c1_a.json()["id"]

    # Duplicate active check-in on SAME service rejected (M-01 preserved)
    r_dup = await unauth_client.post(
        "/api/v1/queue/check-in",
        json={"service_id": str(svc_a.id)},
        headers=cit1_headers,
    )
    assert r_dup.status_code == 409

    r_c1_b = await unauth_client.post(
        "/api/v1/queue/check-in",
        json={"service_id": str(svc_b.id)},
        headers=cit1_headers,
    )
    assert r_c1_b.status_code == 201
    c1_b_id = r_c1_b.json()["id"]

    # Citizen 1 lists own sessions — static route precedes /{session_id}
    r_list = await unauth_client.get("/api/v1/queue/me/sessions", headers=cit1_headers)
    assert r_list.status_code == 200
    assert "no-store" in r_list.headers.get("cache-control", "").lower()

    body = r_list.json()
    assert body["total"] == 2
    assert body["has_more"] is False
    assert body["limit"] == 20
    assert body["offset"] == 0
    ids = {item["session"]["id"] for item in body["items"]}
    assert ids == {c1_a_id, c1_b_id}
    assert c2_session_id not in ids

    by_id = {item["session"]["id"]: item for item in body["items"]}
    assert by_id[c1_a_id]["facility_name"] == loc.name
    assert by_id[c1_a_id]["facility_slug"] == loc.slug
    assert by_id[c1_a_id]["service_name"] == svc_a.name
    assert by_id[c1_a_id]["position"] == 3
    assert by_id[c1_a_id]["people_ahead"] == 2
    assert by_id[c1_a_id]["active_counters"] == 1
    assert by_id[c1_b_id]["position"] == 1
    assert by_id[c1_b_id]["people_ahead"] == 0

    # Cross-account access to Citizen 2's individual session still denied
    r_idor = await unauth_client.get(f"/api/v1/queue/{c2_session_id}/status", headers=cit1_headers)
    assert r_idor.status_code == 403

    # Pagination bound check (limit=1 -> has_more=True; limit=21 -> 422)
    r_p1 = await unauth_client.get(
        "/api/v1/queue/me/sessions?limit=1&offset=0", headers=cit1_headers
    )
    assert r_p1.status_code == 200
    assert r_p1.json()["total"] == 2
    assert r_p1.json()["has_more"] is True
    assert len(r_p1.json()["items"]) == 1

    r_too_big = await unauth_client.get("/api/v1/queue/me/sessions?limit=21", headers=cit1_headers)
    assert r_too_big.status_code == 422

    # Cancel Citizen 1's Service A session -> excluded by default, visible with recent flag
    r_cancel = await unauth_client.post(
        f"/api/v1/queue/{c1_a_id}/cancel",
        json={"reason": "Left early"},
        headers=cit1_headers,
    )
    assert r_cancel.status_code == 200

    r_active_only = await unauth_client.get("/api/v1/queue/me/sessions", headers=cit1_headers)
    assert r_active_only.status_code == 200
    assert r_active_only.json()["total"] == 1
    assert r_active_only.json()["items"][0]["session"]["id"] == c1_b_id

    r_with_term = await unauth_client.get(
        "/api/v1/queue/me/sessions?include_recent_terminal=true", headers=cit1_headers
    )
    assert r_with_term.status_code == 200
    assert r_with_term.json()["total"] == 2
    assert datetime.fromisoformat(r_with_term.json()["data_fetched_at"].replace("Z", "+00:00")) <= (
        datetime.now(UTC)
    )


@pytest.mark.asyncio
async def test_my_sessions_rate_limit_enforced(
    unauth_client: httpx.AsyncClient,
    make_user,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    set_rate_limit_store(InMemoryRateLimitStore(max_keys=100))

    _, _, cit_headers = await make_user("rl-cit@example.test", UserRole.CITIZEN, "Rate Citizen")

    # rate_limit_poll_session allows 60/60s per authenticated user
    got_429 = False
    for _ in range(65):
        resp = await unauth_client.get("/api/v1/queue/me/sessions", headers=cit_headers)
        if resp.status_code == 429:
            assert "retry-after" in {k.lower() for k in resp.headers.keys()}
            got_429 = True
            break
    assert got_429, "Expected HTTP 429 after exhausting /queue/me/sessions rate limit"
