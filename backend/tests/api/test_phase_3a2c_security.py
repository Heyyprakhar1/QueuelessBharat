"""Phase 3A.2C security regression tests: L-01..L-05, L-08, validation & cache safety."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import (
    InMemoryRateLimitStore,
    set_rate_limit_store,
)
from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
)
from app.domain.models import FacilityDisplayToken, Location, Service
from app.main import app
from app.services.display_service import (
    generate_display_token,
    hash_display_token,
)


@pytest.mark.asyncio
class TestL04CorsExplicitHeaders:
    async def test_preflight_allows_required_headers_and_rejects_arbitrary(self):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            ok = await client.options(
                "/api/v1/display/board",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": (
                        "Authorization, Content-Type, X-CSRF-Token, X-Display-Token, "
                        "Idempotency-Key, X-Request-ID"
                    ),
                },
            )
            assert ok.status_code == 200
            assert ok.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
            assert ok.headers.get("Access-Control-Allow-Credentials") == "true"

            bad = await client.options(
                "/api/v1/display/board",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": "X-Arbitrary-Evil-Header",
                },
            )
            assert bad.status_code == 400


@pytest.mark.asyncio
class TestL03ValidationAndSecretReflection:
    async def test_staff_password_policy_and_auth_field_bounds(self):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Weak staff password (<12 chars / missing complexity) -> 422
            weak = await client.post(
                "/api/v1/auth/staff-register",
                json={
                    "email": "weak.staff@example.org",
                    "password": "password123",
                    "full_name": "Weak Staff",
                },
            )
            assert weak.status_code == 422
            assert "password123" not in weak.text

            # Oversized login password (>128 chars) -> 422 without reflecting password
            long_pw = "A" * 130 + "1!"
            over = await client.post(
                "/api/v1/auth/login",
                json={"email": "user@example.org", "password": long_pw},
            )
            assert over.status_code == 422
            assert long_pw not in over.text

            # >72 UTF-8 byte multi-byte password rejected (no silent bcrypt truncation)
            mb_pw = "é" * 40  # 40 chars, 80 UTF-8 bytes
            mb = await client.post(
                "/api/v1/auth/register",
                json={"email": "mb@example.org", "password": mb_pw, "full_name": "MB User"},
            )
            assert mb.status_code == 422
            assert mb_pw not in mb.text

            # Oversized Google ID token (>8192 chars) -> 422
            big_tok = "x" * 9000
            g = await client.post("/api/v1/auth/google", json={"id_token": big_tok})
            assert g.status_code == 422
            assert "xxxx" not in g.text


@pytest.mark.database
class TestL01L02L05L08SecurityHardening:
    async def test_l01_generic_registration_conflicts_do_not_echo_email(
        self, unauth_client: httpx.AsyncClient
    ):
        email = f"enum-{uuid.uuid4().hex[:6]}@example.org"
        pw = "StrongPass!2026"
        assert (
            await unauth_client.post(
                "/api/v1/auth/register",
                json={"email": email, "password": pw, "full_name": "First"},
            )
        ).status_code == 201
        dup = await unauth_client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": pw, "full_name": "Second"},
        )
        assert dup.status_code == 409
        assert email not in dup.text
        assert "unable to complete registration" in dup.json()["detail"].lower()

        staff_dup = await unauth_client.post(
            "/api/v1/auth/staff-register",
            json={"email": email, "password": pw, "full_name": "Staff"},
        )
        assert staff_dup.status_code == 409
        assert email not in staff_dup.text

    async def test_l02_nonexistent_login_executes_bcrypt_dummy_verify(
        self, unauth_client: httpx.AsyncClient
    ):
        with patch("app.services.auth_service.verify_password", return_value=False) as mock_ver:
            resp = await unauth_client.post(
                "/api/v1/auth/login",
                json={
                    "email": f"missing-{uuid.uuid4().hex[:6]}@example.org",
                    "password": "AnyPassword123!",
                },
            )
        assert resp.status_code == 401
        assert mock_ver.call_count == 1

    async def test_l05_citizen_checkin_label_sanitized_and_server_derived(
        self, unauth_client: httpx.AsyncClient, admin_auth, citizen_auth
    ):
        _, _, adm_hdrs = admin_auth
        cit_user, _, cit_hdrs = citizen_auth
        loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Label Guard Facility",
                    "category": "hospital",
                    "address": "1 Rd",
                    "city": "Pune",
                    "state": "MH",
                    "data_provenance": "simulated",
                },
                headers=adm_hdrs,
            )
        ).json()
        svc = (
            await unauth_client.post(
                "/api/v1/services",
                json={"location_id": loc["id"], "name": "Desk"},
                headers=adm_hdrs,
            )
        ).json()

        r = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Impersonated VIP\x00\x07"},
            headers=cit_hdrs,
        )
        assert r.status_code == 201
        assert r.json()["user_id"] == cit_user.full_name
        assert r.json()["user_uuid"] == str(cit_user.id)

        # Operator/Admin walk-in strips control chars cleanly
        w = await unauth_client.post(
            "/api/v1/queue/check-in",
            json={"service_id": svc["id"], "user_id": "Walk-in\x00Guest\x1f"},
            headers=adm_hdrs,
        )
        assert w.status_code == 201
        assert w.json()["user_id"] == "Walk-inGuest"
        assert w.json()["user_uuid"] is None

    async def test_l08_malformed_display_tokens_do_not_exhaust_valid_nat_budget(
        self, unauth_client: httpx.AsyncClient, db_session: AsyncSession, monkeypatch
    ):
        settings = get_settings()
        loc = Location(
            slug=f"l08-{uuid.uuid4().hex[:8]}",
            name="L08 Live Facility",
            category=LocationCategory.HOSPITAL.value,
            address="1 Rd",
            city="Pune",
            city_code="pune",
            state="MH",
            state_code="mh",
            status=LocationStatus.ACTIVE.value,
            partnership_status=PartnershipStatus.ACTIVE_PARTNER.value,
            publication_status=PublicationStatus.PUBLISHED.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
        )
        db_session.add(loc)
        await db_session.flush()
        svc = Service(
            location_id=loc.id,
            name="OPD",
            status=ServiceStatus.ACTIVE.value,
            availability_status=ServiceAvailabilityStatus.AVAILABLE.value,
            publication_status=PublicationStatus.PUBLISHED.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
        )
        db_session.add(svc)
        await db_session.flush()
        raw_tok = generate_display_token()
        db_session.add(
            FacilityDisplayToken(
                location_id=loc.id,
                label="TV-1",
                token_hash=hash_display_token(raw_tok),
                mode="live",
                allowed_service_ids=[str(svc.id)],
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
        await db_session.commit()

        set_rate_limit_store(InMemoryRateLimitStore())
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_INVALID_IP_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_IP_MAX", 2)
        monkeypatch.setattr(settings, "RATE_LIMIT_DISPLAY_TOKEN_MAX", 5)

        try:
            # Exhaust invalid-IP bucket with malformed tokens
            for _ in range(2):
                r_bad = await unauth_client.get(
                    "/api/v1/display/board", headers={"X-Display-Token": "malformed"}
                )
                assert r_bad.status_code == 401
                assert "no-store" in r_bad.headers.get("Cache-Control", "")
            r_429 = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": "malformed"}
            )
            assert r_429.status_code == 429
            assert "no-store" in r_429.headers.get("Cache-Control", "")

            # Valid screen behind the SAME IP MUST STILL get full display_board_ip budget (2)!
            ok1 = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": raw_tok}
            )
            ok2 = await unauth_client.get(
                "/api/v1/display/board", headers={"X-Display-Token": raw_tok}
            )
            assert ok1.status_code == 200
            assert ok2.status_code == 200
        finally:
            set_rate_limit_store(None)
