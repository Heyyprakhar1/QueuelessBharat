"""Health and readiness check response schemas."""

from pydantic import BaseModel, ConfigDict


class HealthResponse(BaseModel):
    """Minimal health contract without exposing internal infrastructure details."""

    model_config = ConfigDict(frozen=True)

    status: str
    database: str
    environment: str
    schema_status: str | None = None


class LivenessResponse(BaseModel):
    """Minimal liveness probe response (no database dependency)."""

    model_config = ConfigDict(frozen=True)

    status: str
