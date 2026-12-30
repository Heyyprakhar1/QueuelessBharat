"""Civic Directory public and administrative schemas."""

import re
import uuid
from datetime import datetime
from typing import Any
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.enums import (
    DataProvenance,
    FacilityOwnership,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    VerificationStatus,
)

_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def slugify_identifier(value: str, fallback: str = "item") -> str:
    """Normalizes free text into a deterministic URL-safe lowercase slug."""
    cleaned = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return cleaned or fallback


def _validate_http_url(v: str | None) -> str | None:
    if v is None:
        return None
    cleaned = v.strip()
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("URL must start with http:// or https:// and include a valid host.")
    return cleaned


def _validate_slug(v: str | None) -> str | None:
    if v is None:
        return None
    cleaned = v.strip().lower()
    if not cleaned:
        return None
    if not _SLUG_RE.match(cleaned):
        raise ValueError(
            "Slug must contain only lowercase letters, digits, and single hyphen separators."
        )
    return cleaned


class PaginatedResponse[T](BaseModel):
    """Consistent pagination envelope for directory listing endpoints."""

    items: list[T]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1, le=100)
    offset: int = Field(..., ge=0)


class DirectoryCitySummary(BaseModel):
    """Public summary of a city with eligible published directory facilities."""

    city: str
    city_code: str
    state: str
    state_code: str
    facility_count: int = Field(..., ge=0)


class DirectoryFacilityPublic(BaseModel):
    """Public-facing civic directory facility representation.

    Excludes internal verification evidence, audit details, and verified_by_user_id.
    """

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slug: str
    name: str
    category: str
    address: str
    city: str
    city_code: str
    state: str
    state_code: str
    timezone: str
    latitude: float | None = None
    longitude: float | None = None
    status: str
    ownership_type: str
    verification_status: str
    partnership_status: str
    data_provenance: str
    is_simulated: bool
    is_verified_partner: bool
    live_queue_enabled: bool
    source_title: str | None = None
    source_url: str | None = None
    last_verified_at: datetime | None = None
    website_url: str | None = None
    contact_phone: str | None = None
    contact_email: str | None = None
    services_count: int = 0
    created_at: datetime
    updated_at: datetime


class DirectoryServicePublic(BaseModel):
    """Public-facing directory service representation (no internal actor IDs)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    location_id: uuid.UUID
    name: str
    description: str | None = None
    status: str
    availability_status: str
    verification_status: str
    data_provenance: str
    is_simulated: bool
    live_queue_enabled: bool
    source_title: str | None = None
    source_url: str | None = None
    last_verified_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class AdminFacilityCreate(BaseModel):
    """ADMIN payload to register a new directory facility."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=255)
    slug: str | None = Field(default=None, max_length=280)
    category: LocationCategory
    address: str = Field(..., min_length=1)
    city: str = Field(..., min_length=1, max_length=100)
    state: str = Field(..., min_length=1, max_length=100)
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=50)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    status: LocationStatus = LocationStatus.ACTIVE
    ownership_type: FacilityOwnership = FacilityOwnership.UNKNOWN
    data_provenance: DataProvenance = DataProvenance.UNVERIFIED
    source_title: str | None = Field(default=None, max_length=255)
    source_url: str | None = Field(default=None, max_length=500)
    website_url: str | None = Field(default=None, max_length=500)
    contact_phone: str | None = Field(default=None, max_length=40)
    contact_email: str | None = Field(default=None, max_length=255)
    note: str | None = Field(default=None, max_length=1000)

    _check_slug = field_validator("slug")(_validate_slug)
    _check_source_url = field_validator("source_url")(_validate_http_url)
    _check_website_url = field_validator("website_url")(_validate_http_url)


class AdminFacilityUpdate(BaseModel):
    """ADMIN payload to update directory facility metadata.

    Intentionally omits `partnership_status`, `verification_status`, and `publication_status`
    so callers must use the dedicated review/publication endpoints and cannot shortcut
    operational partnership activation.
    """

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=255)
    slug: str | None = Field(default=None, max_length=280)
    category: LocationCategory | None = None
    address: str | None = Field(default=None, min_length=1)
    city: str | None = Field(default=None, min_length=1, max_length=100)
    state: str | None = Field(default=None, min_length=1, max_length=100)
    timezone: str | None = Field(default=None, min_length=1, max_length=50)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)
    status: LocationStatus | None = None
    ownership_type: FacilityOwnership | None = None
    data_provenance: DataProvenance | None = None
    source_title: str | None = Field(default=None, max_length=255)
    source_url: str | None = Field(default=None, max_length=500)
    website_url: str | None = Field(default=None, max_length=500)
    contact_phone: str | None = Field(default=None, max_length=40)
    contact_email: str | None = Field(default=None, max_length=255)
    note: str | None = Field(default=None, max_length=1000)

    _check_slug = field_validator("slug")(_validate_slug)
    _check_source_url = field_validator("source_url")(_validate_http_url)
    _check_website_url = field_validator("website_url")(_validate_http_url)


