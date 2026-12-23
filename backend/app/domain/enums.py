"""Domain enumerations and constrained values for QueuelessBharat."""

from enum import StrEnum


class UserRole(StrEnum):
    """Platform identity roles."""

    CITIZEN = "CITIZEN"
    OPERATOR = "OPERATOR"
    ADMIN = "ADMIN"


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
    INACTIVE = "inactive"
    MAINTENANCE = "maintenance"


class QueueSessionStatus(StrEnum):
    """Lifecycle states of a queue session."""

    WAITING = "WAITING"
    IN_SERVICE = "IN_SERVICE"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


class QueueEventType(StrEnum):
    """Immutable event types emitted during queue lifecycle transitions."""

    CHECKED_IN = "CHECKED_IN"
    SERVICE_STARTED = "SERVICE_STARTED"
    SERVICE_COMPLETED = "SERVICE_COMPLETED"
    CANCELLED = "CANCELLED"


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
    IN_SERVICE = "IN_SERVICE"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
