"""Comprehensive security, concurrency, eligibility, and rate-limit tests for Phase 2F.4."""

import asyncio
import hashlib
import os
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.rate_limit import (
    RateLimitBackendUnavailableError,
    ValkeyRateLimitStore,
    set_rate_limit_store,
)
from app.db.session import async_session_factory
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    FacilityOwnership,
    FacilityRole,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    UserRole,
)
from app.domain.models import (
    Counter,
    DirectoryAuditLog,
    FacilityDisplayToken,
    FacilityMembership,
    Location,
    QueueSession,
    Service,
)
from app.services.display_service import (
    DISPLAY_TOKEN_PATTERN,
    MAX_ACTIVE_DISPLAY_TOKENS,
    hash_display_token,
)

FORBIDDEN_PII_KEYS = {
    "id",
    "session_id",
    "queue_session_id",
    "location_id",
    "facility_id",
    "service_id",
    "counter_id",
    "user_id",
    "user_uuid",
    "full_name",
    "citizen_name",
    "email",
    "phone",
    "contact_phone",
    "contact_email",
    "actor_user_id",
    "staff_name",
    "note",
    "notes",
    "walk_in",
    "walk_in_label",
    "estimated_wait_minutes",
    "position",
    "queue_position",
    "token_hash",
}


async def _seed_display_fixtures(
    *,
    make_user,
    live_city: str = "Jaipur",
    live_city_code: str = "jaipur",
) -> dict:
    async with async_session_factory() as session:
        now = datetime.now(UTC)
        # Live eligible facility A
        fac_live = Location(
            id=uuid.uuid4(),
            slug=f"live-fac-{uuid.uuid4().hex[:6]}",
            name="Fictional Live Clinic",
            category=LocationCategory.HOSPITAL,
            address="1 Demo Marg",
            city=live_city,
            city_code=live_city_code,
            state="Rajasthan",
            state_code="rajasthan",
            timezone="Asia/Kolkata",
            status=LocationStatus.ACTIVE,
            ownership_type=FacilityOwnership.GOVERNMENT,
            partnership_status=PartnershipStatus.ACTIVE_PARTNER,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.MANUALLY_MAINTAINED,
            is_archived=False,
        )
        # Secondary facility B for cross-facility isolation
        fac_other = Location(
            id=uuid.uuid4(),
            slug=f"other-fac-{uuid.uuid4().hex[:6]}",
            name="Fictional Other Centre",
            category=LocationCategory.PUBLIC_SERVICE_CENTRE,
            address="2 Other Marg",
            city="Indore",
            city_code="indore",
            state="Madhya Pradesh",
            state_code="madhya-pradesh",
            timezone="Asia/Kolkata",
            status=LocationStatus.ACTIVE,
            ownership_type=FacilityOwnership.PRIVATE,
            partnership_status=PartnershipStatus.ACTIVE_PARTNER,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.MANUALLY_MAINTAINED,
            is_archived=False,
        )
        # Simulated fixture facility (preview-only in dev/test)
        fac_sim = Location(
            id=uuid.uuid4(),
            slug=f"sim-fac-{uuid.uuid4().hex[:6]}",
            name="Fictional Simulated Sandbox",
            category=LocationCategory.PUBLIC_SERVICE_CENTRE,
            address="3 Sandbox Lane",
            city="TestCity",
            city_code="testcity",
            state="DemoState",
            state_code="demostate",
            timezone="Asia/Kolkata",
            status=LocationStatus.ACTIVE,
            ownership_type=FacilityOwnership.PRIVATE,
            partnership_status=PartnershipStatus.UNPARTNERED,
            publication_status=PublicationStatus.DRAFT,
            data_provenance=DataProvenance.SIMULATED,
            is_archived=False,
        )
        session.add_all([fac_live, fac_other, fac_sim])
        await session.flush()

        svc_a1 = Service(
            id=uuid.uuid4(),
            location_id=fac_live.id,
            name="OPD General",
            status=ServiceStatus.ACTIVE,
            availability_status=ServiceAvailabilityStatus.AVAILABLE,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.MANUALLY_MAINTAINED,
            is_archived=False,
        )
        svc_a2 = Service(
            id=uuid.uuid4(),
            location_id=fac_live.id,
            name="Diagnostics",
            status=ServiceStatus.ACTIVE,
            availability_status=ServiceAvailabilityStatus.AVAILABLE,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.MANUALLY_MAINTAINED,
            is_archived=False,
        )
        svc_b1 = Service(
            id=uuid.uuid4(),
            location_id=fac_other.id,
            name="Other Service",
            status=ServiceStatus.ACTIVE,
            availability_status=ServiceAvailabilityStatus.AVAILABLE,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.MANUALLY_MAINTAINED,
            is_archived=False,
        )
        svc_sim = Service(
            id=uuid.uuid4(),
            location_id=fac_sim.id,
            name="Sim Desk",
            status=ServiceStatus.ACTIVE,
            availability_status=ServiceAvailabilityStatus.AVAILABLE,
            publication_status=PublicationStatus.DRAFT,
            data_provenance=DataProvenance.SIMULATED,
            is_archived=False,
        )
        session.add_all([svc_a1, svc_a2, svc_b1, svc_sim])
        await session.flush()

        ctr_a1 = Counter(
            id=uuid.uuid4(), service_id=svc_a1.id, name="Counter 1", status=CounterStatus.ACTIVE
        )
        ctr_a2 = Counter(
            id=uuid.uuid4(), service_id=svc_a1.id, name="Counter 2", status=CounterStatus.ACTIVE
        )
        ctr_sim = Counter(
            id=uuid.uuid4(), service_id=svc_sim.id, name="Sim Window A", status=CounterStatus.ACTIVE
        )
        session.add_all([ctr_a1, ctr_a2, ctr_sim])
        await session.flush()

        # Queue sessions across CALLED, IN_SERVICE, WAITING with sensitive citizen/user_id strings
        q_called = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_a1.id,
            user_id="Sensitive Citizen Name",
            token_code="OPD-001",
            active_counter_id=ctr_a1.id,
            status=QueueSessionStatus.CALLED,
            checked_in_at=now - timedelta(minutes=20),
            called_at=now - timedelta(minutes=1),
        )
        q_in_svc = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_a1.id,
            user_id="Private Walk-in Note 9876543210",
            token_code="OPD-002",
            active_counter_id=ctr_a2.id,
            status=QueueSessionStatus.IN_SERVICE,
            checked_in_at=now - timedelta(minutes=25),
            called_at=now - timedelta(minutes=5),
            service_started_at=now - timedelta(minutes=3),
        )
        q_wait_1 = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_a1.id,
            user_id="rahul@example.org",
            token_code="OPD-003",
            status=QueueSessionStatus.WAITING,
            checked_in_at=now - timedelta(minutes=10),
        )
        q_wait_2 = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_a1.id,
            token_code="OPD-004",
            status=QueueSessionStatus.WAITING,
            checked_in_at=now - timedelta(minutes=5),
        )
        # Session in svc_a2 (must NOT leak when allowlist is [svc_a1])
        q_other_svc = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_a2.id,
            token_code="DIA-999",
            status=QueueSessionStatus.WAITING,
            checked_in_at=now - timedelta(minutes=2),
        )
        # Session in fac_other (must NEVER leak to fac_live)
        q_other_fac = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_b1.id,
            token_code="OTH-777",
            status=QueueSessionStatus.WAITING,
            checked_in_at=now - timedelta(minutes=2),
        )
        # Simulated session in fac_sim
        q_sim_called = QueueSession(
            id=uuid.uuid4(),
            service_id=svc_sim.id,
            token_code="SIM-010",
            active_counter_id=ctr_sim.id,
            status=QueueSessionStatus.CALLED,
            checked_in_at=now - timedelta(minutes=8),
            called_at=now - timedelta(seconds=30),
        )
        session.add_all(
            [q_called, q_in_svc, q_wait_1, q_wait_2, q_other_svc, q_other_fac, q_sim_called]
        )
        await session.commit()

    mgr_user, _, mgr_headers = await make_user(
        f"mgr-{uuid.uuid4().hex[:6]}@example.org",
        role=UserRole.OPERATOR,
        full_name="Display Manager",
    )
    op_user, _, op_headers = await make_user(
        f"op-{uuid.uuid4().hex[:6]}@example.org",
        role=UserRole.OPERATOR,
        full_name="Desk Operator",
    )
    rev_user, _, rev_headers = await make_user(
        f"rev-{uuid.uuid4().hex[:6]}@example.org",
        role=UserRole.OPERATOR,
        full_name="Revoked Manager",
    )
    cit_user, _, cit_headers = await make_user(
        f"cit-{uuid.uuid4().hex[:6]}@example.org",
        role=UserRole.CITIZEN,
        full_name="Regular Citizen",
    )

    async with async_session_factory() as session:
        session.add_all(
            [
                FacilityMembership(
                    location_id=fac_live.id,
                    user_id=mgr_user.id,
                    facility_role=FacilityRole.FACILITY_MANAGER,
                    is_active=True,
                ),
                FacilityMembership(
                    location_id=fac_sim.id,
                    user_id=mgr_user.id,
                    facility_role=FacilityRole.FACILITY_MANAGER,
                    is_active=True,
                ),
                FacilityMembership(
                    location_id=fac_live.id,
                    user_id=op_user.id,
                    facility_role=FacilityRole.OPERATOR,
                    assigned_service_id=svc_a1.id,
                    is_active=True,
                ),
                FacilityMembership(
                    location_id=fac_live.id,
                    user_id=rev_user.id,
                    facility_role=FacilityRole.FACILITY_MANAGER,
                    is_active=False,
                    revoked_at=datetime.now(UTC),
                ),
            ]
        )
        await session.commit()

    return {
        "fac_live": fac_live,
        "fac_other": fac_other,
        "fac_sim": fac_sim,
        "svc_a1": svc_a1,
        "svc_a2": svc_a2,
        "svc_b1": svc_b1,
        "svc_sim": svc_sim,
        "mgr_headers": mgr_headers,
        "op_headers": op_headers,
        "rev_headers": rev_headers,
        "cit_headers": cit_headers,
    }


