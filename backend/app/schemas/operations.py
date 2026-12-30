"""Schemas for facility-scoped counter lifecycle, service availability, settings, and handoff."""

import re
import uuid
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.enums import CounterStatus, ServiceAvailabilityStatus

_VALID_DAYS = frozenset({"mon", "tue", "wed", "thu", "fri", "sat", "sun"})
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
_PREFIX_RE = re.compile(r"^[A-Za-z0-9]{1,8}$")


class CounterStatusUpdateRequest(BaseModel):
    """Facility-scoped counter operational status update."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    status: CounterStatus
    reason: str | None = Field(default=None, max_length=500)


class CounterUpdateRequest(BaseModel):
    """Facility-scoped counter configuration update (name / same-facility service move)."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=100)
    service_id: uuid.UUID | None = None
    reason: str | None = Field(default=None, max_length=500)


class ServiceAvailabilityUpdateRequest(BaseModel):
    """Operational service availability update (strictly isolated from directory governance)."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    availability_status: ServiceAvailabilityStatus
    reason: str | None = Field(default=None, max_length=500)


class ServiceAvailabilityResponse(BaseModel):
    """Response summarizing updated service operational availability."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    location_id: uuid.UUID
    name: str
    availability_status: ServiceAvailabilityStatus
    token_prefix: str | None


class OperatingWindow(BaseModel):
    """Single daily operating window in 24-hour HH:MM local time."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    open: str
    close: str

    @field_validator("open", "close")
    @classmethod
    def _validate_hhmm(cls, value: str) -> str:
        if not _TIME_RE.match(value):
            raise ValueError("Time must be formatted as 24-hour HH:MM.")
        return value


class FacilityOperationalSettingsResponse(BaseModel):
    """Minimal operational settings for a facility (no duplicated directory metadata)."""

    facility_id: uuid.UUID
    timezone: str
    advisory_no_show_minutes: int | None
    operating_hours: dict[str, list[dict[str, str]]] | None
    operational_support_contact: str | None


class FacilityOperationalSettingsUpdate(BaseModel):
    """Update facility operational settings (timezone applies to future tokens only)."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    timezone: str | None = Field(default=None, min_length=1, max_length=50)
    advisory_no_show_minutes: int | None = Field(default=None, ge=1, le=120)
    operating_hours: dict[str, list[OperatingWindow]] | None = None
    operational_support_contact: str | None = Field(default=None, max_length=255)

    @field_validator("timezone")
    @classmethod
    def _validate_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Invalid IANA timezone: '{value}'.") from exc
        return value

    @field_validator("operating_hours")
    @classmethod
    def _validate_operating_hours(
        cls, value: dict[str, list[OperatingWindow]] | None
    ) -> dict[str, list[OperatingWindow]] | None:
        if value is None:
            return None
        for day, windows in value.items():
            if day not in _VALID_DAYS:
                raise ValueError(f"Invalid weekday key '{day}'. Expected one of mon..sun.")
            for win in windows:
                if win.open >= win.close:
                    raise ValueError(
                        f"Operating window open '{win.open}' must precede close '{win.close}'."
                    )
        return value


class ServiceOperationalSettingsUpdate(BaseModel):
    """Update service token prefix (applies strictly to future issued tokens)."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    token_prefix: str | None = Field(default=None, max_length=8)

    @field_validator("token_prefix")
    @classmethod
    def _validate_prefix(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if not _PREFIX_RE.match(value):
            raise ValueError("token_prefix must be 1 to 8 alphanumeric characters.")
        return value.upper()


class HandoffSessionRequest(BaseModel):
    """Manager/ADMIN request to hand off an interrupted CALLED/IN_SERVICE session."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    destination_counter_id: uuid.UUID
    reason: str | None = Field(default=None, max_length=255)
    reason_code: str = Field(default="operational_handoff", min_length=1, max_length=64)
    idempotency_key: str | None = Field(default=None, max_length=128)


def serialize_operating_hours(
    raw: dict[str, list[OperatingWindow]] | None,
) -> dict[str, Any] | None:
    if raw is None:
        return None
    return {day: [w.model_dump() for w in windows] for day, windows in raw.items()}


# ----------------------------------------------------------------------
# Phase 2E Scoped Read Models for Wayfinder Facility Partner Portal
# ----------------------------------------------------------------------
class ScopedCounterAssignmentSummary(BaseModel):
    """Active counter assignment bound to a staff member's facility membership."""

    assignment_id: uuid.UUID
    counter_id: uuid.UUID
    counter_name: str
    counter_status: str
    service_id: uuid.UUID


