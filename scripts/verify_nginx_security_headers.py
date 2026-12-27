#!/usr/bin/env python3
"""Automated Nginx + SPA + API security-header ownership regression verifier (PT-F01/PT-F02).

Verifies against a running Nginx reverse proxy serving the built frontend bundle:
- Exactly one strict JSON API CSP and single security headers on proxied /api/ & /health.
- No duplicate/conflicting SPA CSP leaked onto API responses.
- No HSTS emitted on plain HTTP even when client spoofs X-Forwarded-Proto: https.
- Security headers preserved on /, /assets/*.js, /assets/missing.js (404), and /healthz.
- Nginx-generated 413 payloads retain strict JSON API CSP and no-store.
- Server header hides version disclosure.
"""

from __future__ import annotations

import http.client
import re
import sys
from urllib.parse import urlparse


def request(
    base_url: str,
    method: str,
    path: str,
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
) -> tuple[int, list[tuple[str, str]], bytes]:
    parsed = urlparse(base_url)
    conn = http.client.HTTPConnection(parsed.hostname or "127.0.0.1", parsed.port or 80, timeout=10)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        resp = conn.getresponse()
        raw_headers = [(k.lower(), v) for k, v in resp.getheaders()]
        data = resp.read()
        return resp.status, raw_headers, data
    finally:
        conn.close()


def get_all(headers: list[tuple[str, str]], name: str) -> list[str]:
    target = name.lower()
    return [v for k, v in headers if k == target]


def assert_single_header(
    headers: list[tuple[str, str]], name: str, expected_substr: str, route: str
) -> None:
    vals = get_all(headers, name)
    assert len(vals) == 1, f"{route}: expected 1 {name} header, got {len(vals)}: {vals}"
    assert expected_substr in vals[0], (
        f"{route}: {name}={vals[0]!r} missing {expected_substr!r}"
    )


def assert_no_hsts(headers: list[tuple[str, str]], route: str) -> None:
    vals = get_all(headers, "strict-transport-security")
    assert not vals or all(v == "" for v in vals), (
        f"{route}: unexpected HSTS on plain HTTP: {vals}"
    )


def assert_no_server_version(headers: list[tuple[str, str]], route: str) -> None:
    for v in get_all(headers, "server"):
        assert "/" not in v and "uvicorn" not in v.lower(), (
            f"{route}: server version disclosed: {v!r}"
        )


