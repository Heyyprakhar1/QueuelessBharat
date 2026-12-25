"""Shared simulation-provenance and environment allowlist helpers (Phase 2C).

Single authoritative source of truth used by `AccessScopeService`, `QueueService`,
`CatalogService`, and `EstimationService` so simulation rules cannot diverge.
"""

from app.core.config import get_settings
from app.domain.enums import DataProvenance
from app.domain.models import Location, Service

# Explicit allowlist: unknown, empty, qa, preprod, staging, and production fail closed.
SIMULATED_ENVIRONMENTS: frozenset[str] = frozenset({"development", "test"})


def is_simulated_environment() -> bool:
    """Returns True strictly when ENVIRONMENT is explicitly allowlisted for simulation."""
    env = (get_settings().ENVIRONMENT or "").strip().lower()
    return env in SIMULATED_ENVIRONMENTS


def is_fully_simulated_fixture(location: Location, service: Service) -> bool:
    """Returns True ONLY when BOTH facility and service are explicitly marked simulated."""
    return (
        location.data_provenance == DataProvenance.SIMULATED
        and service.data_provenance == DataProvenance.SIMULATED
    )


def is_mixed_provenance(location: Location, service: Service) -> bool:
    """Detects mismatched provenance between a facility and its child service."""
    loc_sim = location.data_provenance == DataProvenance.SIMULATED
    svc_sim = service.data_provenance == DataProvenance.SIMULATED
    return loc_sim != svc_sim


def is_simulation_bypass_allowed(location: Location, service: Service) -> bool:
    """Permits dev/test simulation behavior ONLY for allowlisted env + dual simulated records."""
    return is_simulated_environment() and is_fully_simulated_fixture(location, service)
