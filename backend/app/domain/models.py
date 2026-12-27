"""SQLAlchemy relational domain models for QueuelessBharat."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from app.db.base import Base
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    EstimateConfidence,
    FacilityOwnership,
    FacilityRole,
    LocationCategory,
    LocationStatus,
    ObservationSource,
    PartnershipStatus,
    PublicationStatus,
    QueueEventType,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    UserRole,
    VerificationStatus,
)

# Use JSONB for PostgreSQL dialect, fallback to standard JSON
JsonType = JSON().with_variant(JSONB, "postgresql")


class Location(Base):
    """Represents a physical civic, government, or private service facility."""

    __tablename__ = "locations"
    __table_args__ = (
        CheckConstraint(
            f"category IN ({', '.join(repr(c.value) for c in LocationCategory)})",
            name="chk_locations_category",
        ),
        CheckConstraint(
            f"status IN ('{LocationStatus.ACTIVE}', '{LocationStatus.INACTIVE}')",
            name="chk_locations_status",
        ),
        CheckConstraint(
            f"ownership_type IN ({', '.join(repr(o.value) for o in FacilityOwnership)})",
            name="chk_locations_ownership_type",
        ),
        CheckConstraint(
            f"verification_status IN ({', '.join(repr(v.value) for v in VerificationStatus)})",
            name="chk_locations_verification_status",
        ),
        CheckConstraint(
            f"partnership_status IN ({', '.join(repr(p.value) for p in PartnershipStatus)})",
            name="chk_locations_partnership_status",
        ),
        CheckConstraint(
            f"publication_status IN ({', '.join(repr(p.value) for p in PublicationStatus)})",
            name="chk_locations_publication_status",
        ),
        CheckConstraint(
            f"data_provenance IN ({', '.join(repr(d.value) for d in DataProvenance)})",
            name="chk_locations_data_provenance",
        ),
        CheckConstraint(
            "verification_status != 'verified' OR last_verified_at IS NOT NULL",
            name="chk_locations_verified_has_timestamp",
        ),
        CheckConstraint(
            "data_provenance != 'simulated' OR verification_status != 'verified'",
            name="chk_locations_simulated_not_verified",
        ),
        CheckConstraint(
            "data_provenance != 'simulated' OR partnership_status != 'active_partner'",
            name="chk_locations_simulated_not_partner",
        ),
        CheckConstraint(
            "publication_status != 'published' OR NOT is_archived",
            name="chk_locations_published_not_archived",
        ),
        CheckConstraint(
            "advisory_no_show_minutes IS NULL "
            "OR (advisory_no_show_minutes >= 1 AND advisory_no_show_minutes <= 120)",
            name="chk_locations_advisory_no_show_minutes",
        ),
        UniqueConstraint("slug", name="uq_locations_slug"),
        Index("ix_locations_city_code", "city_code"),
        Index("ix_locations_state_code", "state_code"),
        Index("ix_locations_city_state", "city_code", "state_code"),
        Index(
            "ix_locations_dir_public",
            "publication_status",
            "data_provenance",
            "city_code",
            "category",
        ),
        Index(
            "ix_locations_dir_filters",
            "ownership_type",
            "verification_status",
            "partnership_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(280), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(50), nullable=False)
    address: Mapped[str] = mapped_column(Text, nullable=False)
    city: Mapped[str] = mapped_column(String(100), nullable=False)
    city_code: Mapped[str] = mapped_column(String(100), nullable=False)
    state: Mapped[str] = mapped_column(String(100), nullable=False)
    state_code: Mapped[str] = mapped_column(String(100), nullable=False)
    timezone: Mapped[str] = mapped_column(String(50), nullable=False, default="Asia/Kolkata")
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(50), nullable=False, default=LocationStatus.ACTIVE)
    advisory_no_show_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    operating_hours: Mapped[dict[str, Any] | None] = mapped_column(JsonType, nullable=True)
    operational_support_contact: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # Civic Directory & Provenance fields (Sprint 1A)
    ownership_type: Mapped[str] = mapped_column(
        String(32), nullable=False, default=FacilityOwnership.UNKNOWN
    )
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=VerificationStatus.UNVERIFIED
    )
    partnership_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=PartnershipStatus.UNPARTNERED
    )
    publication_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=PublicationStatus.DRAFT
    )
    data_provenance: Mapped[str] = mapped_column(
        String(32), nullable=False, default=DataProvenance.UNVERIFIED
    )
    source_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verified_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    website_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    contact_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    contact_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    services: Mapped[list["Service"]] = relationship(
        "Service", back_populates="location", cascade="all, delete-orphan"
    )


class Service(Base):
    """Specific operational queue or listed directory service conducted within a location."""

    __tablename__ = "services"
    __table_args__ = (
        CheckConstraint(
            f"status IN ('{ServiceStatus.ACTIVE}', '{ServiceStatus.INACTIVE}')",
            name="chk_services_status",
        ),
        CheckConstraint(
            f"publication_status IN ({', '.join(repr(p.value) for p in PublicationStatus)})",
            name="chk_services_publication_status",
        ),
        CheckConstraint(
            f"data_provenance IN ({', '.join(repr(d.value) for d in DataProvenance)})",
            name="chk_services_data_provenance",
        ),
        CheckConstraint(
            f"verification_status IN ({', '.join(repr(v.value) for v in VerificationStatus)})",
            name="chk_services_verification_status",
        ),
        CheckConstraint(
            f"availability_status IN "
            f"({', '.join(repr(a.value) for a in ServiceAvailabilityStatus)})",
            name="chk_services_availability_status",
        ),
        CheckConstraint(
            "verification_status != 'verified' OR last_verified_at IS NOT NULL",
            name="chk_services_verified_has_timestamp",
        ),
        CheckConstraint(
            "data_provenance != 'simulated' OR verification_status != 'verified'",
            name="chk_services_simulated_not_verified",
        ),
        CheckConstraint(
            "publication_status != 'published' OR NOT is_archived",
            name="chk_services_published_not_archived",
        ),
        Index(
            "ix_services_dir_public",
            "location_id",
            "publication_status",
            "data_provenance",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(50), nullable=False, default=ServiceStatus.ACTIVE)

    # Civic Directory & Provenance fields (Sprint 1A)
    publication_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=PublicationStatus.DRAFT
    )
    data_provenance: Mapped[str] = mapped_column(
        String(32), nullable=False, default=DataProvenance.UNVERIFIED
    )
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=VerificationStatus.UNVERIFIED
    )
    availability_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=ServiceAvailabilityStatus.UNKNOWN
    )
    token_prefix: Mapped[str | None] = mapped_column(String(16), nullable=True)
    source_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verified_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    is_archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    location: Mapped["Location"] = relationship("Location", back_populates="services")
    counters: Mapped[list["Counter"]] = relationship(
        "Counter", back_populates="service", cascade="all, delete-orphan"
    )
    queue_sessions: Mapped[list["QueueSession"]] = relationship(
        "QueueSession", back_populates="service", cascade="all, delete-orphan"
    )
    wait_observations: Mapped[list["WaitObservation"]] = relationship(
        "WaitObservation", back_populates="service", cascade="all, delete-orphan"
    )
    estimates: Mapped[list["Estimate"]] = relationship(
        "Estimate", back_populates="service", cascade="all, delete-orphan"
    )


class Counter(Base):
    """Physical or logical service window dedicated to a service."""

    __tablename__ = "counters"
    __table_args__ = (
        CheckConstraint(
            f"status IN ('{CounterStatus.ACTIVE}', '{CounterStatus.PAUSED}', "
            f"'{CounterStatus.INACTIVE}', '{CounterStatus.MAINTENANCE}')",
            name="chk_counters_status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False, default=CounterStatus.ACTIVE)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    service: Mapped["Service"] = relationship("Service", back_populates="counters")
    service_sessions: Mapped[list["ServiceSession"]] = relationship(
        "ServiceSession", back_populates="counter"
    )


class User(Base):
    """Platform identity representing a citizen, operator, or administrator."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            f"role IN ('{UserRole.CITIZEN}', '{UserRole.OPERATOR}', '{UserRole.ADMIN}')",
            name="chk_users_role",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    hashed_password: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(String(50), nullable=False, default=UserRole.CITIZEN)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    assigned_service_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("services.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    assigned_service: Mapped["Service | None"] = relationship(
        "Service", foreign_keys=[assigned_service_id]
    )
    queue_sessions: Mapped[list["QueueSession"]] = relationship(
        "QueueSession", back_populates="user"
    )
    identities: Mapped[list["UserIdentity"]] = relationship(
        "UserIdentity", back_populates="user", cascade="all, delete-orphan"
    )
    auth_sessions: Mapped[list["AuthSession"]] = relationship(
        "AuthSession", back_populates="user", cascade="all, delete-orphan"
    )


