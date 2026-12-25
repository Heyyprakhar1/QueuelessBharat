"""Domain enumerations and constrained values for QueuelessBharat."""

from enum import StrEnum


class UserRole(StrEnum):
    """Platform identity roles."""

    CITIZEN = "CITIZEN"
    OPERATOR = "OPERATOR"
    ADMIN = "ADMIN"


class FacilityRole(StrEnum):
    """Facility-scoped operational membership roles (distinct from platform roles)."""

    FACILITY_MANAGER = "FACILITY_MANAGER"
    OPERATOR = "OPERATOR"


class LocationCategory(StrEnum):
    """Representative civic, public service, and institutional domains."""

    HOSPITAL = "hospital"
    GOVERNMENT_OFFICE = "government_office"
    RTO = "rto"
    MUNICIPAL_SERVICE_CENTRE = "municipal_service_centre"
    UNIVERSITY = "university"
    COLLEGE = "college"
    DIAGNOSTIC_CENTRE = "diagnostic_centre"
    BANK = "bank"
    RESTAURANT = "restaurant"
    CAFETERIA = "cafeteria"
    HOTEL = "hotel"
    PUBLIC_SERVICE_CENTRE = "public_service_centre"


class LocationStatus(StrEnum):
    """Operational status of a physical location."""

    ACTIVE = "active"
    INACTIVE = "inactive"


class ServiceStatus(StrEnum):
    """Operational status of a service."""

    ACTIVE = "active"
    INACTIVE = "inactive"


class CounterStatus(StrEnum):
    """Operational status of a physical/logical counter window."""

    ACTIVE = "active"
    PAUSED = "paused"
    INACTIVE = "inactive"
    MAINTENANCE = "maintenance"


class QueueSessionStatus(StrEnum):
    """Lifecycle states of a queue session."""

    WAITING = "WAITING"
    CALLED = "CALLED"
    IN_SERVICE = "IN_SERVICE"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    NO_SHOW = "NO_SHOW"


class QueueEventType(StrEnum):
    """Immutable event types emitted during queue lifecycle transitions."""

    CHECKED_IN = "CHECKED_IN"
    CALLED = "CALLED"
    RECALLED_TO_WAITING = "RECALLED_TO_WAITING"
    SERVICE_STARTED = "SERVICE_STARTED"
    SERVICE_COMPLETED = "SERVICE_COMPLETED"
    CANCELLED = "CANCELLED"
    NO_SHOW = "NO_SHOW"
    SESSION_HANDED_OFF = "SESSION_HANDED_OFF"


class ObservationSource(StrEnum):
    """Origin source of a wait-time or crowd observation."""

    SYSTEM = "SYSTEM"
    USER_REPORTED = "USER_REPORTED"


class EstimateConfidence(StrEnum):
    """Deterministic confidence rating of derived wait estimates."""

    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"


class QueueOperationalStatus(StrEnum):
    """Observed real-time operational state, distinct from statistical wait prediction."""

    IMMEDIATE_SERVICE_AVAILABLE = "IMMEDIATE_SERVICE_AVAILABLE"
    ALL_COUNTERS_OCCUPIED = "ALL_COUNTERS_OCCUPIED"
    COUNTER_AVAILABILITY_UNVERIFIED = "COUNTER_AVAILABILITY_UNVERIFIED"
    QUEUE_ACTIVE = "QUEUE_ACTIVE"
    COUNTERS_HALTED = "COUNTERS_HALTED"
    CALLED = "CALLED"
    IN_SERVICE = "IN_SERVICE"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    NO_SHOW = "NO_SHOW"


class FacilityOwnership(StrEnum):
    """Ownership classification of a listed facility."""

    GOVERNMENT = "government"
    PRIVATE = "private"
    PPP = "ppp"
    UNKNOWN = "unknown"


class VerificationStatus(StrEnum):
    """Directory information verification status (distinct from operational partnership)."""

    UNVERIFIED = "unverified"
    IN_REVIEW = "in_review"
    VERIFIED = "verified"
    NEEDS_REVERIFICATION = "needs_reverification"
    REJECTED = "rejected"


class PartnershipStatus(StrEnum):
    """Operational partnership lifecycle status controlling live queue eligibility."""

    UNPARTNERED = "unpartnered"
    PARTNER_REQUESTED = "partner_requested"
    ONBOARDING = "onboarding"
    ACTIVE_PARTNER = "active_partner"
    SUSPENDED = "suspended"


class PublicationStatus(StrEnum):
    """Visibility state within the public civic directory."""

    DRAFT = "draft"
    PUBLISHED = "published"
    ARCHIVED = "archived"


class DataProvenance(StrEnum):
    """Origin classification separating simulated fixtures from real-world directory records."""

    SIMULATED = "simulated"
    VERIFIED_SOURCE = "verified_source"
    MANUALLY_MAINTAINED = "manually_maintained"
    UNVERIFIED = "unverified"


class ServiceAvailabilityStatus(StrEnum):
    """Listed availability state of a service inside a directory facility."""

    AVAILABLE = "available"
    PAUSED = "paused"
    TEMPORARILY_UNAVAILABLE = "temporarily_unavailable"
    DISCONTINUED = "discontinued"
    UNKNOWN = "unknown"
