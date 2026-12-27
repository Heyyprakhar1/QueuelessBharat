"""Tests verifying HTTP security defense headers, CSP, and conditional HSTS behavior."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.main import app


@pytest.mark.asyncio
async def test_standard_security_headers_present():
    """All responses must include standard defense-in-depth security headers."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health")
        assert response.status_code == 200

        # Mandatory defense headers
        assert response.headers.get("X-Content-Type-Options") == "nosniff"
        assert response.headers.get("X-Frame-Options") == "DENY"
        assert response.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
        assert response.headers.get("X-XSS-Protection") == "0"

        # Content-Security-Policy verification (strict JSON API policy)
        csp = response.headers.get("Content-Security-Policy")
        assert csp is not None
        assert "default-src 'none'" in csp
        assert "frame-ancestors 'none'" in csp
        assert "base-uri 'none'" in csp
        assert "form-action 'none'" in csp


@pytest.mark.asyncio
async def test_hsts_absent_in_development_http(monkeypatch):
    """HSTS must NOT be emitted over plain HTTP or in development environment."""
    settings = get_settings()
    monkeypatch.setattr(settings, "ENABLE_HSTS", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/health")
        assert "Strict-Transport-Security" not in response.headers


@pytest.mark.asyncio
async def test_hsts_emitted_when_explicitly_enabled(monkeypatch):
    """ENABLE_HSTS only emits HSTS over verified HTTPS, never over unverified plain HTTP."""
    settings = get_settings()
    monkeypatch.setattr(settings, "ENABLE_HSTS", True)
    monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", False)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http_client:
        plain_resp = await http_client.get("/health")
        assert "Strict-Transport-Security" not in plain_resp.headers
        spoof_resp = await http_client.get("/health", headers={"X-Forwarded-Proto": "https"})
        assert "Strict-Transport-Security" not in spoof_resp.headers

    async with AsyncClient(transport=transport, base_url="https://test") as https_client:
        response = await https_client.get("/health")
        hsts = response.headers.get("Strict-Transport-Security")
        assert hsts is not None
        assert "max-age=31536000" in hsts
        assert "includeSubDomains" in hsts


@pytest.mark.asyncio
async def test_hsts_emitted_in_production_https(monkeypatch):
    """HSTS is emitted when environment is production and request is over HTTPS."""
    settings = get_settings()
    monkeypatch.setattr(settings, "ENABLE_HSTS", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://test") as client:
        response = await client.get("/health")
        hsts = response.headers.get("Strict-Transport-Security")
        assert hsts is not None
        assert "max-age=31536000" in hsts


@pytest.mark.asyncio
async def test_hsts_behind_trusted_vs_untrusted_proxy_forwarded_proto(monkeypatch):
    """X-Forwarded-Proto: https triggers HSTS only when from an explicitly trusted proxy."""
    settings = get_settings()
    monkeypatch.setattr(settings, "ENABLE_HSTS", False)
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "TRUST_PROXY_HEADERS", True)
    monkeypatch.setattr(settings, "TRUSTED_PROXIES", ["10.0.0.1"])

    untrusted_transport = ASGITransport(app=app, client=("198.51.100.5", 1234))
    async with AsyncClient(transport=untrusted_transport, base_url="http://test") as client:
        untrusted_resp = await client.get("/health", headers={"X-Forwarded-Proto": "https"})
        assert "Strict-Transport-Security" not in untrusted_resp.headers

    trusted_transport = ASGITransport(app=app, client=("10.0.0.1", 1234))
    async with AsyncClient(transport=trusted_transport, base_url="http://test") as client:
        trusted_resp = await client.get("/health", headers={"X-Forwarded-Proto": "https"})
        hsts = trusted_resp.headers.get("Strict-Transport-Security") or ""
        assert "max-age=31536000" in hsts
        assert "includeSubDomains" in hsts