class UserIdentity(Base):
    """Federated external identity provider mapping (e.g., Google OpenID Connect)."""

    __tablename__ = "user_identities"
    __table_args__ = (
        UniqueConstraint("provider", "provider_subject", name="uq_user_identities_provider_sub"),
        Index("ix_user_identities_provider_sub", "provider", "provider_subject"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    provider: Mapped[str] = mapped_column(String(50), nullable=False)
    provider_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    provider_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    user: Mapped["User"] = relationship("User", back_populates="identities")


class AuthSession(Base):
    """Database-backed revocable authentication session / refresh-token family."""

    __tablename__ = "auth_sessions"
    __table_args__ = (
        CheckConstraint("expires_at > created_at", name="chk_auth_sessions_expiry"),
        Index(
            "ix_auth_sessions_user_revoked_expires",
            "user_id",
            "revoked_at",
            "expires_at",
        ),
        Index("ix_auth_sessions_expires_at", "expires_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(String(120), nullable=True)

    user: Mapped["User"] = relationship("User", back_populates="auth_sessions")
    refresh_tokens: Mapped[list["AuthRefreshToken"]] = relationship(
        "AuthRefreshToken", back_populates="session", cascade="all, delete-orphan"
    )


class AuthRefreshToken(Base):
    """Hashed, single-use rotating refresh token with replay history."""

    __tablename__ = "auth_refresh_tokens"
    __table_args__ = (
        UniqueConstraint("token_hash", name="uq_auth_refresh_tokens_token_hash"),
        Index("ix_auth_refresh_tokens_session_consumed", "session_id", "consumed_at"),
        Index("ix_auth_refresh_tokens_expires_at", "expires_at"),
        Index(
            "uq_auth_refresh_tokens_active_session",
            "session_id",
            unique=True,
            postgresql_where=text("consumed_at IS NULL AND revoked_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("auth_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    parent_token_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("auth_refresh_tokens.id", ondelete="SET NULL"), nullable=True
    )
    replaced_by_token_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("auth_refresh_tokens.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    session: Mapped["AuthSession"] = relationship("AuthSession", back_populates="refresh_tokens")


class DailyTokenSequence(Base):
    """Atomic per-service, facility-local-date token counter."""

    __tablename__ = "daily_token_sequences"
    __table_args__ = (CheckConstraint("last_sequence >= 0", name="chk_daily_token_seq_nonneg"),)

    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), primary_key=True
    )
    service_date: Mapped[date] = mapped_column(Date, primary_key=True)
    last_sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class QueueSession(Base):
    """Represents one participant's individual queue lifecycle."""

    __tablename__ = "queue_sessions"
    __table_args__ = (
        CheckConstraint(
            f"status IN ('{QueueSessionStatus.WAITING}', '{QueueSessionStatus.CALLED}', "
            f"'{QueueSessionStatus.IN_SERVICE}', '{QueueSessionStatus.COMPLETED}', "
            f"'{QueueSessionStatus.CANCELLED}', '{QueueSessionStatus.NO_SHOW}')",
            name="chk_queue_sessions_status",
        ),
        CheckConstraint(
            "token_sequence IS NULL OR token_sequence >= 1",
            name="chk_queue_sessions_token_seq_positive",
        ),
        Index("ix_queue_sessions_service_status", "service_id", "status"),
        Index(
            "ix_queue_sessions_service_completed_at",
            "service_id",
            "completed_at",
            postgresql_where=text("completed_at IS NOT NULL"),
        ),
        Index("ix_queue_sessions_service_checked_in_at", "service_id", "checked_in_at"),
        Index(
            "ix_queue_sessions_completed_at",
            "completed_at",
            postgresql_where=text("completed_at IS NOT NULL"),
        ),
        Index(
            "ix_queue_sessions_issued_date",
            "issued_date",
            postgresql_where=text("issued_date IS NOT NULL"),
        ),
        Index(
            "uq_queue_sessions_service_date_token",
            "service_id",
            "issued_date",
            "token_code",
            unique=True,
            postgresql_where=text("issued_date IS NOT NULL"),
        ),
        Index(
            "uq_queue_sessions_legacy_token",
            "service_id",
            "token_code",
            unique=True,
            postgresql_where=text("issued_date IS NULL"),
        ),
        Index(
            "uq_queue_sessions_active_counter",
            "active_counter_id",
            unique=True,
            postgresql_where=text(
                "active_counter_id IS NOT NULL AND status IN ('CALLED', 'IN_SERVICE')"
            ),
        ),
        Index(
            "uq_queue_sessions_active_user_service",
            "service_id",
            "user_uuid",
            unique=True,
            postgresql_where=text(
                "user_uuid IS NOT NULL AND status IN ('WAITING', 'CALLED', 'IN_SERVICE')"
            ),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    user_uuid: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    token_code: Mapped[str] = mapped_column(String(32), nullable=False)
    token_sequence: Mapped[int | None] = mapped_column(Integer, nullable=True)
    issued_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    token_is_legacy: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active_counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    status: Mapped[str] = mapped_column(
        String(50), nullable=False, default=QueueSessionStatus.WAITING
    )
    checked_in_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    called_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    service_started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    no_show_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    service: Mapped["Service"] = relationship("Service", back_populates="queue_sessions")
    user: Mapped["User | None"] = relationship("User", back_populates="queue_sessions")
    active_counter: Mapped["Counter | None"] = relationship(
        "Counter", foreign_keys=[active_counter_id]
    )
    events: Mapped[list["QueueEvent"]] = relationship(
        "QueueEvent", back_populates="queue_session", cascade="all, delete-orphan"
    )
    service_sessions: Mapped[list["ServiceSession"]] = relationship(
        "ServiceSession", back_populates="queue_session", cascade="all, delete-orphan"
    )


class QueueEvent(Base):
    """Immutable, append-only historical queue transition fact."""

    __tablename__ = "queue_events"
    __table_args__ = (
        CheckConstraint(
            f"event_type IN ('{QueueEventType.CHECKED_IN}', '{QueueEventType.CALLED}', "
            f"'{QueueEventType.RECALLED_TO_WAITING}', '{QueueEventType.SERVICE_STARTED}', "
            f"'{QueueEventType.SERVICE_COMPLETED}', '{QueueEventType.CANCELLED}', "
            f"'{QueueEventType.NO_SHOW}', '{QueueEventType.SESSION_HANDED_OFF}')",
            name="chk_queue_events_type",
        ),
        Index("ix_queue_events_session_time", "queue_session_id", "event_time"),
        Index("ix_queue_events_service_time", "service_id", "event_time"),
        Index("ix_queue_events_service_type_time", "service_id", "event_type", "event_time"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    queue_session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("queue_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    facility_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("locations.id", ondelete="SET NULL"), nullable=True
    )
    service_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("services.id", ondelete="SET NULL"), nullable=True
    )
    counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL"), nullable=True
    )
    previous_status: Mapped[str | None] = mapped_column(String(50), nullable=True)
    new_status: Mapped[str | None] = mapped_column(String(50), nullable=True)
    reason_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    event_type: Mapped[str] = mapped_column(String(50), nullable=False)
    event_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    event_metadata: Mapped[dict[str, Any]] = mapped_column(
        "metadata", JsonType, nullable=False, default=dict
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    queue_session: Mapped["QueueSession"] = relationship("QueueSession", back_populates="events")


class QueueIdempotencyKey(Base):
    """Scoped, payload-fingerprinted idempotency ledger committed atomically with mutations."""

    __tablename__ = "queue_idempotency_keys"
    __table_args__ = (
        UniqueConstraint("scope_key", name="uq_queue_idempotency_scope_key"),
        Index("ix_queue_idempotency_actor_op", "actor_user_id", "operation"),
        Index("ix_queue_idempotency_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    scope_key: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    operation: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    request_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)
    queue_session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("queue_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    response_snapshot: Mapped[dict[str, Any]] = mapped_column(JsonType, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ServiceSession(Base):
    """Represents actual service throughput for a queue participant at a counter."""

    __tablename__ = "service_sessions"
    __table_args__ = (
        CheckConstraint(
            "duration_seconds IS NULL OR duration_seconds >= 0",
            name="chk_service_sessions_duration",
        ),
        Index("ix_service_sessions_service_completed", "service_id", "completed_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    queue_session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("queue_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True
    )
    counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    queue_session: Mapped["QueueSession"] = relationship(
        "QueueSession", back_populates="service_sessions"
    )
    counter: Mapped["Counter | None"] = relationship("Counter", back_populates="service_sessions")


class WaitObservation(Base):
    """Point-in-time observed queue conditions submitted by systems or citizens."""

    __tablename__ = "wait_observations"
    __table_args__ = (
        CheckConstraint("people_ahead >= 0", name="chk_wait_obs_people_ahead"),
        CheckConstraint("people_ahead <= 5000", name="chk_wait_obs_people_ahead_max"),
        CheckConstraint(
            "reported_wait_minutes IS NULL OR reported_wait_minutes >= 0",
            name="chk_wait_obs_reported_wait",
        ),
        CheckConstraint(
            "reported_wait_minutes IS NULL OR reported_wait_minutes <= 1440",
            name="chk_wait_obs_reported_wait_max",
        ),
        CheckConstraint("active_counters >= 0", name="chk_wait_obs_active_counters"),
        CheckConstraint("active_counters <= 100", name="chk_wait_obs_active_counters_max"),
        CheckConstraint(
            f"source IN ('{ObservationSource.SYSTEM}', '{ObservationSource.USER_REPORTED}')",
            name="chk_wait_obs_source",
        ),
        Index("ix_wait_observations_service_observed", "service_id", "observed_at"),
        Index(
            "ix_wait_observations_service_user_observed",
            "service_id",
            "submitted_by_user_id",
            "observed_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True
    )
    submitted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    people_ahead: Mapped[int] = mapped_column(Integer, nullable=False)
    reported_wait_minutes: Mapped[float | None] = mapped_column(Float, nullable=True)
    active_counters: Mapped[int] = mapped_column(Integer, nullable=False)
    source: Mapped[str] = mapped_column(String(50), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    service: Mapped["Service"] = relationship("Service", back_populates="wait_observations")


class Estimate(Base):
    """Derived deterministic wait-time estimate calculated for a service."""

    __tablename__ = "estimates"
    __table_args__ = (
        CheckConstraint("lower_minutes >= 0", name="chk_estimates_lower_minutes"),
        CheckConstraint("upper_minutes >= lower_minutes", name="chk_estimates_bounds"),
        CheckConstraint("sample_size >= 0", name="chk_estimates_sample_size"),
        CheckConstraint("data_freshness_seconds >= 0", name="chk_estimates_freshness"),
        CheckConstraint(
            f"confidence IN ('{EstimateConfidence.LOW}', '{EstimateConfidence.MEDIUM}', "
            f"'{EstimateConfidence.HIGH}')",
            name="chk_estimates_confidence",
        ),
        Index("ix_estimates_service_estimated", "service_id", "estimated_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    service_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("services.id", ondelete="CASCADE"), nullable=False, index=True
    )
    estimated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    lower_minutes: Mapped[float] = mapped_column(Float, nullable=False)
    upper_minutes: Mapped[float] = mapped_column(Float, nullable=False)
    confidence: Mapped[str] = mapped_column(String(20), nullable=False)
    sample_size: Mapped[int] = mapped_column(Integer, nullable=False)
    data_freshness_seconds: Mapped[int] = mapped_column(Integer, nullable=False)
    model_version: Mapped[str] = mapped_column(String(50), nullable=False)
    supporting_signals: Mapped[dict[str, Any]] = mapped_column(
        JsonType, nullable=False, default=dict
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    service: Mapped["Service"] = relationship("Service", back_populates="estimates")


class DirectoryAuditLog(Base):
    """Immutable audit record for privileged administrative and tenancy mutations."""

    __tablename__ = "directory_audit_logs"
    __table_args__ = (
        CheckConstraint(
            "entity_type IN ('facility', 'service', 'facility_membership', "
            "'counter_assignment', 'counter', 'partnership_application', "
            "'partnership_status', 'operational_settings', 'display_token')",
            name="chk_directory_audit_entity_type",
        ),
        Index("ix_directory_audit_entity_time", "entity_type", "entity_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    changes: Mapped[dict[str, Any]] = mapped_column(JsonType, nullable=False, default=dict)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class FacilityMembership(Base):
    """Explicit facility-scoped staff membership separating tenancy from platform ADMIN."""

    __tablename__ = "facility_memberships"
    __table_args__ = (
        CheckConstraint(
            f"facility_role IN ('{FacilityRole.FACILITY_MANAGER}', '{FacilityRole.OPERATOR}')",
            name="chk_fm_facility_role",
        ),
        CheckConstraint(
            f"facility_role != '{FacilityRole.OPERATOR}' OR assigned_service_id IS NOT NULL",
            name="chk_fm_operator_has_service",
        ),
        CheckConstraint(
            "is_active OR revoked_at IS NOT NULL",
            name="chk_fm_inactive_has_revoked_at",
        ),
        UniqueConstraint("location_id", "user_id", name="uq_facility_memberships_location_user"),
        UniqueConstraint("id", "user_id", name="uq_facility_memberships_id_user"),
        Index("ix_facility_memberships_user_active", "user_id", "is_active"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    facility_role: Mapped[str] = mapped_column(String(32), nullable=False)
    assigned_service_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("services.id", ondelete="SET NULL"), nullable=True, index=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    granted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    location: Mapped["Location"] = relationship("Location", foreign_keys=[location_id])
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    assigned_service: Mapped["Service | None"] = relationship(
        "Service", foreign_keys=[assigned_service_id]
    )


class CounterAssignment(Base):
    """Associates an active facility membership with a single active counter window."""

    __tablename__ = "counter_assignments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["facility_membership_id", "user_id"],
            ["facility_memberships.id", "facility_memberships.user_id"],
            ondelete="CASCADE",
            name="fk_counter_assignments_membership_user",
        ),
        Index(
            "uq_counter_assignments_active_counter",
            "counter_id",
            unique=True,
            postgresql_where=text("released_at IS NULL"),
        ),
        Index(
            "uq_counter_assignments_active_membership",
            "facility_membership_id",
            unique=True,
            postgresql_where=text("released_at IS NULL"),
        ),
        Index(
            "uq_counter_assignments_active_user",
            "user_id",
            unique=True,
            postgresql_where=text("released_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    counter_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("counters.id", ondelete="CASCADE"), nullable=False, index=True
    )
    facility_membership_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("facility_memberships.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assigned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    released_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    counter: Mapped["Counter"] = relationship("Counter", foreign_keys=[counter_id])
    facility_membership: Mapped["FacilityMembership"] = relationship(
        "FacilityMembership", foreign_keys=[facility_membership_id]
    )


class PartnershipApplication(Base):
    """Minimal administrator-assisted partner onboarding record (no sensitive identity docs)."""

    __tablename__ = "partnership_applications"
    __table_args__ = (
        CheckConstraint(
            "status IN ('submitted', 'in_review', 'approved', 'rejected', 'withdrawn')",
            name="chk_partnership_applications_status",
        ),
        CheckConstraint(
            "NOT representative_verified OR representative_verified_at IS NOT NULL",
            name="chk_partnership_app_verified_timestamp",
        ),
        Index("ix_partnership_applications_location_status", "location_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    official_facility_name: Mapped[str] = mapped_column(String(255), nullable=False)
    representative_name: Mapped[str] = mapped_column(String(160), nullable=False)
    work_email: Mapped[str] = mapped_column(String(255), nullable=False)
    official_contact_phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    evidence_reference: Mapped[str | None] = mapped_column(String(500), nullable=True)
    representative_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    representative_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    representative_verified_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="submitted")
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class FacilityDisplayToken(Base):
    """Hashed, revocable, facility-scoped credential for read-only public queue displays."""

    __tablename__ = "facility_display_tokens"
    __table_args__ = (
        CheckConstraint("mode IN ('live', 'preview')", name="chk_fdt_mode"),
        CheckConstraint("char_length(btrim(label)) >= 1", name="chk_fdt_label_nonempty"),
        CheckConstraint("char_length(token_hash) = 64", name="chk_fdt_token_hash_len"),
        CheckConstraint("expires_at > created_at", name="chk_fdt_expiry_after_created"),
        CheckConstraint(
            "expires_at <= created_at + interval '30 days'",
            name="chk_fdt_expiry_max_30d",
        ),
        UniqueConstraint("token_hash", name="uq_facility_display_tokens_hash"),
        Index(
            "ix_facility_display_tokens_location_active",
            "location_id",
            "revoked_at",
            "expires_at",
        ),
        Index("ix_facility_display_tokens_expires_at", "expires_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), nullable=False
    )
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    allowed_service_ids: Mapped[list[str]] = mapped_column(JsonType, nullable=False, default=list)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    rotated_from_token_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("facility_display_tokens.id", ondelete="SET NULL"), nullable=True
    )
    revoked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
