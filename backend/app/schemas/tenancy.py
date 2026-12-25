"""Pydantic schemas for Phase 2B facility memberships and counter assignments."""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.domain.enums import FacilityRole


class FacilityMembershipCreate(BaseModel):
    """Payload to grant a facility-scoped membership to an active staff user."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    user_id: uuid.UUID
    facility_role: FacilityRole
    assigned_service_id: uuid.UUID | None = None
    note: str | None = Field(default=None, max_length=500)


class FacilityMembershipUpdate(BaseModel):
    """Payload to update an existing facility membership within strict role boundaries."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    facility_role: FacilityRole | None = None
    assigned_service_id: uuid.UUID | None = None
    is_active: bool | None = None
    note: str | None = Field(default=None, max_length=500)


class FacilityMembershipRevokeRequest(BaseModel):
    """Optional audit note when revoking a facility membership."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    note: str | None = Field(default=None, max_length=500)


class FacilityMembershipResponse(BaseModel):
    """Facility membership representation with minimized staff identity fields."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    location_id: uuid.UUID
    user_id: uuid.UUID
    user_full_name: str
    facility_role: str
    assigned_service_id: uuid.UUID | None = None
    is_active: bool
    revoked_at: datetime | None = None
    granted_by_user_id: uuid.UUID | None = None
    revoked_by_user_id: uuid.UUID | None = None
    created_at: datetime
    updated_at: datetime


class CounterAssignmentCreate(BaseModel):
    """Payload to bind an active facility membership to a single counter window."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    counter_id: uuid.UUID
    facility_membership_id: uuid.UUID
    note: str | None = Field(default=None, max_length=500)


class CounterAssignmentReleaseRequest(BaseModel):
    """Optional audit note when releasing an active counter assignment."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    note: str | None = Field(default=None, max_length=500)


class CounterAssignmentResponse(BaseModel):
    """Historical and active counter assignment representation."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    counter_id: uuid.UUID
    facility_membership_id: uuid.UUID
    user_id: uuid.UUID
    service_id: uuid.UUID
    assigned_by_user_id: uuid.UUID | None = None
    released_by_user_id: uuid.UUID | None = None
    assigned_at: datetime
    released_at: datetime | None = None