def _collect_keys(obj, acc: set[str]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            acc.add(k)
            _collect_keys(v, acc)
    elif isinstance(obj, list):
        for item in obj:
            _collect_keys(item, acc)


async def test_display_credential_lifecycle_hashing_audit_and_pii_free_board(
    unauth_client: httpx.AsyncClient,
    make_user,
) -> None:
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_id = fx["fac_live"].id
    svc_a1_id = fx["svc_a1"].id

    # 1. Create scoped credential for OPD General only
    create_resp = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens",
        headers=fx["mgr_headers"],
        json={
            "label": "Main Lobby TV",
            "mode": "live",
            "allowed_service_ids": [str(svc_a1_id)],
            "expires_in_days": 7,
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    assert "no-store" in create_resp.headers.get("cache-control", "")
    created = create_resp.json()
    raw_token = created["token"]
    tok_id = uuid.UUID(created["credential"]["id"])
    assert DISPLAY_TOKEN_PATTERN.match(raw_token)
    assert raw_token.startswith("qbd_")
    assert len(raw_token) == 47  # qbd_ + 43 chars (256 bits)

    # 2. Verify DB stores ONLY SHA-256 hash — never plaintext
    expected_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    async with async_session_factory() as session:
        row = (
            await session.execute(
                select(FacilityDisplayToken).where(FacilityDisplayToken.id == tok_id)
            )
        ).scalar_one()
        assert row.token_hash == expected_hash
        assert raw_token not in repr(row.__dict__)

        # Audit log contains NO plaintext secret and NO hash
        audits = list(
            (
                await session.execute(
                    select(DirectoryAuditLog).where(
                        DirectoryAuditLog.entity_type == "display_token"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(audits) == 1
        assert audits[0].action == "display_token.created"
        audit_blob = str(audits[0].changes) + str(audits[0].note or "")
        assert raw_token not in audit_blob
        assert expected_hash not in audit_blob

    # 3. Listing endpoint never exposes plaintext token or hash
    list_resp = await unauth_client.get(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens",
        headers=fx["mgr_headers"],
    )
    assert list_resp.status_code == 200
    assert raw_token not in list_resp.text
    assert expected_hash not in list_resp.text
    assert list_resp.json()["active_count"] == 1

    # 4. Query-string credentials are strictly rejected (400)
    qs_resp = await unauth_client.get(f"/api/v1/display/board?token={raw_token}")
    assert qs_resp.status_code == 400
    assert "no-store" in qs_resp.headers.get("cache-control", "")

    # 5. Valid X-Display-Token returns PII-free, allowlisted, service-scoped board (no JWT!)
    board_resp = await unauth_client.get(
        "/api/v1/display/board",
        headers={"X-Display-Token": raw_token},
    )
    assert board_resp.status_code == 200, board_resp.text
    assert "no-store" in board_resp.headers.get("cache-control", "")
    board = board_resp.json()

    # Check NO PII keys or sensitive values anywhere in response
    all_keys: set[str] = set()
    _collect_keys(board, all_keys)
    assert all_keys.isdisjoint(FORBIDDEN_PII_KEYS), (
        f"Forbidden keys leaked: {all_keys & FORBIDDEN_PII_KEYS}"
    )
    blob = board_resp.text
    for leaked in (
        "Sensitive Citizen Name",
        "Private Walk-in Note",
        "9876543210",
        "rahul@example.org",
        "DIA-999",  # unauthorized sibling service
        "OTH-777",  # other facility
        "SIM-010",  # simulated facility
        raw_token,
        expected_hash,
    ):
        assert leaked not in blob

    # Ordering: CALLED, IN_SERVICE, WAITING (FIFO)
    assert [x["token_code"] for x in board["now_calling"]] == ["OPD-001"]
    assert board["now_calling"][0]["counter_label"] == "Counter 1"
    assert [x["token_code"] for x in board["in_service"]] == ["OPD-002"]
    assert [x["token_code"] for x in board["next_waiting"]] == ["OPD-003", "OPD-004"]

    # last_seen_at updated on first poll
    async with async_session_factory() as session:
        refreshed = (
            await session.execute(
                select(FacilityDisplayToken).where(FacilityDisplayToken.id == tok_id)
            )
        ).scalar_one()
        assert refreshed.last_seen_at is not None

    # 6. Atomic rotation invalidates old credential immediately & issues new one ONCE
    rot_resp = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens/{tok_id}/rotate",
        headers=fx["mgr_headers"],
        json={"expires_in_days": 14},
    )
    assert rot_resp.status_code == 200
    assert "no-store" in rot_resp.headers.get("cache-control", "")
    new_token = rot_resp.json()["token"]
    new_id = uuid.UUID(rot_resp.json()["credential"]["id"])
    assert new_token != raw_token
    assert DISPLAY_TOKEN_PATTERN.match(new_token)

    old_use = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": raw_token}
    )
    assert old_use.status_code == 401
    new_use = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": new_token}
    )
    assert new_use.status_code == 200

    # 7. Revocation disables new credential immediately
    rev_resp = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens/{new_id}/revoke",
        headers=fx["mgr_headers"],
        json={"reason": "Lobby TV decommissioned"},
    )
    assert rev_resp.status_code == 200
    rev_use = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": new_token}
    )
    assert rev_use.status_code == 401

    # Audit logs for created, rotated, revoked contain ZERO secrets or hashes
    async with async_session_factory() as session:
        all_audits = list(
            (
                await session.execute(
                    select(DirectoryAuditLog).where(
                        DirectoryAuditLog.entity_type == "display_token"
                    )
                )
            )
            .scalars()
            .all()
        )
        assert {a.action for a in all_audits} == {
            "display_token.created",
            "display_token.rotated",
            "display_token.revoked",
        }
        new_hash = hash_display_token(new_token)
        for a in all_audits:
            text_blob = str(a.changes) + str(a.note or "")
            assert raw_token not in text_blob
            assert new_token not in text_blob
            assert expected_hash not in text_blob
            assert new_hash not in text_blob


async def test_display_rbac_cross_facility_and_cross_service_isolation(
    unauth_client: httpx.AsyncClient,
    make_user,
) -> None:
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_live = fx["fac_live"]
    fac_other = fx["fac_other"]
    svc_b1 = fx["svc_b1"]

    # Operator, citizen, and revoked manager are all denied (403)
    for headers in (fx["op_headers"], fx["cit_headers"], fx["rev_headers"]):
        r_get = await unauth_client.get(
            f"/api/v1/operations/facilities/{fac_live.id}/display-tokens", headers=headers
        )
        assert r_get.status_code == 403
        r_post = await unauth_client.post(
            f"/api/v1/operations/facilities/{fac_live.id}/display-tokens",
            headers=headers,
            json={"label": "Unauthorized", "mode": "live"},
        )
        assert r_post.status_code == 403

    # Manager of facility A cannot manage facility B
    cross_fac = await unauth_client.get(
        f"/api/v1/operations/facilities/{fac_other.id}/display-tokens",
        headers=fx["mgr_headers"],
    )
    assert cross_fac.status_code == 403

    # Manager of facility A cannot allowlist a service belonging to facility B
    cross_svc = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_live.id}/display-tokens",
        headers=fx["mgr_headers"],
        json={
            "label": "Cross Service Attempt",
            "mode": "live",
            "allowed_service_ids": [str(svc_b1.id)],
        },
    )
    assert cross_svc.status_code == 403

    # Unauthenticated caller rejected 401
    unauth_mgmt = await unauth_client.get(
        f"/api/v1/operations/facilities/{fac_live.id}/display-tokens"
    )
    assert unauth_mgmt.status_code == 401


