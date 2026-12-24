"""Comprehensive PostgreSQL integration and API tests for Sprint 0C.2 revocable sessions."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx
import jwt
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import decode_access_token, hash_refresh_token
from app.db.session import async_session_factory
from app.domain.enums import UserRole
from app.domain.exceptions import DomainError
from app.domain.models import AuthRefreshToken, AuthSession, User
from app.main import app
from app.services.auth_service import AuthService

ALLOWED_ORIGIN = "http://localhost:5173"


async def _get_csrf_headers(
    client: httpx.AsyncClient, origin: str = ALLOWED_ORIGIN
) -> dict[str, str]:
    resp = await client.get("/api/v1/auth/csrf", headers={"Origin": origin})
    assert resp.status_code == 200
    csrf_token = resp.cookies.get("qb_csrf_token") or resp.json()["csrf_token"]
    return {"Origin": origin, "X-CSRF-Token": csrf_token}


def _current_csrf_headers(
    client: httpx.AsyncClient, origin: str = ALLOWED_ORIGIN
) -> dict[str, str]:
    csrf_token = client.cookies.get("qb_csrf_token") or ""
    return {"Origin": origin, "X-CSRF-Token": csrf_token}


def _set_single_cookie(client: httpx.AsyncClient, name: str, value: str, *, path: str) -> None:
    """Replaces a cookie in httpx's cookie jar without creating duplicate-domain entries."""
    for cookie in [c for c in list(client.cookies.jar) if c.name == name]:
        client.cookies.jar.clear(cookie.domain, cookie.path, cookie.name)
    client.cookies.set(name, value, domain="", path=path)


class TestSessionArchitectureAndCookies:
    """Tests DB-backed sessions, hashed refresh tokens, cookie scope, and cache controls."""

    async def test_password_login_creates_hashed_session_and_cookie_attributes(
        self, unauth_client: httpx.AsyncClient, make_user, db_session: AsyncSession
    ):
        user, _, _ = await make_user(
            "session.citizen@example.com",
            role=UserRole.CITIZEN,
            password="StrongPassword123!",
        )
        csrf_hdrs = await _get_csrf_headers(unauth_client)

        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "StrongPassword123!"},
            headers=csrf_hdrs,
        )
        assert login_resp.status_code == 200
        data = login_resp.json()
        assert data["token_type"] == "bearer"
        assert data["expires_in"] == get_settings().ACCESS_TOKEN_EXPIRE_MINUTES * 60
        assert "refresh_token" not in data

        # Access JWT contains required session & standard claims
        claims = decode_access_token(data["access_token"])
        assert claims["sub"] == str(user.id)
        assert claims["iss"] == get_settings().JWT_ISSUER
        assert claims["aud"] == get_settings().JWT_AUDIENCE
        assert claims["sid"]
        assert claims["jti"]
        assert claims["iat"]

        # Cache-control headers enforced on auth responses
        assert "no-store" in (login_resp.headers.get("cache-control") or "")
        assert login_resp.headers.get("pragma") == "no-cache"

        # Verify refresh cookie attributes directly from Set-Cookie header
        set_cookies = login_resp.headers.get_list("set-cookie")
        refresh_cookie_hdr = next(c for c in set_cookies if c.startswith("qb_refresh_token="))
        lower_hdr = refresh_cookie_hdr.lower()
        assert "httponly" in lower_hdr
        assert "samesite=lax" in lower_hdr
        assert "path=/api/v1/auth" in lower_hdr
        assert "domain=" not in lower_hdr
        assert "max-age=" in lower_hdr

        raw_refresh = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        assert raw_refresh is not None
        assert len(raw_refresh) >= 43  # >= 256 bits URL-safe random entropy

        # Stored DB row persists ONLY SHA-256 hex digest, never plaintext refresh token
        session_id = uuid.UUID(claims["sid"])
        token_row = (
            await db_session.execute(
                select(AuthRefreshToken).where(AuthRefreshToken.session_id == session_id)
            )
        ).scalar_one()
        assert token_row.token_hash != raw_refresh
        assert token_row.token_hash == hash_refresh_token(raw_refresh)
        assert len(token_row.token_hash) == 64

    async def test_google_login_establishes_session_and_refresh_cookie(
        self, unauth_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
    ):
        settings = get_settings()
        monkeypatch.setattr(
            settings, "GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com"
        )
        monkeypatch.setattr(settings, "GOOGLE_AUTH_ENABLED", True)

        payload = {
            "iss": "https://accounts.google.com",
            "aud": "test-client-id.apps.googleusercontent.com",
            "sub": "google-session-sub-1",
            "email": "google.sess@example.com",
            "email_verified": True,
            "name": "Google Session User",
        }
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        with patch("google.oauth2.id_token.verify_oauth2_token", return_value=payload):
            resp = await unauth_client.post(
                "/api/v1/auth/google",
                json={"id_token": "valid.google.id.token"},
                headers=csrf_hdrs,
            )
        assert resp.status_code == 200
        body = resp.json()
        assert body["expires_in"] == settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
        assert "refresh_token" not in body
        assert unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth") is not None

    async def test_production_refresh_cookie_sets_secure_flag(
        self,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        user, _, _ = await make_user("prod.cookie@example.com", password="ProdPassword123!")
        settings = get_settings()
        monkeypatch.setattr(settings, "ENVIRONMENT", "production")

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="https://test") as client:
            csrf_hdrs = await _get_csrf_headers(client)
            resp = await client.post(
                "/api/v1/auth/login",
                json={"email": user.email, "password": "ProdPassword123!"},
                headers=csrf_hdrs,
            )
            assert resp.status_code == 200
            refresh_hdr = next(
                c for c in resp.headers.get_list("set-cookie") if c.startswith("qb_refresh_token=")
            ).lower()
            assert "secure" in refresh_hdr
            assert "httponly" in refresh_hdr
            assert "path=/api/v1/auth" in refresh_hdr
            assert "domain=" not in refresh_hdr


