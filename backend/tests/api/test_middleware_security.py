"""Integration tests verifying middleware order, CORS across error/413 responses,
security headers across outcomes, X-Request-ID sanitization, and error redaction.
"""

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.main import app


def _assert_security_headers(response) -> None:
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Frame-Options") == "DENY"
    assert response.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert response.headers.get("X-XSS-Protection") == "0"
    assert response.headers.get("Permissions-Policy") is not None
    csp = response.headers.get("Content-Security-Policy")
    assert csp is not None
    assert "default-src 'none'" in csp
    assert "frame-ancestors 'none'" in csp
    assert "base-uri 'none'" in csp
    assert "form-action 'none'" in csp


@pytest.mark.asyncio
async def test_cors_and_security_headers_on_allowed_and_disallowed_origins():
    """Allowed origin receives CORS + security headers; disallowed origin gets no ACAO."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Allowed origin GET /health
        allowed_resp = await client.get(
            "/health",
            headers={"Origin": "http://localhost:5173"},
        )
        assert allowed_resp.status_code == 200
        assert allowed_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        assert allowed_resp.headers.get("X-Request-ID") is not None
        _assert_security_headers(allowed_resp)

        # 2. Disallowed origin GET /health -> no Access-Control-Allow-Origin, security headers set
        disallowed_resp = await client.get(
            "/health",
            headers={"Origin": "https://evil.untrusted.example"},
        )
        assert disallowed_resp.status_code == 200
        assert "Access-Control-Allow-Origin" not in disallowed_resp.headers
        assert disallowed_resp.headers.get("X-Request-ID") is not None
        _assert_security_headers(disallowed_resp)

        # 3. Disallowed preflight OPTIONS -> rejected 400 with security headers
        preflight_bad = await client.options(
            "/api/v1/auth/login",
            headers={
                "Origin": "https://evil.untrusted.example",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert preflight_bad.status_code == 400
        assert "Access-Control-Allow-Origin" not in preflight_bad.headers
        _assert_security_headers(preflight_bad)


@pytest.mark.asyncio
async def test_cors_and_security_headers_on_oversized_413_responses():
    """Allowed origins receive CORS headers and security headers on both declared and
    streamed HTTP 413 responses; disallowed origins do not receive ACAO.
    """
    settings = get_settings()
    max_size = settings.MAX_REQUEST_BODY_BYTES
    transport = ASGITransport(app=app)

    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Declared Content-Length > limit from allowed origin
        resp_allowed_cl = await client.post(
            "/api/v1/auth/login",
            content=b"small",
            headers={
                "Origin": "http://localhost:5173",
                "Content-Type": "application/json",
                "Content-Length": str(max_size + 500),
            },
        )
        assert resp_allowed_cl.status_code == 413
        assert resp_allowed_cl.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        assert resp_allowed_cl.headers.get("X-Request-ID") is not None
        _assert_security_headers(resp_allowed_cl)

        # Streamed/chunked oversized body without Content-Length from allowed origin
        async def chunked_gen():
            yield b"a" * (max_size // 2 + 128)
            yield b"b" * (max_size // 2 + 128)

        resp_allowed_stream = await client.post(
            "/api/v1/auth/login",
            content=chunked_gen(),
            headers={
                "Origin": "http://127.0.0.1:5173",
                "Content-Type": "application/json",
            },
        )
        assert resp_allowed_stream.status_code == 413
        assert (
            resp_allowed_stream.headers.get("Access-Control-Allow-Origin")
            == "http://127.0.0.1:5173"
        )
        _assert_security_headers(resp_allowed_stream)

        # Disallowed origin oversized 413 -> no ACAO, security headers still enforced
        resp_bad_origin = await client.post(
            "/api/v1/auth/login",
            content=b"small",
            headers={
                "Origin": "https://attacker.example",
                "Content-Type": "application/json",
                "Content-Length": str(max_size + 500),
            },
        )
        assert resp_bad_origin.status_code == 413
        assert "Access-Control-Allow-Origin" not in resp_bad_origin.headers
        _assert_security_headers(resp_bad_origin)


@pytest.mark.asyncio
async def test_security_headers_and_cors_on_auth_validation_not_found_and_500_errors():
    """All error classes (400 malformed length, 401, 404, 422, 500) emit security headers,
    X-Request-ID, appropriate CORS headers, and never leak internal details.
    """
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        allowed_headers = {"Origin": "http://localhost:5173"}

        # 400 malformed Content-Length
        bad_len_resp = await client.post(
            "/api/v1/auth/login",
            content=b"{}",
            headers={**allowed_headers, "Content-Length": "-10"},
        )
        assert bad_len_resp.status_code == 400
        assert bad_len_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        _assert_security_headers(bad_len_resp)

        # 401 unauthenticated with malformed JWT -> no PyJWT exception string leak
        unauth_resp = await client.get(
            "/api/v1/auth/me",
            headers={**allowed_headers, "Authorization": "Bearer not.a.jwt"},
        )
        assert unauth_resp.status_code == 401
        assert unauth_resp.json()["detail"] == "Invalid or expired authentication token"
        assert unauth_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        _assert_security_headers(unauth_resp)

        # 422 validation error
        val_resp = await client.post(
            "/api/v1/auth/login",
            json={"email": "not-an-email"},
            headers=allowed_headers,
        )
        assert val_resp.status_code == 422
        assert val_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        _assert_security_headers(val_resp)

        # 404 not found
        nf_resp = await client.get(
            "/api/v1/services/00000000-0000-0000-0000-000000000000/queue-status",
            headers=allowed_headers,
        )
        assert nf_resp.status_code == 404
        assert nf_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        _assert_security_headers(nf_resp)

        # 500 internal error -> sanitized response, CORS + security headers + X-Request-ID present
        from unittest.mock import patch

        with patch(
            "app.api.v1.endpoints.services.EstimationService.get_service_queue_status",
            side_effect=RuntimeError("SELECT * FROM secret_table postgresql://u:pw@db/x"),
        ):
            err_resp = await client.get(
                "/api/v1/services/00000000-0000-0000-0000-000000000000/queue-status",
                headers=allowed_headers,
            )
        assert err_resp.status_code == 500
        assert err_resp.json()["detail"] == (
            "An internal server error occurred. Please try again later."
        )
        assert "secret_table" not in err_resp.text
        assert "postgresql://" not in err_resp.text
        assert err_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
        assert err_resp.headers.get("X-Request-ID") is not None
        _assert_security_headers(err_resp)


@pytest.mark.asyncio
async def test_malicious_request_id_is_rejected_and_replaced():
    """Overly long or control-character X-Request-ID values are never echoed back."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Valid X-Request-ID is preserved
        valid_resp = await client.get("/health", headers={"X-Request-ID": "req-abc_123.xyz"})
        assert valid_resp.headers.get("X-Request-ID") == "req-abc_123.xyz"

        # Invalid characters (whitespace/injection) replaced with generated hex UUID
        bad_resp = await client.get("/health", headers={"X-Request-ID": "bad id; injected=true"})
        returned_id = bad_resp.headers.get("X-Request-ID")
        assert returned_id is not None
        assert returned_id != "bad id; injected=true"
        assert len(returned_id) == 32
