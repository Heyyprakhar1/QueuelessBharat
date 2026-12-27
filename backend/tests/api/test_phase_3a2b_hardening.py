"""Phase 3A.2B hardening regression tests: non-finite JSON, CSP, DB timeouts, obs, logout."""

import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as SATimeoutError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import (
    RateLimitBackendUnavailableError,
    reset_fallback_rate_limit_store,
    set_rate_limit_store,
)
from app.domain.enums import (
    DataProvenance,
    LocationCategory,
    LocationStatus,
    ObservationSource,
    PartnershipStatus,
    PublicationStatus,
    ServiceStatus,
)
from app.domain.models import AuthRefreshToken, AuthSession, Location, Service, WaitObservation
from app.main import app


class _OutageStore:
    async def consume(self, key: str, max_requests: int, window_seconds: int):
        raise RateLimitBackendUnavailableError("valkey down")

    async def check(self, key: str, max_requests: int, window_seconds: int):
        raise RateLimitBackendUnavailableError("valkey down")

    async def record_hit(self, key: str, window_seconds: int, *, max_entries: int = 50):
        raise RateLimitBackendUnavailableError("valkey down")

    async def reset(self, key: str):
        raise RateLimitBackendUnavailableError("valkey down")

    async def ping(self) -> bool:
        return False

    async def close(self) -> None:
        return None


@pytest.mark.asyncio
class TestBackendSecurityHeadersAndErrors:
    async def test_api_csp_strict_and_docs_csp_only_non_prod(self, monkeypatch):
        settings = get_settings()
        monkeypatch.setattr(settings, "ENVIRONMENT", "development")

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            api_resp = await client.get("/api/v1/health")
            assert api_resp.status_code == 200
            assert api_resp.headers["Content-Security-Policy"] == (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none';"
            )

            docs_resp = await client.get("/api/v1/docs")
            assert docs_resp.status_code == 200
            assert "cdn.jsdelivr.net" in docs_resp.headers["Content-Security-Policy"]

            # /api/v1/display/* must carry no-store even on 401 error
            disp_401 = await client.get("/api/v1/display/board")
            assert disp_401.status_code == 401
            assert "no-store" in disp_401.headers.get("Cache-Control", "")

            # Production disables /docs and keeps strict JSON API CSP
            monkeypatch.setattr(settings, "ENVIRONMENT", "production")
            prod_docs = await client.get("/docs")
            assert prod_docs.status_code == 404
            assert prod_docs.headers["Content-Security-Policy"] == (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none';"
            )

    async def test_db_timeout_and_pool_exhaustion_handlers_sanitized(self):
        class _FakeOrig(Exception):
            def __init__(self, sqlstate: str):
                self.sqlstate = sqlstate

        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            stmt_exc = DBAPIError("SELECT secret_col FROM users", {}, _FakeOrig("57014"))
            with patch(
                "app.api.v1.endpoints.services.EstimationService.get_service_queue_status",
                side_effect=stmt_exc,
            ):
                r504 = await client.get(
                    "/api/v1/services/00000000-0000-0000-0000-000000000000/queue-status"
                )
            assert r504.status_code == 504
            assert r504.headers.get("Retry-After") == "5"
            assert "secret_col" not in r504.text

            idle_exc = DBAPIError("SELECT secret_col FROM users", {}, _FakeOrig("25P03"))
            with patch(
                "app.api.v1.endpoints.services.EstimationService.get_service_queue_status",
                side_effect=idle_exc,
            ):
                r503_idle = await client.get(
                    "/api/v1/services/00000000-0000-0000-0000-000000000000/queue-status"
                )
            assert r503_idle.status_code == 503
            assert r503_idle.headers.get("Retry-After") == "5"

            with patch(
                "app.api.v1.endpoints.services.EstimationService.get_service_queue_status",
                side_effect=SATimeoutError("QueuePool limit of size 10 overflow 20 reached"),
            ):
                r503_pool = await client.get(
                    "/api/v1/services/00000000-0000-0000-0000-000000000000/queue-status"
                )
            assert r503_pool.status_code == 503
            assert r503_pool.headers.get("Retry-After") == "5"
            assert "QueuePool" not in r503_pool.text