class TestRotationReplayAndRevocation:
    """Tests single-use rotation, replay detection, absolute expiry, logout, and concurrency."""

    async def test_valid_rotation_preserves_absolute_session_expiry_and_chains_history(
        self, unauth_client: httpx.AsyncClient, make_user, db_session: AsyncSession
    ):
        user, _, _ = await make_user("rotate@example.com", password="RotatePassword123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "RotatePassword123!"},
            headers=csrf_hdrs,
        )
        assert login_resp.status_code == 200
        tok1_raw = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        assert tok1_raw
        claims1 = decode_access_token(login_resp.json()["access_token"])
        session_id = uuid.UUID(claims1["sid"])

        sess_before = await db_session.scalar(
            select(AuthSession).where(AuthSession.id == session_id)
        )
        assert sess_before is not None

        refresh_hdrs = await _get_csrf_headers(unauth_client)
        refresh_resp = await unauth_client.post("/api/v1/auth/refresh", headers=refresh_hdrs)
        assert refresh_resp.status_code == 200
        ref_data = refresh_resp.json()
        assert ref_data["expires_in"] == get_settings().ACCESS_TOKEN_EXPIRE_MINUTES * 60
        assert "refresh_token" not in ref_data
        assert "no-store" in (refresh_resp.headers.get("cache-control") or "")

        tok2_raw = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        assert tok2_raw and tok2_raw != tok1_raw
        claims2 = decode_access_token(ref_data["access_token"])
        assert claims2["sid"] == claims1["sid"]
        assert claims2["jti"] != claims1["jti"]

        db_session.expire_all()
        sess_after = await db_session.scalar(
            select(AuthSession).where(AuthSession.id == session_id)
        )
        # Rotation never extends the absolute session deadline
        assert sess_after.expires_at == sess_before.expires_at

        tok1_row = await db_session.scalar(
            select(AuthRefreshToken).where(
                AuthRefreshToken.token_hash == hash_refresh_token(tok1_raw)
            )
        )
        tok2_row = await db_session.scalar(
            select(AuthRefreshToken).where(
                AuthRefreshToken.token_hash == hash_refresh_token(tok2_raw)
            )
        )
        assert tok1_row.consumed_at is not None
        assert tok1_row.replaced_by_token_id == tok2_row.id
        assert tok2_row.parent_token_id == tok1_row.id
        assert tok2_row.consumed_at is None
        assert tok1_row.expires_at == sess_before.expires_at
        assert tok2_row.expires_at == sess_before.expires_at
        tok2_id = tok2_row.id

        # Second rotation T2 -> T3 also preserves absolute expiry ceiling
        refresh_resp_2 = await unauth_client.post("/api/v1/auth/refresh", headers=refresh_hdrs)
        assert refresh_resp_2.status_code == 200
        tok3_raw = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        assert tok3_raw and tok3_raw != tok2_raw
        db_session.expire_all()
        sess_after_2 = await db_session.scalar(
            select(AuthSession).where(AuthSession.id == session_id)
        )
        tok3_row = await db_session.scalar(
            select(AuthRefreshToken).where(
                AuthRefreshToken.token_hash == hash_refresh_token(tok3_raw)
            )
        )
        assert sess_after_2.expires_at == sess_before.expires_at
        assert tok3_row.expires_at == sess_before.expires_at
        assert tok3_row.parent_token_id == tok2_id

    async def test_replayed_refresh_token_revokes_entire_family_and_persists_across_401(
        self, unauth_client: httpx.AsyncClient, make_user, db_session: AsyncSession
    ):
        user, _, _ = await make_user("replay@example.com", password="ReplayPassword123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "ReplayPassword123!"},
            headers=csrf_hdrs,
        )
        t1 = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        access1 = login_resp.json()["access_token"]
        sid = uuid.UUID(decode_access_token(access1)["sid"])

        # Legitimate rotation T1 -> T2
        refresh_hdrs = await _get_csrf_headers(unauth_client)
        r2 = await unauth_client.post("/api/v1/auth/refresh", headers=refresh_hdrs)
        assert r2.status_code == 200
        t2 = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        access2 = r2.json()["access_token"]

        # 1. Anonymous attacker with only stolen T1 + pre-session CSRF fails CSRF binding (403)
        attacker_client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        )
        async with attacker_client:
            att_csrf = await _get_csrf_headers(attacker_client)
            _set_single_cookie(attacker_client, "qb_refresh_token", t1, path="/api/v1/auth")
            pre_auth_attempt = await attacker_client.post("/api/v1/auth/refresh", headers=att_csrf)
            assert pre_auth_attempt.status_code == 403

        # 2. Replaying consumed T1 with matching session CSRF triggers family revocation & persists
        session_csrf = _current_csrf_headers(unauth_client)
        _set_single_cookie(unauth_client, "qb_refresh_token", t1, path="/api/v1/auth")
        replay_resp = await unauth_client.post("/api/v1/auth/refresh", headers=session_csrf)
        assert replay_resp.status_code == 401
        assert "reuse detected" in replay_resp.json()["detail"].lower()

        # Replay revocation MUST be durably committed despite HTTP 401 exception response
        async with async_session_factory() as verify_sess:
            auth_sess = await verify_sess.scalar(select(AuthSession).where(AuthSession.id == sid))
            assert auth_sess.revoked_at is not None
            assert auth_sess.revoked_reason == "refresh_token_reuse_detected"

        # Existing unexpired access JWT AND child T2 BOTH fail immediately
        me_resp = await unauth_client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {access2}"}
        )
        assert me_resp.status_code == 401

        _set_single_cookie(unauth_client, "qb_refresh_token", t2, path="/api/v1/auth")
        r3 = await unauth_client.post("/api/v1/auth/refresh", headers=refresh_hdrs)
        assert r3.status_code == 401

    async def test_concurrent_refresh_requests_permit_at_most_one_descendant(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        user, _, _ = await make_user("race@example.com", password="RacePassword123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "RacePassword123!"},
            headers=csrf_hdrs,
        )
        raw_t1 = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        sid = uuid.UUID(decode_access_token(login_resp.json()["access_token"])["sid"])

        async def do_refresh():
            async with async_session_factory() as session:
                svc = AuthService(session)
                return await svc.refresh_session(raw_t1)

        res_a, res_b = await asyncio.gather(do_refresh(), do_refresh(), return_exceptions=True)
        successes = [r for r in (res_a, res_b) if not isinstance(r, BaseException)]
        failures = [r for r in (res_a, res_b) if isinstance(r, BaseException)]

        assert len(successes) == 1
        assert len(failures) == 1
        assert isinstance(failures[0], DomainError)
        assert "reuse detected" in str(failures[0]).lower()

        # DB contains at most one child refresh token and session was revoked by the racing loser
        async with async_session_factory() as verify_sess:
            tokens_count = await verify_sess.scalar(
                select(func.count(AuthRefreshToken.id)).where(AuthRefreshToken.session_id == sid)
            )
            assert tokens_count == 2  # initial T1 + one rotated T2
            sess_row = await verify_sess.scalar(select(AuthSession).where(AuthSession.id == sid))
            assert sess_row.revoked_at is not None

    async def test_refresh_and_logout_race_leaves_session_revoked(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        user, _, _ = await make_user("logout.race@example.com", password="RaceLogout123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "RaceLogout123!"},
            headers=csrf_hdrs,
        )
        raw_t1 = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        sid = uuid.UUID(decode_access_token(login_resp.json()["access_token"])["sid"])

        async def run_refresh():
            async with async_session_factory() as s1:
                return await AuthService(s1).refresh_session(raw_t1)

        async def run_logout():
            async with async_session_factory() as s2:
                return await AuthService(s2).revoke_session(session_id=sid, reason="logout")

        r_res, l_res = await asyncio.gather(run_refresh(), run_logout(), return_exceptions=True)
        assert l_res is True

        # Regardless of interleaving, session MUST end revoked with all tokens unusable
        async with async_session_factory() as verify_sess:
            sess_row = await verify_sess.scalar(select(AuthSession).where(AuthSession.id == sid))
            assert sess_row.revoked_at is not None
            active_tokens = await verify_sess.scalar(
                select(func.count(AuthRefreshToken.id)).where(
                    AuthRefreshToken.session_id == sid,
                    AuthRefreshToken.revoked_at.is_(None),
                    AuthRefreshToken.consumed_at.is_(None),
                )
            )
            assert active_tokens == 0

        if not isinstance(r_res, BaseException):
            me_resp = await unauth_client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {r_res.access_token}"},
            )
            assert me_resp.status_code == 401

    async def test_rotation_db_commit_failure_rolls_back_cleanly(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        user, _, _ = await make_user("rollback@example.com", password="RollbackPassword123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "RollbackPassword123!"},
            headers=csrf_hdrs,
        )
        raw_t1 = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        sid = uuid.UUID(decode_access_token(login_resp.json()["access_token"])["sid"])

        async with async_session_factory() as fail_sess:
            with patch.object(
                fail_sess, "commit", side_effect=RuntimeError("simulated DB failure")
            ):
                with pytest.raises(RuntimeError, match="simulated DB failure"):
                    await AuthService(fail_sess).refresh_session(raw_t1)

        # Rollback left T1 unconsumed and session unrevoked so subsequent refresh succeeds
        r_ok = await unauth_client.post(
            "/api/v1/auth/refresh", headers=_current_csrf_headers(unauth_client)
        )
        assert r_ok.status_code == 200
        async with async_session_factory() as verify_sess:
            sess_row = await verify_sess.scalar(select(AuthSession).where(AuthSession.id == sid))
            assert sess_row.revoked_at is None

    async def test_logout_revokes_session_blocks_jwt_and_refresh_and_repeats_safely(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        user, _, _ = await make_user("logout.test@example.com", password="LogoutPassword123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_resp = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "LogoutPassword123!"},
            headers=csrf_hdrs,
        )
        access_token = login_resp.json()["access_token"]
        raw_refresh = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        assert raw_refresh

        post_login_hdrs = _current_csrf_headers(unauth_client)
        logout_resp = await unauth_client.post(
            "/api/v1/auth/logout",
            headers={**post_login_hdrs, "Authorization": f"Bearer {access_token}"},
        )
        assert logout_resp.status_code == 200
        set_cookies = logout_resp.headers.get_list("set-cookie")
        del_hdr = next(c for c in set_cookies if c.startswith("qb_refresh_token=")).lower()
        assert "path=/api/v1/auth" in del_hdr
        assert "max-age=0" in del_hdr

        # Unexpired access JWT fails immediately after logout
        me_after = await unauth_client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"}
        )
        assert me_after.status_code == 401

        # Refresh fails after logout even if client kept cookie copy
        _set_single_cookie(unauth_client, "qb_refresh_token", raw_refresh, path="/api/v1/auth")
        ref_after = await unauth_client.post("/api/v1/auth/refresh", headers=post_login_hdrs)
        assert ref_after.status_code == 401

        # Repeated logout succeeds safely & idempotently
        repeat_logout = await unauth_client.post("/api/v1/auth/logout", headers=post_login_hdrs)
        assert repeat_logout.status_code == 200

    async def test_expired_session_and_inactive_user_and_cleanup(
        self, unauth_client: httpx.AsyncClient, make_user, db_session: AsyncSession
    ):
        # 1. Expired session rejects both unexpired access JWT and refresh
        user1, tok1, _ = await make_user("expired.sess@example.com")
        sid1 = uuid.UUID(decode_access_token(tok1)["sid"])
        sess1 = await db_session.scalar(select(AuthSession).where(AuthSession.id == sid1))
        past = datetime.now(UTC) - timedelta(days=10)
        sess1.created_at = past - timedelta(days=7)
        sess1.expires_at = past
        await db_session.commit()

        assert (
            await unauth_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok1}"})
        ).status_code == 401

        # Cleanup retains within window, deletes beyond window
        assert await AuthService(db_session).cleanup_expired_sessions(retention_days=14) == 0
        assert await AuthService(db_session).cleanup_expired_sessions(retention_days=7) >= 1
        assert await db_session.scalar(select(AuthSession).where(AuthSession.id == sid1)) is None

        # 2. Inactive user rejects both unexpired access JWT and valid refresh cookie
        user2, _, _ = await make_user("inactive.sess@example.com", password="ActivePassword123!")
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login2 = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user2.email, "password": "ActivePassword123!"},
            headers=csrf_hdrs,
        )
        access2 = login2.json()["access_token"]

        db_user2 = await db_session.scalar(select(User).where(User.id == user2.id))
        db_user2.is_active = False
        await db_session.commit()

        assert (
            await unauth_client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {access2}"}
            )
        ).status_code == 401
        assert (
            await unauth_client.post(
                "/api/v1/auth/refresh", headers=_current_csrf_headers(unauth_client)
            )
        ).status_code == 401