def main() -> int:
    base_url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:18080"
    spoof = {"X-Forwarded-Proto": "https"}

    # 1. SPA root /
    status, hdrs, body = request(base_url, "GET", "/", headers=spoof)
    assert status == 200, f"/: expected 200, got {status}"
    assert_single_header(hdrs, "content-security-policy", "default-src 'self'", "/")
    assert "fonts.googleapis.com" not in get_all(hdrs, "content-security-policy")[0]
    assert "fonts.gstatic.com" not in get_all(hdrs, "content-security-policy")[0]
    assert_single_header(hdrs, "x-frame-options", "DENY", "/")
    assert_single_header(hdrs, "x-content-type-options", "nosniff", "/")
    assert_single_header(hdrs, "referrer-policy", "strict-origin-when-cross-origin", "/")
    assert_single_header(hdrs, "permissions-policy", "geolocation=()", "/")
    assert_single_header(hdrs, "cache-control", "no-cache", "/")
    assert_no_hsts(hdrs, "/")
    assert_no_server_version(hdrs, "/")

    # 2. Built static JS asset (immutable cache + security headers)
    m = re.search(rb'src="(/assets/[^"]+\.js)"', body)
    assert m, "Could not locate built JS asset reference in /"
    js_path = m.group(1).decode("utf-8")
    status, hdrs, _ = request(base_url, "GET", js_path, headers=spoof)
    assert status == 200, f"{js_path}: expected 200, got {status}"
    assert_single_header(hdrs, "content-security-policy", "default-src 'self'", js_path)
    assert_single_header(hdrs, "x-frame-options", "DENY", js_path)
    assert_single_header(hdrs, "x-content-type-options", "nosniff", js_path)
    assert_single_header(hdrs, "cache-control", "immutable", js_path)
    assert_no_hsts(hdrs, js_path)

    # 3. Missing static asset (Nginx-generated 404 keeps security headers)
    status, hdrs, _ = request(base_url, "GET", "/assets/nonexistent-security-check.js", headers=spoof)
    assert status == 404, f"missing asset: expected 404, got {status}"
    assert_single_header(hdrs, "content-security-policy", "default-src 'self'", "missing-asset")
    assert_single_header(hdrs, "x-frame-options", "DENY", "missing-asset")
    assert_single_header(hdrs, "x-content-type-options", "nosniff", "missing-asset")
    assert_no_hsts(hdrs, "missing-asset")

    # 4. Container /healthz
    status, hdrs, _ = request(base_url, "GET", "/healthz", headers=spoof)
    assert status == 200, f"/healthz: expected 200, got {status}"
    assert_single_header(hdrs, "content-security-policy", "default-src 'self'", "/healthz")
    assert_single_header(hdrs, "x-frame-options", "DENY", "/healthz")
    assert_single_header(hdrs, "x-content-type-options", "nosniff", "/healthz")
    assert_no_hsts(hdrs, "/healthz")

    # 5. Proxied API endpoints (/api/v1/health, /api/v1/auth/csrf, /api/v1/display/board error, /health)
    for route, req_hdrs, expected_codes, require_no_store in [
        ("/api/v1/health", spoof, {200}, False),
        ("/health", spoof, {200}, False),
        ("/api/v1/auth/csrf", spoof, {200}, True),
        ("/api/v1/display/board", {**spoof, "X-Display-Token": "invalid"}, {401}, True),
    ]:
        status, hdrs, _ = request(base_url, "GET", route, headers=req_hdrs)
        assert status in expected_codes, f"{route}: expected {expected_codes}, got {status}"
        assert_single_header(hdrs, "content-security-policy", "default-src 'none'", route)
        assert_single_header(hdrs, "x-frame-options", "DENY", route)
        assert_single_header(hdrs, "x-content-type-options", "nosniff", route)
        assert_single_header(hdrs, "referrer-policy", "strict-origin-when-cross-origin", route)
        assert_single_header(hdrs, "permissions-policy", "geolocation=()", route)
        assert_no_hsts(hdrs, route)
        assert_no_server_version(hdrs, route)
        if require_no_store:
            assert_single_header(hdrs, "cache-control", "no-store", route)

    # 6. Nginx-generated 413 on oversized >1MB API body
    status, hdrs, _ = request(
        base_url,
        "POST",
        "/api/v1/auth/login",
        headers={**spoof, "Content-Type": "application/json"},
        body=b'{"x":"' + b"A" * (1100 * 1024) + b'"}',
    )
    assert status == 413, f"oversized POST: expected 413, got {status}"
    assert_single_header(hdrs, "content-security-policy", "default-src 'none'", "api-413")
    assert_single_header(hdrs, "x-content-type-options", "nosniff", "api-413")
    assert_single_header(hdrs, "x-frame-options", "DENY", "api-413")
    assert_single_header(hdrs, "cache-control", "no-store", "api-413")
    assert_no_hsts(hdrs, "api-413")

    # 7. API routing precedence over static-asset regex (paths ending with .js/.png)
    for ext_route in ["/api/v1/nonexistent-check.js", "/api/v1/nonexistent-check.png"]:
        status, hdrs, _ = request(base_url, "GET", ext_route, headers=spoof)
        assert status == 404, f"{ext_route}: expected FastAPI 404, got {status}"
        assert_single_header(hdrs, "content-security-policy", "default-src 'none'", ext_route)
        assert_single_header(hdrs, "content-type", "application/json", ext_route)
        assert_no_hsts(hdrs, ext_route)

    print("NGINX_SECURITY_HEADERS_OK (all route classes, ^~ /api/ precedence, anti-duplication, spoofed-XFP HSTS, 413, no-store)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