async def test_display_max_active_limit_under_concurrency_and_expiry(
    unauth_client: httpx.AsyncClient,
    make_user,
) -> None:
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_id = fx["fac_live"].id

    # Concurrently fire 15 creation requests — strictly at most 10 may succeed!
    async def _create(i: int) -> httpx.Response:
        return await unauth_client.post(
            f"/api/v1/operations/facilities/{fac_id}/display-tokens",
            headers=fx["mgr_headers"],
            json={"label": f"Screen {i}", "mode": "live", "expires_in_days": 7},
        )

    results = await asyncio.gather(*[_create(i) for i in range(15)])
    created_statuses = [r.status_code for r in results]
    assert created_statuses.count(201) == MAX_ACTIVE_DISPLAY_TOKENS
    assert created_statuses.count(409) == 5

    # Validity > 30 days rejected by validation (422)
    too_long = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "Invalid Expiry", "mode": "live", "expires_in_days": 31},
    )
    assert too_long.status_code == 422

    # Expired credential immediately rejected on board read (401)
    sample_tok = next(r.json()["token"] for r in results if r.status_code == 201)
    sample_id = uuid.UUID(
        next(r.json()["credential"]["id"] for r in results if r.status_code == 201)
    )
    async with async_session_factory() as session:
        await session.execute(
            update(FacilityDisplayToken)
            .where(FacilityDisplayToken.id == sample_id)
            .values(
                created_at=datetime.now(UTC) - timedelta(days=10),
                expires_at=datetime.now(UTC) - timedelta(minutes=1),
            )
        )
        await session.commit()

    exp_resp = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": sample_tok}
    )
    assert exp_resp.status_code == 401

    # Malformed token rejected safely (401)
    malformed = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": "qbd_notvalid"}
    )
    assert malformed.status_code == 401