class AdminVerificationReviewRequest(BaseModel):
    """ADMIN payload to review directory verification status (never grants partnership)."""

    model_config = ConfigDict(str_strip_whitespace=True)

    verification_status: VerificationStatus
    source_title: str | None = Field(default=None, max_length=255)
    source_url: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=1000)
    expected_updated_at: datetime = Field(
        ...,
        description=(
            "Required timezone-aware optimistic concurrency token matching the facility's "
            "current updated_at timestamp at exact microsecond precision. Missing, naive, "
            "or invalid values return HTTP 422; stale versions return HTTP 409 Conflict."
        ),
    )

    @field_validator("expected_updated_at")
    @classmethod
    def _require_tz_aware_version(cls, v: datetime) -> datetime:
        if v.tzinfo is None or v.utcoffset() is None:
            raise ValueError("expected_updated_at must include an explicit timezone offset.")
        return v

    _check_source_url = field_validator("source_url")(_validate_http_url)


class AdminPublicationUpdateRequest(BaseModel):
    """ADMIN payload to publish, unpublish (draft), or non-destructively archive an entity."""

    model_config = ConfigDict(str_strip_whitespace=True)

    publication_status: PublicationStatus
    note: str | None = Field(default=None, max_length=1000)


class AdminFacilityResponse(BaseModel):
    """ADMIN representation of a directory facility including internal review metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slug: str
    name: str
    category: str
    address: str
    city: str
    city_code: str
    state: str
    state_code: str
    timezone: str
    latitude: float | None = None
    longitude: float | None = None
    status: str
    ownership_type: str
    verification_status: str
    partnership_status: str
    publication_status: str
    data_provenance: str
    source_title: str | None = None
    source_url: str | None = None
    last_verified_at: datetime | None = None
    verified_by_user_id: uuid.UUID | None = None
    website_url: str | None = None
    contact_phone: str | None = None
    contact_email: str | None = None
    is_archived: bool
    services_count: int = 0
    created_at: datetime
    updated_at: datetime


class AdminServiceCreate(BaseModel):
    """ADMIN payload to create a directory service metadata entry."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=255)
    description: str | None = None
    status: ServiceStatus = ServiceStatus.ACTIVE
    availability_status: ServiceAvailabilityStatus = ServiceAvailabilityStatus.UNKNOWN
    data_provenance: DataProvenance = DataProvenance.UNVERIFIED
    source_title: str | None = Field(default=None, max_length=255)
    source_url: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=1000)

    _check_source_url = field_validator("source_url")(_validate_http_url)


class AdminServiceUpdate(BaseModel):
    """ADMIN payload to update service metadata."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    status: ServiceStatus | None = None
    availability_status: ServiceAvailabilityStatus | None = None
    data_provenance: DataProvenance | None = None
    source_title: str | None = Field(default=None, max_length=255)
    source_url: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=1000)

    _check_source_url = field_validator("source_url")(_validate_http_url)


class AdminServiceResponse(BaseModel):
    """ADMIN representation of a directory service including internal review metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    location_id: uuid.UUID
    name: str
    description: str | None = None
    status: str
    publication_status: str
    data_provenance: str
    verification_status: str
    availability_status: str
    source_title: str | None = None
    source_url: str | None = None
    last_verified_at: datetime | None = None
    verified_by_user_id: uuid.UUID | None = None
    is_archived: bool
    created_at: datetime
    updated_at: datetime


class DirectoryAuditLogResponse(BaseModel):
    """Audit log entry for privileged administrative directory mutations."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_user_id: uuid.UUID | None = None
    entity_type: str
    entity_id: uuid.UUID
    action: str
    changes: dict[str, Any]
    note: str | None = None
    data_provenance: str | None = None
    is_simulated: bool | None = None
    provenance_source: str | None = Field(
        default=None,
        description=(
            "'event' when read from immutable event changes payload, "
            "'current_record' when inferred from the entity's current DB state, "
            "or 'unknown' when unavailable."
        ),
    )
    created_at: datetime


class AdminDirectorySummaryResponse(BaseModel):
    """Aggregate ADMIN overview metrics separating real vs simulated records.

    All counts are computed directly in PostgreSQL without paginating subsets.
    """

    total_facilities: int = Field(..., ge=0)
    published_facilities: int = Field(..., ge=0)
    publicly_visible_facilities: int = Field(..., ge=0)
    draft_facilities: int = Field(..., ge=0)
    archived_facilities: int = Field(..., ge=0)
    unverified_facilities: int = Field(..., ge=0)
    in_review_facilities: int = Field(..., ge=0)
    needs_reverification_facilities: int = Field(..., ge=0)
    verification_workload: int = Field(..., ge=0)
    active_partners: int = Field(..., ge=0)
    live_queue_eligible_facilities: int = Field(..., ge=0)
    simulated_facilities: int = Field(..., ge=0)
    pending_staff_approvals: int = Field(..., ge=0)
    public_city_allowlist_active: bool = False


class DirectoryFacilityFilters(BaseModel):
    """Validated query parameters for public facility discovery."""

    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=100)
    q: str | None = Field(default=None, max_length=120)
    category: LocationCategory | None = None
    ownership_type: FacilityOwnership | None = None
    verification_status: VerificationStatus | None = None
    partnership_status: PartnershipStatus | None = None
    include_simulated: bool = False
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0)
