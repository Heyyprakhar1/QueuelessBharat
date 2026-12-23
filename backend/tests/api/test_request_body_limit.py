"""Integration tests verifying application-level request body size limits (HTTP 413),
pre-execution truncation side-effect prevention, framing safety, and single response emission.
"""

import json
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.models import User
from app.main import RequestBodyLimitMiddleware, app


async def _run_raw_asgi(
    asgi_app: Any,
    *,
    method: str = "POST",
    path: str = "/api/v1/auth/register",
    headers: list[tuple[bytes, bytes]] | None = None,
    messages: list[dict[str, Any]],
) -> tuple[int, dict[str, str], bytes, list[dict[str, Any]]]:
    """Invokes an ASGI application directly with deterministic receive frames."""
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers or [(b"content-type", b"application/json")],
        "client": ("198.51.100.10", 54321),
        "server": ("testserver", 80),
    }
    queue = list(messages)

    async def receive() -> dict[str, Any]:
        if queue:
            return queue.pop(0)
        return {"type": "http.disconnect"}

    sent: list[dict[str, Any]] = []

    async def send(message: dict[str, Any]) -> None:
        sent.append(message)

    await asgi_app(scope, receive, send)

    starts = [m for m in sent if m["type"] == "http.response.start"]
    assert len(starts) == 1, f"Expected exactly 1 response start, saw {len(starts)}: {sent}"
    resp_headers = {
        k.decode("latin1").lower(): v.decode("latin1") for k, v in starts[0].get("headers", [])
    }
    body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
    return starts[0]["status"], resp_headers, body, sent


@pytest.mark.asyncio
async def test_oversized_content_length_rejected_with_413_without_handler_execution(
    db_session: AsyncSession,
):
    """Oversized declared Content-Length requests return 413 and never invoke mutation handlers."""
    settings = get_settings()
    max_size = settings.MAX_REQUEST_BODY_BYTES

    handler_calls = 0

    async def spy_app(scope: Any, receive: Any, send: Any) -> None:
        nonlocal handler_calls
        handler_calls += 1

    guarded_spy = RequestBodyLimitMiddleware(spy_app, max_body_size=1024)
    status_code, _, body, _ = await _run_raw_asgi(
        guarded_spy,
        headers=[
            (b"content-type", b"application/json"),
            (b"content-length", str(2048).encode("ascii")),
        ],
        messages=[
            {
                "type": "http.request",
                "body": json.dumps(
                    {
                        "email": "cl.oversized@example.com",
                        "password": "Password123!",
                        "full_name": "Should Never Run",
                    }
                ).encode("utf-8"),
                "more_body": False,
            }
        ],
    )
    assert status_code == 413
    assert handler_calls == 0

    # End-to-end against real FastAPI app with CORS/Security/Logging middleware
    transport = ASGITransport(app=app)
    valid_payload = json.dumps(
        {
            "email": "cl.oversized.db@example.com",
            "password": "Password123!",
            "full_name": "Declared Oversized",
        }
    ).encode("utf-8")
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/v1/auth/register",
            content=valid_payload,
            headers={
                "Origin": "http://localhost:5173",
                "Content-Type": "application/json",
                "Content-Length": str(max_size + 1000),
            },
        )
    assert response.status_code == 413
    assert response.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
    assert response.headers.get("X-Request-ID") is not None
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert "Request body exceeds maximum allowed size" in response.json()["detail"]

    user_row = await db_session.scalar(
        select(User).where(User.email == "cl.oversized.db@example.com")
    )
    assert user_row is None


@pytest.mark.asyncio
async def test_oversized_streamed_body_cannot_reach_mutation_handler(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """Oversized chunked streams return 413 and never invoke downstream mutation handlers."""
    settings = get_settings()
    monkeypatch.setattr(settings, "MAX_REQUEST_BODY_BYTES", 1024)

    handler_calls = 0

    async def spy_app(scope: Any, receive: Any, send: Any) -> None:
        nonlocal handler_calls
        handler_calls += 1

    guarded_spy = RequestBodyLimitMiddleware(spy_app, max_body_size=1024)
    status_code, _, _, _ = await _run_raw_asgi(
        guarded_spy,
        headers=[
            (b"content-type", b"application/json"),
            (b"transfer-encoding", b"chunked"),
        ],
        messages=[
            {"type": "http.request", "body": b"a" * 600, "more_body": True},
            {"type": "http.request", "body": b"b" * 600, "more_body": False},
        ],
    )
    assert status_code == 413
    assert handler_calls == 0

    async def oversized_stream():
        yield b'{"email": "stream.oversized@example.com", '
        yield b'"password": "Password123!", "full_name": "'
        yield b"x" * 1200 + b'"}'

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/v1/auth/register",
            content=oversized_stream(),
            headers={
                "Origin": "http://localhost:5173",
                "Content-Type": "application/json",
            },
        )
    assert response.status_code == 413
    assert response.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Request-ID") is not None

    user_row = await db_session.scalar(
        select(User).where(User.email == "stream.oversized@example.com")
    )
    assert user_row is None