async def test_display_live_eligibility_revocation_and_preview_isolation(
    unauth_client: httpx.AsyncClient,
    make_user,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_live = fx["fac_live"]
    svc_a1 = fx["svc_a1"]
    fac_sim = fx["fac_sim"]

    # 1. Live mode denied on simulated fixture facility
    sim_live = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_sim.id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "Sim Live Attempt", "mode": "live"},
    )
    assert sim_live.status_code == 400

    # 2. Preview mode denied on non-simulated facility
    real_preview = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_live.id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "Real Preview Attempt", "mode": "preview"},
    )
    assert real_preview.status_code == 400

    # 3. Preview mode works in development/test on simulated fixture with warning flag
    settings = get_settings()
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    prev_resp = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_sim.id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "Preview TV", "mode": "preview"},
    )
    assert prev_resp.status_code == 201
    prev_token = prev_resp.json()["token"]
    prev_board = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": prev_token}
    )
    assert prev_board.status_code == 200
    assert prev_board.json()["is_simulated_preview"] is True
    assert prev_board.json()["now_calling"][0]["token_code"] == "SIM-010"

    # 4. Preview mode ALWAYS disabled in production (fail closed 403)
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    prod_prev_read = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": prev_token}
    )
    assert prod_prev_read.status_code == 403
    prod_prev_create = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_sim.id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "Prod Preview Blocked", "mode": "preview"},
    )
    assert prod_prev_create.status_code == 403
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")

    # 5. Live eligibility lost mid-flight: service unpublished & facility suspended
    live_resp = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_live.id}/display-tokens",
        headers=fx["mgr_headers"],
        json={
            "label": "OPD Screen",
            "mode": "live",
            "allowed_service_ids": [str(svc_a1.id)],
        },
    )
    assert live_resp.status_code == 201
    live_token = live_resp.json()["token"]
    assert (
        await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": live_token})
    ).status_code == 200

    # Unpublish the allowlisted service -> immediate 403
    async with async_session_factory() as session:
        await session.execute(
            update(Service)
            .where(Service.id == svc_a1.id)
            .values(publication_status=PublicationStatus.DRAFT)
        )
        await session.commit()
    assert (
        await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": live_token})
    ).status_code == 403

    # Restore service, suspend facility partnership -> immediate 403
    async with async_session_factory() as session:
        await session.execute(
            update(Service)
            .where(Service.id == svc_a1.id)
            .values(publication_status=PublicationStatus.PUBLISHED)
        )
        await session.execute(
            update(Location)
            .where(Location.id == fac_live.id)
            .values(partnership_status=PartnershipStatus.SUSPENDED)
        )
        await session.commit()
    assert (
        await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": live_token})
    ).status_code == 403