class AuthorizedFacilityMembershipSummary(BaseModel):
    """Active facility membership enriched with non-sensitive facility context."""

    membership_id: uuid.UUID
    facility_id: uuid.UUID
    facility_name: str
    facility_slug: str
    city: str
    state: str
    timezone: str
    partnership_status: str
    verification_status: str
    publication_status: str
    data_provenance: str
    is_live_queue_eligible: bool
    facility_role: str
    assigned_service_id: uuid.UUID | None = None
    assigned_service_name: str | None = None
    active_counter_assignment: ScopedCounterAssignmentSummary | None = None


class OperatorLegacyServiceSummary(BaseModel):
    """Strictly dev/test simulated fallback service entry (never real facilities)."""

    service_id: uuid.UUID
    service_name: str
    facility_id: uuid.UUID
    facility_name: str
    city: str
    state: str
    timezone: str
    data_provenance: str


class AdminFacilityOptionSummary(BaseModel):
    """Lightweight facility selector option returned exclusively to platform ADMIN."""

    facility_id: uuid.UUID
    facility_name: str
    facility_slug: str
    city: str
    state: str
    partnership_status: str
    data_provenance: str
    is_archived: bool


class OperatorScopeResponse(BaseModel):
    """Authoritative server-resolved operational scope for the authenticated staff member."""

    user_id: uuid.UUID
    global_role: str
    is_admin: bool
    memberships: list[AuthorizedFacilityMembershipSummary] = Field(default_factory=list)
    legacy_simulated_service: OperatorLegacyServiceSummary | None = None
    admin_facilities: list[AdminFacilityOptionSummary] = Field(default_factory=list)


class AttentionNotice(BaseModel):
    """Verified backend-derived operational notice."""

    code: str
    severity: str
    message: str


class FacilitySummaryFacilityInfo(BaseModel):
    """Facility identity and partnership posture exposed to authorized facility staff."""

    id: uuid.UUID
    name: str
    slug: str
    city: str
    state: str
    address: str
    timezone: str
    status: str
    partnership_status: str
    verification_status: str
    publication_status: str
    data_provenance: str
    is_archived: bool
    is_live_queue_eligible: bool
    advisory_no_show_minutes: int | None = None
    operating_hours: dict[str, list[dict[str, str]]] | None = None
    operational_support_contact: str | None = None


class ReadinessSummary(BaseModel):
    """Minimal sanitized readiness status exposed to managers and admins (no PII/notes)."""

    ready_for_activation: bool
    is_live_queue_eligible: bool
    failed_checks: list[str] = Field(default_factory=list)


class FacilityOperationalSummaryResponse(BaseModel):
    """Verified backend-derived operational summary scoped strictly to the caller's role."""

    facility: FacilitySummaryFacilityInfo
    caller_role: str
    can_manage_facility: bool
    services_total: int
    services_available: int
    services_paused: int
    counters_total: int
    counters_active: int
    counters_staffed: int = 0
    counters_paused: int
    counters_maintenance: int
    counters_inactive: int
    waiting_count: int
    called_count: int
    in_service_count: int
    active_staff_count: int | None = None
    attention_notices: list[AttentionNotice] = Field(default_factory=list)
    readiness_summary: ReadinessSummary | None = None
    public_app_base_url: str | None = None
    public_app_origin_status: str = "unconfigured"
    public_app_origin_warning: str | None = None
    data_fetched_at: datetime


class FacilityServiceSummaryItem(BaseModel):
    """Authorized facility service row with live operational counts."""

    id: uuid.UUID
    location_id: uuid.UUID
    name: str
    description: str | None = None
    status: str
    availability_status: str
    token_prefix: str | None = None
    data_provenance: str
    verification_status: str
    publication_status: str
    is_archived: bool
    is_live_queue_eligible: bool
    waiting_count: int
    called_count: int
    in_service_count: int
    counters_total: int
    counters_active: int
    counters_staffed: int = 0


class CounterAssignedOperatorSummary(BaseModel):
    """Minimal authorized operator assignment attached to a counter."""

    assignment_id: uuid.UUID
    membership_id: uuid.UUID
    user_id: uuid.UUID
    user_full_name: str


class CounterActiveSessionSummary(BaseModel):
    """Minimal authorized active token currently occupying a counter."""

    id: uuid.UUID
    token_code: str
    status: str
    called_at: datetime | None = None
    service_started_at: datetime | None = None


class FacilityCounterSummaryItem(BaseModel):
    """Facility-scoped counter row with live operator assignment and occupancy."""

    id: uuid.UUID
    service_id: uuid.UUID
    service_name: str
    name: str
    status: str
    created_at: datetime
    updated_at: datetime
    assigned_operator: CounterAssignedOperatorSummary | None = None
    active_session: CounterActiveSessionSummary | None = None
