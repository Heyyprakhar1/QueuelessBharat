"""Health and readiness endpoint."""

from fastapi import APIRouter, status
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.db.schema_check import check_schema_compatibility
from app.db.session import check_db_connectivity
from app.schemas.health import HealthResponse, LivenessResponse

router = APIRouter()
settings = get_settings()


@router.get(
    "/health/live",
    response_model=LivenessResponse,
    summary="Liveness Check",
    description="Reports process liveness without querying external dependencies.",
)
async def check_liveness() -> JSONResponse:
    """Fast liveness check for orchestrators and restart loops."""
    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content=LivenessResponse(status="ok").model_dump(),
    )


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Health & Readiness Check",
    description="Reports service readiness, database connectivity, and schema compatibility.",
)
@router.get(
    "/health/ready",
    response_model=HealthResponse,
    summary="Readiness Check",
    description="Reports database connectivity and schema compatibility without internal details.",
)
async def check_health() -> JSONResponse:
    """Verifies database connectivity and Alembic schema readiness."""
    db_connected = await check_db_connectivity()

    if not db_connected:
        response_payload = HealthResponse(
            status="degraded",
            database="disconnected",
            environment=settings.ENVIRONMENT,
            schema_status="unknown",
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=response_payload.model_dump(),
        )

    schema_result = await check_schema_compatibility()
    if schema_result.is_compatible:
        schema_label = "ready"
        health_status = "ok"
        http_status = status.HTTP_200_OK
    elif schema_result.status == "unavailable":
        schema_label = "unknown"
        health_status = "degraded"
        http_status = status.HTTP_503_SERVICE_UNAVAILABLE
    else:
        schema_label = "incompatible"
        health_status = "degraded"
        http_status = status.HTTP_503_SERVICE_UNAVAILABLE

    response_payload = HealthResponse(
        status=health_status,
        database="connected",
        environment=settings.ENVIRONMENT,
        schema_status=schema_label,
    )

    return JSONResponse(
        status_code=http_status,
        content=response_payload.model_dump(),
    )
