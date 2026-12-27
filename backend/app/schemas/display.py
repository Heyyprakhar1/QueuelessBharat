"""Strict schemas for display credential management and PII-free public queue displays."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

DisplayModeLiteral = Literal["live", "preview"]
DisplayOriginScopeLiteral = Literal["public_https", "local_only", "configured_http", "unconfigured"]


class DisplayTokenCreateRequest(BaseModel):
    """Request payload to issue a facility-scoped public queue display credential."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    label: str = Field(..., min_length=1, max_length=120)
    mode: DisplayModeLiteral = Field(default="live")
    allowed_service_ids: list[uuid.UUID] = Field(default_factory=list, max_length=25)
    expires_in_days: int = Field(default=7, ge=1, le=30)

    @field_validator("label")
    @classmethod
    def validate_label_nonblank(cls, v: str) -> str:
        cleaned = " ".join(v.split())
        if not cleaned:
            raise ValueError("Screen label must not be empty.")
        return cleaned

    @field_validator("allowed_service_ids")
    @classmethod
    def dedupe_services(cls, v: list[uuid.UUID]) -> list[uuid.UUID]:
        seen: set[uuid.UUID] = set()
        out: list[uuid.UUID] = []
        for sid in v:
            if sid not in seen:
                seen.add(sid)
                out.append(sid)
        return out


class DisplayTokenRotateRequest(BaseModel):
    """Optional payload when rotating an active display credential."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    label: str | None = Field(default=None, min_length=1, max_length=120)
    expires_in_days: int = Field(default=7, ge=1, le=30)

    @field_validator("label")
    @classmethod
    def validate_optional_label(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = " ".join(v.split())
        if not cleaned:
            raise ValueError("Screen label must not be empty.")
        return cleaned


class DisplayTokenRevokeRequest(BaseModel):
    """Optional payload when revoking a display credential."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    reason: str | None = Field(default=None, max_length=255)


class DisplayEligibilityBlocker(BaseModel):
    """Human-readable explanation for why live or preview display mode is unavailable."""

    model_config = ConfigDict(extra="forbid")

    code: str
    message: str


class DisplayServiceOption(BaseModel):
    """Service option metadata returned on the display management inventory."""

    model_config = ConfigDict(extra="forbid")

    id: uuid.UUID
    name: str
    status: str
    availability_status: str
    publication_status: str
    data_provenance: str
    is_archived: bool
    live_eligible: bool
    preview_eligible: bool


class DisplayTokenItemResponse(BaseModel):
    """Metadata representation of a display credential — never contains plaintext or hash."""

    model_config = ConfigDict(extra="forbid")

    id: uuid.UUID
    location_id: uuid.UUID
    label: str
    mode: DisplayModeLiteral
    allowed_service_ids: list[uuid.UUID]
    allowed_service_names: list[str]
    status: Literal["active", "expired", "revoked"]
    created_at: datetime
    expires_at: datetime
    last_seen_at: datetime | None = None
    revoked_at: datetime | None = None
    revoked_reason: str | None = None
    rotated_from_token_id: uuid.UUID | None = None


class DisplayTokenSecretResponse(BaseModel):
    """One-time credential issuance/rotation response containing the plaintext qbd_ token."""

    model_config = ConfigDict(extra="forbid")

    credential: DisplayTokenItemResponse
    token: str
    display_base_url: str | None = None
    display_origin_scope: DisplayOriginScopeLiteral = "unconfigured"
    display_origin_warning: str | None = None


class DisplayTokenInventoryResponse(BaseModel):
    """Facility display inventory, active quota, and eligibility posture."""

    model_config = ConfigDict(extra="forbid")

    facility_id: uuid.UUID
    facility_name: str
    data_provenance: str
    partnership_status: str
    publication_status: str
    facility_status: str
    live_eligible: bool
    live_blockers: list[DisplayEligibilityBlocker]
    preview_environment_allowed: bool
    preview_eligible: bool
    preview_blockers: list[DisplayEligibilityBlocker]
    display_base_url: str | None = None
    display_origin_scope: DisplayOriginScopeLiteral = "unconfigured"
    display_origin_warning: str | None = None
    active_count: int
    max_active_tokens: int
    default_expiry_days: int
    max_expiry_days: int
    services: list[DisplayServiceOption]
    items: list[DisplayTokenItemResponse]
    total: int
    limit: int
    offset: int


# ---------------------------------------------------------------------------
# Public read-only display board response (STRICTLY PII-free allowlist)
# ---------------------------------------------------------------------------


class DisplayBoardFacility(BaseModel):
    """Minimal facility label safe for public lobbies and waiting rooms."""

    model_config = ConfigDict(extra="forbid")

    name: str
    city: str
    state: str
    timezone: str


class DisplayBoardServiceSummary(BaseModel):
    """Minimal service aggregate safe for public screens."""

    model_config = ConfigDict(extra="forbid")

    name: str
    waiting_count: int
    active_counters: int


class DisplayBoardCallItem(BaseModel):
    """Publicly displayable called or in-service token."""

    model_config = ConfigDict(extra="forbid")

    token_code: str
    service_name: str
    counter_label: str | None = None


class DisplayBoardWaitingItem(BaseModel):
    """Publicly displayable waiting token in FIFO arrival order."""

    model_config = ConfigDict(extra="forbid")

    token_code: str
    service_name: str


class DisplayBoardCounts(BaseModel):
    """True database totals across eligible services (may exceed section render caps)."""

    model_config = ConfigDict(extra="forbid")

    now_calling: int
    in_service: int
    waiting: int


class DisplayBoardLimits(BaseModel):
    """Explicit server-side array limits so screens can report overflow truthfully."""

    model_config = ConfigDict(extra="forbid")

    now_calling: int
    in_service: int
    waiting: int


class DisplayBoardResponse(BaseModel):
    """Explicitly allowlisted, PII-free response for GET /api/v1/display/board."""

    model_config = ConfigDict(extra="forbid")

    facility: DisplayBoardFacility
    screen_label: str
    mode: DisplayModeLiteral
    is_simulated_preview: bool
    environment: str
    is_production: bool
    generated_at: datetime
    refresh_interval_seconds: int
    stale_after_seconds: int
    services: list[DisplayBoardServiceSummary]
    now_calling: list[DisplayBoardCallItem]
    in_service: list[DisplayBoardCallItem]
    next_waiting: list[DisplayBoardWaitingItem]
    counts: DisplayBoardCounts
    limits: DisplayBoardLimits