async def test_display_valkey_rate_limit_retry_after_and_fail_closed(
    unauth_client: httpx.AsyncClient,
    make_user,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_id = fx["fac_live"].id

    create_resp = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "RL Screen", "mode": "live"},
    )
    assert create_resp.status_code == 201
    token = create_resp.json()["token"]

    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_IP_MAX", 10)
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_IP_WINDOW", 60)
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_TOKEN_MAX", 2)
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_TOKEN_WINDOW", 60)

    # Real Valkey test when VALKEY_TEST_URL / VALKEY_URL is provided
    valkey_url = (
        os.environ.get("VALKEY_TEST_URL")
        or os.environ.get("TEST_VALKEY_URL")
        or os.environ.get("VALKEY_URL")
    )
    if valkey_url:
        norm = valkey_url.replace("valkey://", "redis://").replace("valkeys://", "rediss://")
        prefix = f"qb:rl:2f4:{uuid.uuid4().hex[:6]}:"
        vk_store = ValkeyRateLimitStore(norm, key_prefix=prefix)
        set_rate_limit_store(vk_store)
        try:
            r1 = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": token}
            )
            r2 = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": token}
            )
            r3 = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": token}
            )
            assert r1.status_code == 200
            assert r2.status_code == 200
            assert r3.status_code == 429
            assert int(r3.headers["retry-after"]) >= 1
            # Plaintext token must NEVER be stored in Valkey keys
            keys = [k async for k in vk_store._client.scan_iter(match=f"{prefix}*")]
            assert keys, "Expected Valkey display rate-limit keys"
            assert all(token not in k for k in keys)
        finally:
            await vk_store.close()
    else:
        r1 = await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": token})
        r2 = await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": token})
        r3 = await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": token})
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
        assert int(r3.headers["retry-after"]) >= 1

    # Fail closed (503 + Retry-After) when rate-limit backend is unavailable
    class _BrokenStore:
        async def consume(self, *args, **kwargs):
            raise RateLimitBackendUnavailableError("Simulated Valkey outage")

        async def check(self, *args, **kwargs):
            raise RateLimitBackendUnavailableError("Simulated Valkey outage")

        async def record_hit(self, *args, **kwargs):
            raise RateLimitBackendUnavailableError("Simulated Valkey outage")

        async def reset(self, *args, **kwargs):
            raise RateLimitBackendUnavailableError("Simulated Valkey outage")

        async def ping(self) -> bool:
            return False

        async def close(self) -> None:
            return None

    set_rate_limit_store(_BrokenStore())
    down_resp = await unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": token})
    assert down_resp.status_code == 503
    assert int(down_resp.headers["retry-after"]) >= 1