@pytest.mark.database
class TestPhase3A2BDatabaseAuthAndObsHardening:
    async def test_non_finite_location_coordinates_return_422_without_writing(
        self, unauth_client: httpx.AsyncClient, admin_auth, db_session: AsyncSession
    ):
        _, _, adm_hdrs = admin_auth
        for field in ("latitude", "longitude"):
            for lit in ("NaN", "Infinity", "-Infinity"):
                body = (
                    '{"name":"Bad Coord","category":"hospital","address":"1 Rd",'
                    f'"city":"Pune","state":"MH","{field}":{lit}}}'
                )
                resp = await unauth_client.post(
                    "/api/v1/locations",
                    content=body,
                    headers={**adm_hdrs, "Content-Type": "application/json"},
                )
                assert resp.status_code == 422, f"{field}={lit} got {resp.status_code}"
                assert resp.json()
        rows = (
            await db_session.execute(select(Location).where(Location.name == "Bad Coord"))
        ).scalars()
        assert list(rows) == []

    async def test_legacy_catalog_production_visibility_hides_non_public_records(
        self, unauth_client: httpx.AsyncClient, db_session: AsyncSession, monkeypatch
    ):
        settings = get_settings()
        base = dict(
            category=LocationCategory.HOSPITAL.value,
            address="1 Rd",
            state="Maharashtra",
            state_code="maharashtra",
            status=LocationStatus.ACTIVE.value,
            partnership_status=PartnershipStatus.ACTIVE_PARTNER.value,
        )
        loc_draft = Location(
            slug=f"draft-{uuid.uuid4().hex[:8]}",
            name="Draft Fac",
            city="AllowedCity",
            city_code="allowedcity",
            publication_status=PublicationStatus.DRAFT.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
            is_archived=False,
            **base,
        )
        loc_arch = Location(
            slug=f"arch-{uuid.uuid4().hex[:8]}",
            name="Archived Fac",
            city="AllowedCity",
            city_code="allowedcity",
            publication_status=PublicationStatus.ARCHIVED.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
            is_archived=True,
            **base,
        )
        loc_sim = Location(
            slug=f"sim-{uuid.uuid4().hex[:8]}",
            name="Sim Fac",
            city="AllowedCity",
            city_code="allowedcity",
            publication_status=PublicationStatus.PUBLISHED.value,
            data_provenance=DataProvenance.SIMULATED.value,
            is_archived=False,
            **{**base, "partnership_status": PartnershipStatus.UNPARTNERED.value},
        )
        loc_other_city = Location(
            slug=f"other-{uuid.uuid4().hex[:8]}",
            name="Other City Fac",
            city="BlockedCity",
            city_code="blockedcity",
            publication_status=PublicationStatus.PUBLISHED.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
            is_archived=False,
            **base,
        )
        loc_pub = Location(
            slug=f"pub-{uuid.uuid4().hex[:8]}",
            name="Public Fac",
            city="AllowedCity",
            city_code="allowedcity",
            publication_status=PublicationStatus.PUBLISHED.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
            is_archived=False,
            **base,
        )
        db_session.add_all([loc_draft, loc_arch, loc_sim, loc_other_city, loc_pub])
        await db_session.flush()
        svc_draft = Service(
            location_id=loc_pub.id,
            name="Draft Svc",
            status=ServiceStatus.ACTIVE.value,
            publication_status=PublicationStatus.DRAFT.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
        )
        svc_pub = Service(
            location_id=loc_pub.id,
            name="Public Svc",
            status=ServiceStatus.ACTIVE.value,
            publication_status=PublicationStatus.PUBLISHED.value,
            data_provenance=DataProvenance.VERIFIED_SOURCE.value,
        )
        db_session.add_all([svc_draft, svc_pub])
        await db_session.commit()

        monkeypatch.setattr(settings, "ENVIRONMENT", "production")
        monkeypatch.setattr(settings, "DIRECTORY_PUBLIC_CITIES", ["AllowedCity"])

        for hidden in (loc_draft, loc_arch, loc_sim, loc_other_city):
            assert (await unauth_client.get(f"/api/v1/locations/{hidden.id}")).status_code == 404

        listed_locs = (await unauth_client.get("/api/v1/locations")).json()
        assert {x["id"] for x in listed_locs} == {str(loc_pub.id)}

        assert (await unauth_client.get(f"/api/v1/services/{svc_draft.id}")).status_code == 404
        listed_svcs = (await unauth_client.get("/api/v1/services")).json()
        assert {x["id"] for x in listed_svcs} == {str(svc_pub.id)}

    async def test_null_reporter_observations_collapsed_to_single_slot(
        self, unauth_client: httpx.AsyncClient, admin_auth, make_user, db_session: AsyncSession
    ):
        _, _, adm_hdrs = admin_auth
        loc = (
            await unauth_client.post(
                "/api/v1/locations",
                json={
                    "name": "Null Obs Test",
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
        svc_id = uuid.UUID(svc["id"])
        now = datetime.now(UTC)

        # 10 legacy NULL-reporter USER_REPORTED rows claiming 100 counters
        for i in range(10):
            db_session.add(
                WaitObservation(
                    service_id=svc_id,
                    submitted_by_user_id=None,
                    observed_at=now - timedelta(seconds=i + 1),
                    people_ahead=0,
                    active_counters=100,
                    reported_wait_minutes=999.0,
                    source=ObservationSource.USER_REPORTED.value,
                )
            )
        await db_session.commit()

        _, _, h1 = await make_user(f"nr1-{uuid.uuid4().hex[:6]}@example.test")
        _, _, h2 = await make_user(f"nr2-{uuid.uuid4().hex[:6]}@example.test")
        for h in (h1, h2):
            r = await unauth_client.post(
                f"/api/v1/services/{svc['id']}/observations",
                json={"people_ahead": 0, "active_counters": 2, "reported_wait_minutes": 10.0},
                headers=h,
            )
            assert r.status_code == 201

        qs = (await unauth_client.get(f"/api/v1/services/{svc['id']}/queue-status")).json()
        # Median of [2, 2, 100] = 2 (all 10 NULL rows share 1 slot!)
        assert qs["active_counters"] == 2
        assert qs["operational_status"]["counter_capacity_verified"] is False
        assert qs["estimated_wait"]["is_available"] is False
        adv = qs["estimated_wait"]["supporting_signals"]["observation_advisory"]
        assert adv["distinct_reporters"] == 3
        assert adv["raw_sample_count"] == 12
        assert adv["verified"] is False

    async def test_logout_persists_db_revocation_during_valkey_outage(
        self, unauth_client: httpx.AsyncClient, db_session: AsyncSession, monkeypatch
    ):
        settings = get_settings()
        email = f"logout-outage-{uuid.uuid4().hex[:6]}@example.org"
        pw = "StrongPass!2026"
        reg = await unauth_client.post(
            "/api/v1/auth/register",
            json={"email": email, "password": pw, "full_name": "Logout Test"},
        )
        assert reg.status_code == 201
        user_id = uuid.UUID(reg.json()["id"])

        login = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": pw},
        )
        assert login.status_code == 200
        access = login.json()["access_token"]
        csrf_tok = unauth_client.cookies.get(settings.AUTH_CSRF_COOKIE_NAME)
        hdrs = {"Authorization": f"Bearer {access}"}
        if csrf_tok:
            hdrs["X-CSRF-Token"] = csrf_tok

        reset_fallback_rate_limit_store()
        set_rate_limit_store(_OutageStore())
        monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
        monkeypatch.setattr(settings, "RATE_LIMIT_FAIL_CLOSED_PUBLIC", True)

        try:
            resp = await unauth_client.post("/api/v1/auth/logout", headers=hdrs)
            assert resp.status_code == 200

            # Verify actual DB revocation of AuthSession and AuthRefreshToken
            sess = (
                await db_session.execute(select(AuthSession).where(AuthSession.user_id == user_id))
            ).scalar_one()
            assert sess.revoked_at is not None
            assert sess.revoked_reason == "logout"

            tokens = list(
                (
                    await db_session.execute(
                        select(AuthRefreshToken).where(AuthRefreshToken.session_id == sess.id)
                    )
                )
                .scalars()
                .all()
            )
            assert tokens and all(t.revoked_at is not None for t in tokens)

            # Subsequent /auth/me must fail 401
            assert (await unauth_client.get("/api/v1/auth/me", headers=hdrs)).status_code == 401
        finally:
            set_rate_limit_store(None)
            reset_fallback_rate_limit_store()

    async def test_postgres_statement_timeout_configured_and_enforced(self):
        from app.db.session import engine as app_engine

        async with app_engine.connect() as conn:
            val = (await conn.execute(text("SHOW statement_timeout"))).scalar_one()
            idle_val = (
                await conn.execute(text("SHOW idle_in_transaction_session_timeout"))
            ).scalar_one()
        assert val == "15s"
        assert idle_val == "30s"