@pytest.mark.asyncio
async def test_valid_json_prefix_followed_by_oversized_chunk_has_zero_db_side_effects(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """A complete valid JSON object in chunk 1 followed by an oversized chunk 2 must never
    allow FastAPI to parse the truncated prefix or persist database rows before returning 413.
    """
    settings = get_settings()
    monkeypatch.setattr(settings, "MAX_REQUEST_BODY_BYTES", 1024)

    valid_json_prefix = json.dumps(
        {
            "email": "trunc.prefix.exploit@example.com",
            "password": "StrongPassword123!",
            "full_name": "Prefix Exploit",
        }
    ).encode("utf-8")
    assert len(valid_json_prefix) < 1024

    status_code, headers, body, _ = await _run_raw_asgi(
        app,
        method="POST",
        path="/api/v1/auth/register",
        headers=[
            (b"origin", b"http://localhost:5173"),
            (b"content-type", b"application/json"),
            (b"transfer-encoding", b"chunked"),
        ],
        messages=[
            {"type": "http.request", "body": valid_json_prefix, "more_body": True},
            {"type": "http.request", "body": b" " * 1500, "more_body": False},
        ],
    )
    assert status_code == 413
    assert headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert headers.get("x-content-type-options") == "nosniff"
    assert "x-request-id" in headers
    assert "Request body exceeds maximum allowed size" in json.loads(body)["detail"]

    persisted_user = await db_session.scalar(
        select(User).where(User.email == "trunc.prefix.exploit@example.com")
    )
    assert persisted_user is None


@pytest.mark.asyncio
async def test_request_exactly_at_configured_limit_succeeds(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    """Chunked and single-frame payloads at exactly MAX_REQUEST_BODY_BYTES succeed cleanly;
    one byte over fails with 413 and zero DB writes.
    """
    settings = get_settings()
    monkeypatch.setattr(settings, "MAX_REQUEST_BODY_BYTES", 1024)

    base_payload = json.dumps(
        {
            "email": "exact.limit@example.com",
            "password": "ExactLimitPassword1!",
            "full_name": "Exact Limit User",
        }
    ).encode("utf-8")
    padded_exact = base_payload + b" " * (1024 - len(base_payload))
    assert len(padded_exact) == 1024

    async def exact_chunks():
        yield padded_exact[:512]
        yield padded_exact[512:]

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        ok_resp = await client.post(
            "/api/v1/auth/register",
            content=exact_chunks(),
            headers={"Content-Type": "application/json"},
        )
        assert ok_resp.status_code == 201

        one_byte_over_payload = json.dumps(
            {
                "email": "over.by.one@example.com",
                "password": "OverByOnePassword1!",
                "full_name": "Over By One",
            }
        ).encode("utf-8")
        one_byte_over = one_byte_over_payload + b" " * (1025 - len(one_byte_over_payload))
        assert len(one_byte_over) == 1025

        over_resp = await client.post(
            "/api/v1/auth/register",
            content=one_byte_over,
            headers={"Content-Type": "application/json"},
        )
        assert over_resp.status_code == 413

    assert await db_session.scalar(select(User).where(User.email == "exact.limit@example.com"))
    assert (
        await db_session.scalar(select(User).where(User.email == "over.by.one@example.com")) is None
    )


@pytest.mark.asyncio
async def test_disconnected_and_malformed_streams_fail_safely_with_single_response(
    db_session: AsyncSession,
):
    """Disconnected streams, malformed ASGI chunks, conflicting framing headers, and
    broken async generators fail closed without calling handlers or emitting multiple responses.
    """
    valid_prefix = json.dumps(
        {
            "email": "disconnected.stream@example.com",
            "password": "StreamPassword123!",
            "full_name": "Disconnected",
        }
    ).encode("utf-8")

    # 1. Mid-body http.disconnect emits a single 400 response with security headers & no DB write
    status_disc, hdrs_disc, _, _ = await _run_raw_asgi(
        app,
        method="POST",
        path="/api/v1/auth/register",
        headers=[
            (b"origin", b"http://localhost:5173"),
            (b"content-type", b"application/json"),
            (b"transfer-encoding", b"chunked"),
        ],
        messages=[
            {"type": "http.request", "body": valid_prefix, "more_body": True},
            {"type": "http.disconnect"},
        ],
    )
    assert status_disc == 400
    assert hdrs_disc.get("access-control-allow-origin") == "http://localhost:5173"
    assert hdrs_disc.get("x-content-type-options") == "nosniff"
    assert "x-request-id" in hdrs_disc

    # 2. Malformed chunk type emits single 400 and never executes app
    status_bad_chunk, hdrs_bad_chunk, _, _ = await _run_raw_asgi(
        app,
        method="POST",
        path="/api/v1/auth/register",
        headers=[
            (b"origin", b"http://localhost:5173"),
            (b"content-type", b"application/json"),
        ],
        messages=[{"type": "http.request", "body": 12345, "more_body": False}],
    )
    assert status_bad_chunk == 400
    assert hdrs_bad_chunk.get("x-content-type-options") == "nosniff"

    # 3. Conflicting Content-Length and Transfer-Encoding rejected cleanly before handler execution
    status_smuggle, hdrs_smuggle, _, _ = await _run_raw_asgi(
        app,
        method="POST",
        path="/api/v1/auth/register",
        headers=[
            (b"origin", b"http://localhost:5173"),
            (b"content-type", b"application/json"),
            (b"content-length", b"100"),
            (b"transfer-encoding", b"chunked"),
        ],
        messages=[{"type": "http.request", "body": valid_prefix, "more_body": False}],
    )
    assert status_smuggle == 400
    assert hdrs_smuggle.get("access-control-allow-origin") == "http://localhost:5173"

    # 4. Broken async generator mid-stream fails cleanly with single 400 response & no DB write
    async def broken_generator():
        yield valid_prefix
        raise RuntimeError("client stream reset")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        broken_resp = await client.post(
            "/api/v1/auth/register",
            content=broken_generator(),
            headers={
                "Origin": "http://localhost:5173",
                "Content-Type": "application/json",
            },
        )
    assert broken_resp.status_code == 400
    assert broken_resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"
    assert broken_resp.headers.get("X-Content-Type-Options") == "nosniff"

    assert (
        await db_session.scalar(select(User).where(User.email == "disconnected.stream@example.com"))
        is None
    )
