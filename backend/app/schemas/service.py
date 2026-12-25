"""Service schemas and validation models."""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.domain.enums import (
    DataProvenance,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    VerificationStatus,
)


class ServiceCreate(BaseModel):
    """Payload to register a new service queue under a location."""

    model_config = ConfigDict(str_strip_whitespace=True)

    location_id: uuid.UUID
    name: str = Field(..., min_length=1, max_length=255)
    description: str | None = None
    status: ServiceStatus = ServiceStatus.ACTIVE
    token_prefix: str | None = Field(default=None, min_length=1, max_length=16)
    data_provenance: DataProvenance | None = None


class ServiceResponse(BaseModel):
    """Representation of a service entity (backward-compatible with legacy callers)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    location_id: uuid.UUID
    name: str
    description: str | None
    status: str
    token_prefix: str | None = None
    publication_status: str = PublicationStatus.DRAFT
    data_provenance: str = DataProvenance.UNVERIFIED
    verification_status: str = VerificationStatus.UNVERIFIED
    availability_status: str = ServiceAvailabilityStatus.UNKNOWN
    is_archived: bool = False
    created_at: datetime
    updated_at: datetime
