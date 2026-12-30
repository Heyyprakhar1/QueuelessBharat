"""Tests for health and readiness check endpoints."""

from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.schemas.health import HealthResponse


@pytest.mark.asyncio
async def test_health_check_healthy(client: httpx.AsyncClient) -> None:
    """Verifies that health check returns 200 OK when the database is healthy."""
    with patch(
        "app.api.v1.endpoints.health.check_db_connectivity",
        new_callable=AsyncMock,
    ) as mock_db:
        mock_db.return_value = True

        response = await client.get("/api/v1/health")
        assert response.status_code == 200

        data = response.json()
        validated = HealthResponse(**data)
        assert validated.status == "ok"
        assert validated.database == "connected"
        assert validated.environment in {"development", "test", "staging", "production"}


@pytest.mark.asyncio
async def test_health_check_degraded(client: httpx.AsyncClient) -> None:
    """Verifies that health check returns 503 when the database is disconnected."""
    with patch(
        "app.api.v1.endpoints.health.check_db_connectivity",
        new_callable=AsyncMock,
    ) as mock_db:
        mock_db.return_value = False

        response = await client.get("/api/v1/health")
        assert response.status_code == 503

        data = response.json()
        validated = HealthResponse(**data)
        assert validated.status == "degraded"
        assert validated.database == "disconnected"


@pytest.mark.asyncio
async def test_root_health_route(client: httpx.AsyncClient) -> None:
    """Verifies that top-level /health route behaves identically for load balancer probes."""
    with patch(
        "app.api.v1.endpoints.health.check_db_connectivity",
        new_callable=AsyncMock,
    ) as mock_db:
        mock_db.return_value = True

        response = await client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ok"


@pytest.mark.asyncio
async def test_root_info_route(client: httpx.AsyncClient) -> None:
    """Verifies that top-level / route returns metadata."""
    response = await client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert "service" in data
    assert "docs_url" in data


@pytest.mark.asyncio
async def test_check_db_connectivity_bounded_timeout_and_recovery() -> None:
    """Verifies check_db_connectivity times out fast on stalls, closes cleanly, and recovers."""
    import asyncio
    import time

    from app.db.session import check_db_connectivity

    entered = 0
    exited = 0
    mode = "stall"

    class _FakeResult:
        def scalar(self) -> int:
            return 1

    class _FakeConn:
        async def execute(self, _stmt: object) -> _FakeResult:
            if mode == "stall":
                await asyncio.sleep(5.0)
            if mode == "error":
                raise RuntimeError("connection refused")
            return _FakeResult()

    class _FakeConnectCtx:
        async def __aenter__(self) -> _FakeConn:
            nonlocal entered
            entered += 1
            return _FakeConn()

        async def __aexit__(self, *_args: object) -> bool:
            nonlocal exited
            exited += 1
            return False

    class _FakeEngine:
        def connect(self) -> _FakeConnectCtx:
            return _FakeConnectCtx()

    with patch("app.db.session.engine", _FakeEngine()):
        # 1. Stall triggers bounded TimeoutError -> False, connection exited cleanly
        t0 = time.monotonic()
        assert await check_db_connectivity(timeout_seconds=0.1) is False
        elapsed = time.monotonic() - t0
        assert elapsed < 1.0
        assert entered == 1
        assert exited == 1

        # 2. Error returns False cleanly
        mode = "error"
        assert await check_db_connectivity(timeout_seconds=0.2) is False
        assert entered == 2
        assert exited == 2

        # 3. Recovery returns True immediately
        mode = "ok"
        assert await check_db_connectivity(timeout_seconds=0.5) is True
        assert entered == 3
        assert exited == 3


@pytest.mark.asyncio
async def test_health_check_timeout_config_validation() -> None:
    """Verifies DB_HEALTHCHECK_TIMEOUT_SECONDS rejects unsafe out-of-range values."""
    from pydantic import ValidationError

    from app.core.config import Settings

    with pytest.raises(ValidationError):
        Settings(DB_HEALTHCHECK_TIMEOUT_SECONDS=0.05)
    with pytest.raises(ValidationError):
        Settings(DB_HEALTHCHECK_TIMEOUT_SECONDS=60.0)
    assert Settings(DB_HEALTHCHECK_TIMEOUT_SECONDS=2.5).DB_HEALTHCHECK_TIMEOUT_SECONDS == 2.5
