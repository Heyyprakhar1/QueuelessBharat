"""Schemas for administrator-assisted partner onboarding, readiness, and lifecycle control."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.domain.enums import PartnershipStatus

PartnershipApplicationStatus = Literal[
    "submitted", "in_review", "approved", "rejected", "withdrawn"
]


class PartnershipApplicationCreate(BaseModel):
    """Minimal onboarding record (no Aadhaar, PAN, or citizen identity documents)."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    location_id: uuid.UUID
    official_facility_name: str = Field(..., min_length=2, max_length=255)
    representative_name: str = Field(..., min_length=2, max_length=160)
    work_email: EmailStr
    official_contact_phone: str | None = Field(default=None, max_length=40)
    evidence_reference: str | None = Field(
        default=None,
        max_length=500,
        description="External review reference only; do not upload sensitive identity docs.",
    )
    notes: str | None = Field(default=None, max_length=2000)


class PartnershipApplicationStatusUpdate(BaseModel):
    """Admin review status transition for a partnership application."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    status: PartnershipApplicationStatus
    note: str | None = Field(default=None, max_length=1000)


class VerifyRepresentativeRequest(BaseModel):
    """Admin attestation confirming authorized representative authority."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    evidence_reference: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=1000)


class PartnershipApplicationResponse(BaseModel):
    """Stored minimal partnership onboarding application."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    location_id: uuid.UUID
    official_facility_name: str
    representative_name: str
    work_email: str
    official_contact_phone: str | None
    evidence_reference: str | None
    representative_verified: bool
    representative_verified_at: datetime | None
    representative_verified_by_user_id: uuid.UUID | None
    notes: str | None
    status: str
    created_by_user_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class PartnershipApplicationListItem(PartnershipApplicationResponse):
    """Application row enriched with facility context for Admin Control Center lists."""

    facility_name: str
    facility_city: str
    facility_partnership_status: str
    facility_data_provenance: str


class ReadinessCheckItem(BaseModel):
    """Single evaluated requirement for operational readiness or public live-queue visibility."""

    code: str
    label: str
    passed: bool
    detail: str


class PartnershipReadinessResponse(BaseModel):
    """Authoritative server-side readiness evaluation (never auto-activates partnerships)."""

    facility_id: uuid.UUID
    partnership_status: PartnershipStatus
    ready_for_activation: bool
    is_live_queue_eligible: bool
    checks: list[ReadinessCheckItem]
    failed_checks: list[str]
    public_visibility_checks: list[ReadinessCheckItem]


class PartnershipTransitionRequest(BaseModel):
    """Explicit platform ADMIN partnership lifecycle transition request."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    target_status: PartnershipStatus
    reason: str | None = Field(default=None, max_length=1000)


class PartnershipTransitionResponse(BaseModel):
    """Result of an audited partnership lifecycle transition."""

    facility_id: uuid.UUID
    previous_status: PartnershipStatus
    new_status: PartnershipStatus
    is_live_queue_eligible: bool
    reason: str | None
    updated_at: datetime
