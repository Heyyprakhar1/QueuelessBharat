"""Domain layer package.

Houses core business entities, domain invariants, and domain-level exceptions.
"""

from app.domain.enums import (
    CounterStatus,
    EstimateConfidence,
    LocationCategory,
    LocationStatus,
    ObservationSource,
    QueueEventType,
    QueueOperationalStatus,
    QueueSessionStatus,
    ServiceStatus,
    UserRole,
)
from app.domain.exceptions import (
    DomainError,
    DuplicateIdempotencyKeyError,
    EstimationUnavailableError,
    InvalidStateTransitionError,
    ResourceNotFoundError,
)
from app.domain.models import (
    AuthRefreshToken,
    AuthSession,
    Counter,
    Estimate,
    Location,
    QueueEvent,
    QueueSession,
    Service,
    ServiceSession,
    User,
    UserIdentity,
    WaitObservation,
)

__all__ = [
    "AuthRefreshToken",
    "AuthSession",
    "Counter",
    "CounterStatus",
    "DomainError",
    "DuplicateIdempotencyKeyError",
    "Estimate",
    "EstimateConfidence",
    "EstimationUnavailableError",
    "InvalidStateTransitionError",
    "Location",
    "LocationCategory",
    "LocationStatus",
    "ObservationSource",
    "QueueEvent",
    "QueueEventType",
    "QueueOperationalStatus",
    "QueueSession",
    "QueueSessionStatus",
    "ResourceNotFoundError",
    "Service",
    "ServiceSession",
    "ServiceStatus",
    "User",
    "UserIdentity",
    "UserRole",
    "WaitObservation",
]
