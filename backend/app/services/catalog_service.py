"""Catalog service for managing Locations, Services, and Counters."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    DataProvenance,
    PartnershipStatus,
    PublicationStatus,
    VerificationStatus,
)
from app.domain.exceptions import OperationNotPermittedError, ResourceNotFoundError
from app.domain.models import Counter, Location, Service
from app.schemas.counter import CounterCreate
from app.schemas.directory import slugify_identifier
from app.schemas.location import LocationCreate
from app.schemas.service import ServiceCreate


def _is_restricted_public_env() -> bool:
    return get_settings().ENVIRONMENT in ("production", "staging")


def _pilot_city_codes() -> set[str] | None:
    configured = [c.strip() for c in get_settings().DIRECTORY_PUBLIC_CITIES if c.strip()]
    if not configured:
        return None
    return {slugify_identifier(c, fallback="") for c in configured if slugify_identifier(c, "")}


class CatalogService:
    """Provides administrative and query operations for locations and services."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def _generate_slug(self, city: str, name: str) -> str:
        base = slugify_identifier(f"{city}-{name}", fallback="facility")[:240]
        candidate = base
        counter = 2
        while True:
            exists = (
                await self.session.execute(select(Location.id).where(Location.slug == candidate))
            ).scalar_one_or_none()
            if exists is None:
                return candidate
            candidate = f"{base}-{counter}"
            counter += 1

    async def create_location(self, data: LocationCreate) -> Location:
        """Creates and persists a new physical location (defaults to unverified/unpartnered)."""
        if _is_restricted_public_env() and data.data_provenance == DataProvenance.SIMULATED:
            raise OperationNotPermittedError(
                "Simulated locations cannot be created in staging or production environments."
            )
        slug = await self._generate_slug(data.city, data.name)
        location = Location(
            slug=slug,
            name=data.name,
            category=data.category.value,
            address=data.address,
            city=data.city,
            city_code=slugify_identifier(data.city, fallback="city"),
            state=data.state,
            state_code=slugify_identifier(data.state, fallback="state"),
            timezone=data.timezone,
            latitude=data.latitude,
            longitude=data.longitude,
            status=data.status.value,
            ownership_type=data.ownership_type.value,
            verification_status=VerificationStatus.UNVERIFIED,
            partnership_status=PartnershipStatus.UNPARTNERED,
            publication_status=PublicationStatus.DRAFT,
            data_provenance=data.data_provenance.value,
            is_archived=False,
        )
        self.session.add(location)
        await self.session.commit()
        await self.session.refresh(location)
        return location

    async def get_location(self, location_id: uuid.UUID) -> Location:
        """Retrieves a location by its identifier (enforces prod provenance/visibility)."""
        stmt = select(Location).where(Location.id == location_id)
        if _is_restricted_public_env():
            stmt = stmt.where(
                Location.data_provenance != DataProvenance.SIMULATED,
                Location.publication_status == PublicationStatus.PUBLISHED,
                Location.is_archived.is_(False),
            )
            allowed_codes = _pilot_city_codes()
            if allowed_codes is not None:
                stmt = stmt.where(Location.city_code.in_(sorted(allowed_codes)))
        result = await self.session.execute(stmt)
        location = result.scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Location", str(location_id))
        return location

    async def list_cities(self) -> list[str]:
        """Lists distinct cities with registered locations."""
        stmt = select(Location.city).distinct().order_by(Location.city.asc())
        if _is_restricted_public_env():
            stmt = stmt.where(
                Location.data_provenance != DataProvenance.SIMULATED,
                Location.publication_status == PublicationStatus.PUBLISHED,
                Location.is_archived.is_(False),
            )
            allowed_codes = _pilot_city_codes()
            if allowed_codes is not None:
                stmt = stmt.where(Location.city_code.in_(sorted(allowed_codes)))
        result = await self.session.execute(stmt)
        return [row[0] for row in result.all()]

    async def list_locations(self, city: str | None = None, limit: int = 100) -> list[Location]:
        """Lists registered locations, optionally filtered by city."""
        stmt = select(Location).order_by(Location.name.asc()).limit(min(max(1, limit), 100))
        if _is_restricted_public_env():
            stmt = stmt.where(
                Location.data_provenance != DataProvenance.SIMULATED,
                Location.publication_status == PublicationStatus.PUBLISHED,
                Location.is_archived.is_(False),
            )
            allowed_codes = _pilot_city_codes()
            if allowed_codes is not None:
                stmt = stmt.where(Location.city_code.in_(sorted(allowed_codes)))
        if city:
            stmt = stmt.where(func.lower(Location.city) == city.strip().lower())
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def create_service(self, data: ServiceCreate) -> Service:
        """Creates and persists a new service under a location."""
        location = (
            await self.session.execute(select(Location).where(Location.id == data.location_id))
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Location", str(data.location_id))
        if _is_restricted_public_env() and data.data_provenance == DataProvenance.SIMULATED:
            raise OperationNotPermittedError(
                "Simulated services cannot be created in staging or production environments."
            )
        resolved_provenance = (
            data.data_provenance
            if data.data_provenance is not None
            else (
                DataProvenance.SIMULATED
                if location.data_provenance == DataProvenance.SIMULATED
                else DataProvenance.UNVERIFIED
            )
        )
        if (
            location.data_provenance != DataProvenance.SIMULATED
            and resolved_provenance == DataProvenance.SIMULATED
        ):
            raise OperationNotPermittedError(
                "Simulated services cannot be attached to non-simulated facilities."
            )

        service = Service(
            location_id=data.location_id,
            name=data.name,
            description=data.description,
            status=data.status.value,
            token_prefix=data.token_prefix.upper().strip() if data.token_prefix else None,
            publication_status=PublicationStatus.DRAFT,
            data_provenance=resolved_provenance.value,
            verification_status=VerificationStatus.UNVERIFIED,
            is_archived=False,
        )
        self.session.add(service)
        await self.session.commit()
        await self.session.refresh(service)
        return service

    async def get_service(self, service_id: uuid.UUID) -> Service:
        """Retrieves a service by its identifier."""
        stmt = select(Service).where(Service.id == service_id)
        if _is_restricted_public_env():
            stmt = stmt.join(Location, Service.location_id == Location.id).where(
                Service.data_provenance != DataProvenance.SIMULATED,
                Service.publication_status == PublicationStatus.PUBLISHED,
                Service.is_archived.is_(False),
                Location.data_provenance != DataProvenance.SIMULATED,
                Location.publication_status == PublicationStatus.PUBLISHED,
                Location.is_archived.is_(False),
            )
            allowed_codes = _pilot_city_codes()
            if allowed_codes is not None:
                stmt = stmt.where(Location.city_code.in_(sorted(allowed_codes)))
        result = await self.session.execute(stmt)
        service = result.scalar_one_or_none()
        if not service:
            raise ResourceNotFoundError("Service", str(service_id))
        return service

    async def list_services(
        self, location_id: uuid.UUID | None = None, limit: int = 100
    ) -> list[Service]:
        """Lists services, optionally filtered by location."""
        stmt = select(Service).order_by(Service.name.asc()).limit(min(max(1, limit), 100))
        if _is_restricted_public_env():
            stmt = stmt.join(Location, Service.location_id == Location.id).where(
                Service.data_provenance != DataProvenance.SIMULATED,
                Service.publication_status == PublicationStatus.PUBLISHED,
                Service.is_archived.is_(False),
                Location.data_provenance != DataProvenance.SIMULATED,
                Location.publication_status == PublicationStatus.PUBLISHED,
                Location.is_archived.is_(False),
            )
            allowed_codes = _pilot_city_codes()
            if allowed_codes is not None:
                stmt = stmt.where(Location.city_code.in_(sorted(allowed_codes)))
        if location_id:
            stmt = stmt.where(Service.location_id == location_id)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def create_counter(self, data: CounterCreate) -> Counter:
        """Creates and persists a counter under a service."""
        # Verify service exists
        await self.get_service(data.service_id)

        counter = Counter(
            service_id=data.service_id,
            name=data.name,
            status=data.status.value,
        )
        self.session.add(counter)
        await self.session.commit()
        await self.session.refresh(counter)
        return counter

    async def list_counters(
        self, service_id: uuid.UUID | None = None, limit: int = 100
    ) -> list[Counter]:
        """Lists counters, optionally filtered by service."""
        stmt = select(Counter).order_by(Counter.name.asc()).limit(min(max(1, limit), 100))
        if _is_restricted_public_env():
            stmt = (
                stmt.join(Service, Counter.service_id == Service.id)
                .join(Location, Service.location_id == Location.id)
                .where(
                    Service.data_provenance != DataProvenance.SIMULATED,
                    Service.publication_status == PublicationStatus.PUBLISHED,
                    Service.is_archived.is_(False),
                    Location.data_provenance != DataProvenance.SIMULATED,
                    Location.publication_status == PublicationStatus.PUBLISHED,
                    Location.is_archived.is_(False),
                )
            )
            allowed_codes = _pilot_city_codes()
            if allowed_codes is not None:
                stmt = stmt.where(Location.city_code.in_(sorted(allowed_codes)))
        if service_id:
            stmt = stmt.where(Counter.service_id == service_id)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())