async def test_display_10_screens_shared_ip_and_invalid_token_throttling_real_valkey(
    unauth_client: httpx.AsyncClient,
    make_user,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_id = fx["fac_live"].id

    # Create 10 active screens on the same facility
    tokens: list[str] = []
    for i in range(10):
        resp = await unauth_client.post(
            f"/api/v1/operations/facilities/{fac_id}/display-tokens",
            headers=fx["mgr_headers"],
            json={"label": f"Lobby Screen {i + 1}", "mode": "live"},
        )
        assert resp.status_code == 201
        tokens.append(resp.json()["token"])

    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    # Production defaults: 240/60s per IP, 30/60s per token, 30/60s invalid-token IP
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_IP_MAX", 240)
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_TOKEN_MAX", 30)
    monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_INVALID_IP_MAX", 30)

    valkey_url = (
        os.environ.get("VALKEY_TEST_URL")
        or os.environ.get("TEST_VALKEY_URL")
        or os.environ.get("VALKEY_URL")
    )
    assert valkey_url, "VALKEY_TEST_URL must be configured for 10-screen Valkey test"
    norm = valkey_url.replace("valkey://", "redis://").replace("valkeys://", "rediss://")
    prefix = f"qb:rl:10scr:{uuid.uuid4().hex[:6]}:"
    vk_store = ValkeyRateLimitStore(norm, key_prefix=prefix)
    set_rate_limit_store(vk_store)
    try:
        # 10 screens x 12 polls/min (every 5s) = 120 req/min from one shared IP -> ALL 200!
        for _cycle in range(12):
            responses = await asyncio.gather(
                *[
                    unauth_client.get("/api/v1/display/board", headers={"X-Display-Token": t})
                    for t in tokens
                ]
            )
            assert all(r.status_code == 200 for r in responses)

        # Malformed token brute-force from same IP choked at 30/60s (even with valid IP headroom)
        bad_statuses = []
        for _ in range(31):
            bad = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": "qbd_bad"}
            )
            bad_statuses.append(bad.status_code)
            if bad.status_code == 429:
                assert int(bad.headers["retry-after"]) >= 1
        assert bad_statuses.count(401) == 30
        assert bad_statuses.count(429) == 1
    finally:
        await vk_store.close()


