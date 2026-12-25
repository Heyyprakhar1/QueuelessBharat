"""Schemas for facility-scoped counter lifecycle, service availability, settings, and handoff."""

import re
import uuid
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
