"""Location schemas and validation models."""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.domain.enums import (
    DataProvenance,
    FacilityOwnership,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    VerificationStatus,
)


class LocationCreate(BaseModel):
    """Payload to register a new physical location."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=255)
    category: LocationCategory
    address: str = Field(..., min_length=1)
    city: str = Field(..., min_length=1, max_length=100)
    state: str = Field(..., min_length=1, max_length=100)
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=50)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0, allow_inf_nan=False)
    status: LocationStatus = LocationStatus.ACTIVE
    ownership_type: FacilityOwnership = FacilityOwnership.UNKNOWN
    data_provenance: DataProvenance = DataProvenance.UNVERIFIED


class LocationResponse(BaseModel):
    """Representation of a location entity (backward-compatible with legacy callers)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slug: str = ""
    name: str
    category: str
    address: str
    city: str
    city_code: str = ""
    state: str
    state_code: str = ""
    timezone: str
    latitude: float | None
    longitude: float | None
    status: str
    ownership_type: str = FacilityOwnership.UNKNOWN
    verification_status: str = VerificationStatus.UNVERIFIED
    partnership_status: str = PartnershipStatus.UNPARTNERED
    publication_status: str = PublicationStatus.DRAFT
    data_provenance: str = DataProvenance.UNVERIFIED
    is_archived: bool = False
    created_at: datetime
    updated_at: datetime