async def test_display_origin_validation_secret_redaction_and_overflow_counts(
    unauth_client: httpx.AsyncClient,
    make_user,
) -> None:
    from app.core.config import Settings
    from app.core.logging import sanitize_sensitive_text

    # 1. Production DISPLAY_BASE_URL strictly requires clean HTTPS non-localhost origin
    base_prod_kwargs = dict(
        ENVIRONMENT="production",
        DEBUG=False,
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_BACKEND="valkey",
        VALKEY_URL="valkey://valkey.internal:6379/0",
        AUTH_SECRET_KEY="A9!xK2#mP7@qR4$vT8&wY1*zB5^cN0(d",
        ALLOWED_ORIGINS=["https://app.example.org"],
    )
    for bad_origin in (
        "http://display.example.org",
        "https://localhost:5173",
        "https://127.0.0.1:5173",
        "https://*.example.org",
        "https://display.example.org/display",
    ):
        with pytest.raises(ValueError):
            Settings(**base_prod_kwargs, DISPLAY_BASE_URL=bad_origin)

    ok_prod = Settings(**base_prod_kwargs, DISPLAY_BASE_URL="https://display.example.org/")
    assert ok_prod.DISPLAY_BASE_URL == "https://display.example.org"

    # 2. Freeform log sanitization redacts qbd_ credentials
    fake_secret = "qbd_" + "A" * 43
    assert fake_secret not in sanitize_sensitive_text(f"Header X-Display-Token={fake_secret}")
    assert "[REDACTED_DISPLAY_TOKEN]" in sanitize_sensitive_text(f"err: {fake_secret}")

    # 3. Overflow counts report true DB totals while arrays stay strictly bounded (12/12/20)
    fx = await _seed_display_fixtures(make_user=make_user)
    fac_id = fx["fac_live"].id
    svc_id = fx["svc_a1"].id
    now = datetime.now(UTC)

    async with async_session_factory() as session:
        # Already has 1 CALLED, 1 IN_SERVICE, 2 WAITING on svc_a1. Add more to exceed 12/12/20.
        extra_sessions = []
        extra_counters = []
        for i in range(13):
            c = Counter(
                id=uuid.uuid4(),
                service_id=svc_id,
                name=f"Call Desk {i + 10}",
                status=CounterStatus.ACTIVE,
            )
            extra_counters.append(c)
            extra_sessions.append(
                QueueSession(
                    id=uuid.uuid4(),
                    service_id=svc_id,
                    token_code=f"CL-{i + 10:03d}",
                    active_counter_id=c.id,
                    status=QueueSessionStatus.CALLED,
                    checked_in_at=now - timedelta(minutes=30 + i),
                    called_at=now - timedelta(seconds=10 + i),
                )
            )
        for i in range(12):
            c = Counter(
                id=uuid.uuid4(),
                service_id=svc_id,
                name=f"Srv Desk {i + 10}",
                status=CounterStatus.ACTIVE,
            )
            extra_counters.append(c)
            extra_sessions.append(
                QueueSession(
                    id=uuid.uuid4(),
                    service_id=svc_id,
                    token_code=f"SV-{i + 10:03d}",
                    active_counter_id=c.id,
                    status=QueueSessionStatus.IN_SERVICE,
                    checked_in_at=now - timedelta(minutes=40 + i),
                    service_started_at=now - timedelta(seconds=20 + i),
                )
            )
        for i in range(21):
            extra_sessions.append(
                QueueSession(
                    id=uuid.uuid4(),
                    service_id=svc_id,
                    token_code=f"WT-{i + 10:03d}",
                    status=QueueSessionStatus.WAITING,
                    checked_in_at=now - timedelta(minutes=15 - (i * 0.2)),
                )
            )
        session.add_all(extra_counters)
        await session.flush()
        session.add_all(extra_sessions)
        await session.commit()

    cred = await unauth_client.post(
        f"/api/v1/operations/facilities/{fac_id}/display-tokens",
        headers=fx["mgr_headers"],
        json={"label": "Overflow Test TV", "mode": "live", "allowed_service_ids": [str(svc_id)]},
    )
    assert cred.status_code == 201
    board_resp = await unauth_client.get(
        "/api/v1/display/board", headers={"X-Display-Token": cred.json()["token"]}
    )
    assert board_resp.status_code == 200
    board = board_resp.json()
    assert len(board["now_calling"]) == 12
    assert len(board["in_service"]) == 12
    assert len(board["next_waiting"]) == 20
    assert board["counts"]["now_calling"] == 14
    assert board["counts"]["in_service"] == 13
    assert board["counts"]["waiting"] == 23
    assert board["limits"] == {"now_calling": 12, "in_service": 12, "waiting": 20}
    assert board["is_production"] is False
    assert board["environment"] == get_settings().ENVIRONMENT