class TestCsrfOriginLegacyJwtAndIsolation:
    """Tests CSRF enforcement, origin checks, cross-user isolation, and legacy JWT rejection."""

    async def test_csrf_and_untrusted_origin_enforcement(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        user, _, _ = await make_user("csrf.user@example.com", password="CsrfPassword123!")

        # 1. Untrusted Origin rejected on /csrf, /login, /refresh, /logout
        for bad_origin in ["https://evil.example", "http://evil.localhost:9999", "null"]:
            assert (
                await unauth_client.get("/api/v1/auth/csrf", headers={"Origin": bad_origin})
            ).status_code == 403
            assert (
                await unauth_client.post(
                    "/api/v1/auth/login",
                    json={"email": user.email, "password": "CsrfPassword123!"},
                    headers={"Origin": bad_origin},
                )
            ).status_code == 403

        # 2. Browser login (Origin present) without CSRF token rejected 403
        assert (
            await unauth_client.post(
                "/api/v1/auth/login",
                json={"email": user.email, "password": "CsrfPassword123!"},
                headers={"Origin": ALLOWED_ORIGIN},
            )
        ).status_code == 403

        # Valid login via CSRF flow
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        ok_login = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "CsrfPassword123!"},
            headers=csrf_hdrs,
        )
        assert ok_login.status_code == 200

        # 3. Missing / mismatched / non-HMAC CSRF rejected on /refresh and cookie /logout
        assert (
            await unauth_client.post("/api/v1/auth/refresh", headers={"Origin": ALLOWED_ORIGIN})
        ).status_code == 403
        assert (
            await unauth_client.post(
                "/api/v1/auth/refresh",
                headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": "wrong-token"},
            )
        ).status_code == 403
        assert (
            await unauth_client.post("/api/v1/auth/logout", headers={"Origin": ALLOWED_ORIGIN})
        ).status_code == 403

        # Forged plain matching cookie+header without valid server HMAC signature fails 403
        _set_single_cookie(unauth_client, "qb_csrf_token", "attacker.forgedtoken", path="/")
        assert (
            await unauth_client.post(
                "/api/v1/auth/refresh",
                headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": "attacker.forgedtoken"},
            )
        ).status_code == 403

        # Spoofed X-Forwarded-Host header does not bypass Allowed Origins check
        assert (
            await unauth_client.post(
                "/api/v1/auth/refresh",
                headers={
                    "Origin": "https://attacker.example",
                    "X-Forwarded-Host": "localhost:5173",
                    "X-CSRF-Token": "attacker.forgedtoken",
                },
            )
        ).status_code == 403

    async def test_legacy_jwts_and_cross_user_session_splicing_rejected(
        self, unauth_client: httpx.AsyncClient, make_user
    ):
        user_a, tok_a, _ = await make_user("iso.a@example.com")
        user_b, tok_b, _ = await make_user("iso.b@example.com", password="UserBPass123!")
        settings = get_settings()

        # 1. Legacy long-lived JWT missing sid/jti/iss/aud is unconditionally rejected
        now = datetime.now(UTC)
        legacy_jwt = jwt.encode(
            {
                "sub": str(user_a.id),
                "role": user_a.role,
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(hours=24)).timestamp()),
            },
            settings.AUTH_SECRET_KEY,
            algorithm=settings.AUTH_ALGORITHM,
        )
        assert (
            await unauth_client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {legacy_jwt}"}
            )
        ).status_code == 401

        # 2. JWT splicing user_a's sub with user_b's active session ID is rejected
        sid_b = decode_access_token(tok_b)["sid"]
        spliced_jwt = jwt.encode(
            {
                "sub": str(user_a.id),
                "role": user_a.role,
                "sid": sid_b,
                "jti": str(uuid.uuid4()),
                "iss": settings.JWT_ISSUER,
                "aud": settings.JWT_AUDIENCE,
                "iat": int(now.timestamp()),
                "nbf": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=15)).timestamp()),
            },
            settings.AUTH_SECRET_KEY,
            algorithm=settings.AUTH_ALGORITHM,
        )
        assert (
            await unauth_client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {spliced_jwt}"}
            )
        ).status_code == 401

        # 3. User A cannot log out User B's refresh cookie
        csrf_hdrs = await _get_csrf_headers(unauth_client)
        login_b = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user_b.email, "password": "UserBPass123!"},
            headers=csrf_hdrs,
        )
        assert login_b.status_code == 200
        cross_logout = await unauth_client.post(
            "/api/v1/auth/logout",
            headers={**_current_csrf_headers(unauth_client), "Authorization": f"Bearer {tok_a}"},
        )
        assert cross_logout.status_code == 403
        # User B's session remains active!
        assert (
            await unauth_client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {login_b.json()['access_token']}"},
            )
        ).status_code == 200

    async def test_session_bound_csrf_cookie_injection_and_fetch_metadata_hardening(
        self,
        unauth_client: httpx.AsyncClient,
        make_user,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Verifies session binding of CSRF tokens, duplicate/injected cookie rejection,
        Sec-Fetch-Site insufficiency, and Google/password login CSRF enforcement.
        """
        from app.core.security import parse_session_csrf_token_id, verify_csrf_token

        settings = get_settings()
        monkeypatch.setattr(
            settings, "GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com"
        )
        monkeypatch.setattr(settings, "GOOGLE_AUTH_ENABLED", True)

        user_a, _, _ = await make_user("csrf.bound.a@example.com", password="Password123!")
        user_b, _, _ = await make_user("csrf.bound.b@example.com", password="Password123!")

        # 1. Pre-session CSRF token cannot be reused for /refresh or /logout
        pre_csrf = await _get_csrf_headers(unauth_client)
        assert verify_csrf_token(pre_csrf["X-CSRF-Token"], allow_pre_session=True) is True
        assert parse_session_csrf_token_id(pre_csrf["X-CSRF-Token"]) is None

        login_a = await unauth_client.post(
            "/api/v1/auth/login",
            json={"email": user_a.email, "password": "Password123!"},
            headers=pre_csrf,
        )
        assert login_a.status_code == 200
        sid_a = uuid.UUID(decode_access_token(login_a.json()["access_token"])["sid"])
        csrf_a = unauth_client.cookies.get("qb_csrf_token")
        refresh_a = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        assert parse_session_csrf_token_id(csrf_a) == sid_a
        assert verify_csrf_token(csrf_a, session_id=sid_a) is True

        # Replaying pre-session token fails 403 on both /refresh and /logout
        pre_cookie = pre_csrf["X-CSRF-Token"]
        _set_single_cookie(unauth_client, "qb_csrf_token", pre_cookie, path="/")
        assert (
            await unauth_client.post(
                "/api/v1/auth/refresh",
                headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": pre_cookie},
            )
        ).status_code == 403
        assert (
            await unauth_client.post(
                "/api/v1/auth/logout",
                headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": pre_cookie},
            )
        ).status_code == 403

        # Restore Session A CSRF cookie cleanly
        _set_single_cookie(unauth_client, "qb_csrf_token", csrf_a, path="/")

        # 2. Session B CSRF token cannot operate on Session A's refresh token (and doesn't burn A!)
        client_b = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        async with client_b:
            csrf_b_pre = await _get_csrf_headers(client_b)
            login_b = await client_b.post(
                "/api/v1/auth/login",
                json={"email": user_b.email, "password": "Password123!"},
                headers=csrf_b_pre,
            )
            assert login_b.status_code == 200
            csrf_b = client_b.cookies.get("qb_csrf_token")

            # Send Session A's refresh cookie with Session B's valid CSRF pair -> rejected 403
            _set_single_cookie(client_b, "qb_refresh_token", refresh_a, path="/api/v1/auth")
            cross_ref = await client_b.post(
                "/api/v1/auth/refresh",
                headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": csrf_b},
            )
            assert cross_ref.status_code == 403
            cross_out = await client_b.post(
                "/api/v1/auth/logout",
                headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": csrf_b},
            )
            assert cross_out.status_code == 403

        # Session A's refresh token was untouched by the cross-session CSRF attack and still works
        ok_a = await unauth_client.post(
            "/api/v1/auth/refresh",
            headers={"Origin": ALLOWED_ORIGIN, "X-CSRF-Token": csrf_a},
        )
        assert ok_a.status_code == 200

        # 3. Duplicate cookie injection, duplicate headers, and control chars fail closed (403)
        raw_refresh_a2 = unauth_client.cookies.get("qb_refresh_token", path="/api/v1/auth")
        dup_cookie_client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        )
        async with dup_cookie_client:
            dup_csrf_resp = await dup_cookie_client.post(
                "/api/v1/auth/refresh",
                headers={
                    "Origin": ALLOWED_ORIGIN,
                    "X-CSRF-Token": csrf_a,
                    "Cookie": (
                        f"qb_csrf_token=injected.bad; qb_csrf_token={csrf_a}; "
                        f"qb_refresh_token={raw_refresh_a2}"
                    ),
                },
            )
            assert dup_csrf_resp.status_code == 403

            dup_refresh_resp = await dup_cookie_client.post(
                "/api/v1/auth/refresh",
                headers={
                    "Origin": ALLOWED_ORIGIN,
                    "X-CSRF-Token": csrf_a,
                    "Cookie": (
                        f"qb_csrf_token={csrf_a}; "
                        f"qb_refresh_token=fake.refresh; qb_refresh_token={raw_refresh_a2}"
                    ),
                },
            )
            assert dup_refresh_resp.status_code == 403

            dup_hdr_resp = await dup_cookie_client.post(
                "/api/v1/auth/refresh",
                headers=[
                    ("Origin", ALLOWED_ORIGIN),
                    ("X-CSRF-Token", csrf_a),
                    ("X-CSRF-Token", csrf_a),
                    ("Cookie", f"qb_csrf_token={csrf_a}; qb_refresh_token={raw_refresh_a2}"),
                ],
            )
            assert dup_hdr_resp.status_code == 403

            # 4. Sec-Fetch-Site alone (without explicit trusted Origin/Referer) is rejected (403)
            for sfs in ("same-origin", "same-site", "cross-site"):
                sfs_login = await dup_cookie_client.post(
                    "/api/v1/auth/login",
                    json={"email": user_a.email, "password": "Password123!"},
                    headers={"Sec-Fetch-Site": sfs},
                )
                assert sfs_login.status_code == 403

                sfs_refresh = await dup_cookie_client.post(
                    "/api/v1/auth/refresh",
                    headers={
                        "Sec-Fetch-Site": sfs,
                        "X-CSRF-Token": csrf_a,
                        "Cookie": f"qb_csrf_token={csrf_a}; qb_refresh_token={raw_refresh_a2}",
                    },
                )
                assert sfs_refresh.status_code == 403

            # 5. Google login CSRF with browser Origin/Referer without CSRF rejected 403;
            # plain-text form login attempt rejected 422 before hitting handler.
            google_no_csrf = await dup_cookie_client.post(
                "/api/v1/auth/google",
                json={"id_token": "valid.token"},
                headers={"Origin": ALLOWED_ORIGIN},
            )
            assert google_no_csrf.status_code == 403

            plain_form_login = await dup_cookie_client.post(
                "/api/v1/auth/login",
                content=f'{{"email":"{user_a.email}","password":"Password123!"}}'.encode(),
                headers={"Content-Type": "text/plain"},
            )
            assert plain_form_login.status_code == 422

            # 6. Malformed Origin headers with path/query/userinfo are rejected (403)
            for malformed_origin in (
                f"{ALLOWED_ORIGIN}/evil",
                f"{ALLOWED_ORIGIN}?redirect=1",
                f"{ALLOWED_ORIGIN}#frag",
                "http://localhost:5173@evil.example",
            ):
                bad_orig_resp = await dup_cookie_client.post(
                    "/api/v1/auth/login",
                    json={"email": user_a.email, "password": "Password123!"},
                    headers={"Origin": malformed_origin, "X-CSRF-Token": csrf_a},
                )
                assert bad_orig_resp.status_code == 403

            # 7. Non-canonical UUID encoding in session-bound CSRF token is rejected (403)
            parts = csrf_a.split(".")
            assert len(parts) == 4
            non_canonical_upper = ".".join([parts[0], parts[1].upper(), parts[2], parts[3]])
            non_canonical_hex = ".".join([parts[0], parts[1].replace("-", ""), parts[2], parts[3]])
            assert parse_session_csrf_token_id(non_canonical_upper) is None
            assert parse_session_csrf_token_id(non_canonical_hex) is None
            assert (
                await dup_cookie_client.post(
                    "/api/v1/auth/refresh",
                    headers={
                        "Origin": ALLOWED_ORIGIN,
                        "X-CSRF-Token": non_canonical_upper,
                        "Cookie": (
                            f"qb_csrf_token={non_canonical_upper}; "
                            f"qb_refresh_token={raw_refresh_a2}"
                        ),
                    },
                )
            ).status_code == 403

            # 8. Cookie-bearing login/google/logout without Origin or CSRF token rejected (403)
            assert (
                await dup_cookie_client.post(
                    "/api/v1/auth/login",
                    json={"email": user_a.email, "password": "Password123!"},
                    headers={"Cookie": f"qb_refresh_token={raw_refresh_a2}"},
                )
            ).status_code == 403
            assert (
                await dup_cookie_client.post(
                    "/api/v1/auth/google",
                    json={"id_token": "valid.token"},
                    headers={"Cookie": f"qb_csrf_token={csrf_a}"},
                )
            ).status_code == 403
            assert (
                await dup_cookie_client.post(
                    "/api/v1/auth/logout",
                    headers={"Cookie": f"qb_refresh_token={raw_refresh_a2}"},
                )
            ).status_code == 403

            # 9. Cookie-less non-browser API login and Bearer-only logout remain compatible
            api_login = await dup_cookie_client.post(
                "/api/v1/auth/login",
                json={"email": user_a.email, "password": "Password123!"},
            )
            assert api_login.status_code == 200
            api_jwt = api_login.json()["access_token"]
            dup_cookie_client.cookies.clear()
            api_logout = await dup_cookie_client.post(
                "/api/v1/auth/logout",
                headers={"Authorization": f"Bearer {api_jwt}"},
            )
            assert api_logout.status_code == 200

            # 10. Control-character injection in Cookie header rejected (403)
            # Build raw header via scope-level ASGI call to bypass httpx client-side sanitization
            status_captured: list[int] = []

            async def _fake_receive():
                return {"type": "http.request", "body": b"", "more_body": False}

            async def _fake_send(message):
                if message["type"] == "http.response.start":
                    status_captured.append(message["status"])

            bad_cookie = f"qb_csrf_token={csrf_a}\x00; qb_refresh_token=abc".encode("latin1")
            await app(
                {
                    "type": "http",
                    "asgi": {"version": "3.0"},
                    "http_version": "1.1",
                    "method": "POST",
                    "scheme": "http",
                    "path": "/api/v1/auth/refresh",
                    "raw_path": b"/api/v1/auth/refresh",
                    "query_string": b"",
                    "headers": [
                        (b"origin", ALLOWED_ORIGIN.encode("latin1")),
                        (b"x-csrf-token", csrf_a.encode("latin1")),
                        (b"cookie", bad_cookie),
                    ],
                    "client": ("127.0.0.1", 12345),
                    "server": ("test", 80),
                },
                _fake_receive,
                _fake_send,
            )
            assert status_captured == [403]
