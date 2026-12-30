"""City-independent Civic Directory service with provenance, visibility, and audit controls."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    DataProvenance,
    FacilityOwnership,
    LocationCategory,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
    VerificationStatus,
)
from app.domain.exceptions import (
    ConflictError,
    DomainError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)
from app.domain.models import DirectoryAuditLog, Location, Service, User
from app.schemas.directory import (
    AdminDirectorySummaryResponse,
    AdminFacilityCreate,
    AdminFacilityResponse,
    AdminFacilityUpdate,
    AdminPublicationUpdateRequest,
    AdminServiceCreate,
    AdminServiceResponse,
    AdminServiceUpdate,
    AdminVerificationReviewRequest,
    DirectoryAuditLogResponse,
    DirectoryCitySummary,
    DirectoryFacilityPublic,
    DirectoryServicePublic,
    PaginatedResponse,
    slugify_identifier,
)


def _escape_like(term: str) -> str:
    """Escapes SQL LIKE wildcards so user queries are treated literally."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def is_city_allowed_for_public(city_code: str) -> bool:
    """Returns True when city_code passes configured DIRECTORY_PUBLIC_CITIES allowlist."""
    allowed_codes = _allowed_public_city_codes()
    if allowed_codes is None:
        return True
    return city_code in allowed_codes


def is_publicly_visible_in_restricted_env(
    location: Location, service: Service | None = None
) -> bool:
    """Checks visibility, archival, provenance, and pilot-city rules for staging/production."""
    if (
        location.is_archived
        or location.publication_status != PublicationStatus.PUBLISHED
        or location.data_provenance == DataProvenance.SIMULATED
        or not is_city_allowed_for_public(location.city_code)
    ):
        return False
    if service is not None and (
        service.is_archived
        or service.publication_status != PublicationStatus.PUBLISHED
        or service.data_provenance == DataProvenance.SIMULATED
    ):
        return False
    return True


def is_live_queue_eligible(location: Location, service: Service | None = None) -> bool:
    """Authoritative live-queue eligibility shared across directory flags and queue checks.

    Checks parent facility and optional child service state, publication, provenance,
    partnership, availability, and configured pilot-city restrictions.
    """
    if (
        location.is_archived
        or location.status != LocationStatus.ACTIVE
        or location.publication_status != PublicationStatus.PUBLISHED
        or location.data_provenance == DataProvenance.SIMULATED
        or location.partnership_status != PartnershipStatus.ACTIVE_PARTNER
        or not is_city_allowed_for_public(location.city_code)
    ):
        return False
    if service is not None and (
        service.is_archived
        or service.status != ServiceStatus.ACTIVE
        or service.publication_status != PublicationStatus.PUBLISHED
        or service.data_provenance == DataProvenance.SIMULATED
        or service.availability_status
        in (
            ServiceAvailabilityStatus.DISCONTINUED,
            ServiceAvailabilityStatus.TEMPORARILY_UNAVAILABLE,
            ServiceAvailabilityStatus.PAUSED,
        )
    ):
        return False
    return True


def _allowed_public_city_codes() -> set[str] | None:
    """Returns configured pilot city_code allowlist, or None when unrestricted."""
    settings = get_settings()
    configured = [c.strip() for c in settings.DIRECTORY_PUBLIC_CITIES if c.strip()]
    if not configured:
        return None
    return {slugify_identifier(c, fallback="") for c in configured if slugify_identifier(c, "")}


def _allow_simulated_in_public(include_simulated: bool) -> bool:
    """Resolves whether simulated records may be returned on public directory APIs.

    Strictly forbidden in production and staging environments.
    """
    settings = get_settings()
    if settings.ENVIRONMENT in ("production", "staging"):
        if include_simulated:
            raise OperationNotPermittedError(
                "Simulated records cannot be requested in staging or production environments."
            )
        return False
    return bool(include_simulated or settings.DIRECTORY_ALLOW_SIMULATED_PUBLIC)


def _to_public_facility(location: Location, services_count: int) -> DirectoryFacilityPublic:
    is_sim = location.data_provenance == DataProvenance.SIMULATED
    is_vp = (
        not is_sim
        and location.partnership_status == PartnershipStatus.ACTIVE_PARTNER
        and location.verification_status == VerificationStatus.VERIFIED
    )
    return DirectoryFacilityPublic(
        id=location.id,
        slug=location.slug,
        name=location.name,
        category=location.category,
        address=location.address,
        city=location.city,
        city_code=location.city_code,
        state=location.state,
        state_code=location.state_code,
        timezone=location.timezone,
        latitude=location.latitude,
        longitude=location.longitude,
        status=location.status,
        ownership_type=location.ownership_type,
        verification_status=location.verification_status,
        partnership_status=location.partnership_status,
        data_provenance=location.data_provenance,
        is_simulated=is_sim,
        is_verified_partner=is_vp,
        live_queue_enabled=is_live_queue_eligible(location),
        source_title=location.source_title,
        source_url=location.source_url,
        last_verified_at=location.last_verified_at,
        website_url=location.website_url,
        contact_phone=location.contact_phone,
        contact_email=location.contact_email,
        services_count=services_count,
        created_at=location.created_at,
        updated_at=location.updated_at,
    )


def _to_public_service(service: Service, location: Location) -> DirectoryServicePublic:
    is_sim = (
        service.data_provenance == DataProvenance.SIMULATED
        or location.data_provenance == DataProvenance.SIMULATED
    )
    return DirectoryServicePublic(
        id=service.id,
        location_id=service.location_id,
        name=service.name,
        description=service.description,
        status=service.status,
        availability_status=service.availability_status,
        verification_status=service.verification_status,
        data_provenance=service.data_provenance,
        is_simulated=is_sim,
        live_queue_enabled=is_live_queue_eligible(location, service),
        source_title=service.source_title,
        source_url=service.source_url,
        last_verified_at=service.last_verified_at,
        created_at=service.created_at,
        updated_at=service.updated_at,
    )


def _to_admin_facility(location: Location, services_count: int) -> AdminFacilityResponse:
    return AdminFacilityResponse(
        id=location.id,
        slug=location.slug,
        name=location.name,
        category=location.category,
        address=location.address,
        city=location.city,
        city_code=location.city_code,
        state=location.state,
        state_code=location.state_code,
        timezone=location.timezone,
        latitude=location.latitude,
        longitude=location.longitude,
        status=location.status,
        ownership_type=location.ownership_type,
        verification_status=location.verification_status,
        partnership_status=location.partnership_status,
        publication_status=location.publication_status,
        data_provenance=location.data_provenance,
        source_title=location.source_title,
        source_url=location.source_url,
        last_verified_at=location.last_verified_at,
        verified_by_user_id=location.verified_by_user_id,
        website_url=location.website_url,
        contact_phone=location.contact_phone,
        contact_email=location.contact_email,
        is_archived=location.is_archived,
        services_count=services_count,
        created_at=location.created_at,
        updated_at=location.updated_at,
    )


class DirectoryService:
    """Service layer powering public discovery and ADMIN directory governance."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    async def _generate_unique_slug(
        self, city: str, name: str, requested_slug: str | None = None
    ) -> str:
        if requested_slug:
            existing = (
                await self.session.execute(
                    select(Location.id).where(Location.slug == requested_slug)
                )
            ).scalar_one_or_none()
            if existing is not None:
                raise ConflictError(f"Facility slug '{requested_slug}' is already in use.")
            return requested_slug

        base = slugify_identifier(f"{city}-{name}", fallback="facility")[:240]
        candidate = base
        counter = 2
        while True:
            existing = (
                await self.session.execute(select(Location.id).where(Location.slug == candidate))
            ).scalar_one_or_none()
            if existing is None:
                return candidate
            candidate = f"{base}-{counter}"
            counter += 1

    async def _record_audit(
        self,
        *,
        actor_user_id: uuid.UUID,
        entity_type: str,
        entity_id: uuid.UUID,
        action: str,
        changes: dict[str, Any],
        note: str | None = None,
    ) -> None:
        self.session.add(
            DirectoryAuditLog(
                actor_user_id=actor_user_id,
                entity_type=entity_type,
                entity_id=entity_id,
                action=action,
                changes=changes,
                note=note,
            )
        )

    async def _service_counts_map(
        self, location_ids: list[uuid.UUID], *, public_only: bool, include_simulated: bool
    ) -> dict[uuid.UUID, int]:
        if not location_ids:
            return {}
        conditions = [Service.location_id.in_(location_ids)]
        if public_only:
            conditions.extend(
                [
                    Service.publication_status == PublicationStatus.PUBLISHED,
                    Service.is_archived.is_(False),
                ]
            )
            if not include_simulated:
                conditions.append(Service.data_provenance != DataProvenance.SIMULATED)
        stmt = (
            select(Service.location_id, func.count(Service.id))
            .where(*conditions)
            .group_by(Service.location_id)
        )
        rows = (await self.session.execute(stmt)).all()
        return {row[0]: int(row[1]) for row in rows}

    def _public_location_conditions(self, *, include_simulated: bool) -> list[Any]:
        conditions: list[Any] = [
            Location.publication_status == PublicationStatus.PUBLISHED,
            Location.is_archived.is_(False),
        ]
        if not include_simulated:
            conditions.append(Location.data_provenance != DataProvenance.SIMULATED)
        allowed_codes = _allowed_public_city_codes()
        if allowed_codes is not None:
            conditions.append(Location.city_code.in_(sorted(allowed_codes)))
        return conditions

    # ------------------------------------------------------------------
    # Public Citizen Directory
    # ------------------------------------------------------------------
    async def list_public_cities(
        self, *, include_simulated: bool = False
    ) -> list[DirectoryCitySummary]:
        allow_sim = _allow_simulated_in_public(include_simulated)
        conditions = self._public_location_conditions(include_simulated=allow_sim)
        stmt = (
            select(
                Location.city,
                Location.city_code,
                Location.state,
                Location.state_code,
                func.count(Location.id).label("facility_count"),
            )
            .where(*conditions)
            .group_by(Location.city, Location.city_code, Location.state, Location.state_code)
            .order_by(Location.city_code.asc(), Location.state_code.asc())
        )
        rows = (await self.session.execute(stmt)).all()
        return [
            DirectoryCitySummary(
                city=row[0],
                city_code=row[1],
                state=row[2],
                state_code=row[3],
                facility_count=int(row[4]),
            )
            for row in rows
        ]

    async def list_public_facilities(
        self,
        *,
        city: str | None = None,
        state: str | None = None,
        q: str | None = None,
        category: LocationCategory | None = None,
        ownership_type: FacilityOwnership | None = None,
        verification_status: VerificationStatus | None = None,
        partnership_status: PartnershipStatus | None = None,
        include_simulated: bool = False,
        limit: int = 20,
        offset: int = 0,
    ) -> PaginatedResponse[DirectoryFacilityPublic]:
        allow_sim = _allow_simulated_in_public(include_simulated)
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)

        conditions = self._public_location_conditions(include_simulated=allow_sim)

        if city and city.strip():
            city_norm = slugify_identifier(city, fallback="")
            conditions.append(
                or_(
                    Location.city_code == city_norm,
                    func.lower(Location.city) == city.strip().lower(),
                )
            )
        if state and state.strip():
            state_norm = slugify_identifier(state, fallback="")
            conditions.append(
                or_(
                    Location.state_code == state_norm,
                    func.lower(Location.state) == state.strip().lower(),
                )
            )
        if category is not None:
            conditions.append(Location.category == category.value)
        if ownership_type is not None:
            conditions.append(Location.ownership_type == ownership_type.value)
        if verification_status is not None:
            conditions.append(Location.verification_status == verification_status.value)
        if partnership_status is not None:
            conditions.append(Location.partnership_status == partnership_status.value)
        if q and q.strip():
            pattern = f"%{_escape_like(q.strip().lower())}%"
            svc_conditions = [
                Service.location_id == Location.id,
                Service.publication_status == PublicationStatus.PUBLISHED,
                Service.is_archived.is_(False),
                func.lower(Service.name).like(pattern, escape="\\"),
            ]
            if not allow_sim:
                svc_conditions.append(Service.data_provenance != DataProvenance.SIMULATED)
            conditions.append(
                or_(
                    func.lower(Location.name).like(pattern, escape="\\"),
                    func.lower(Location.address).like(pattern, escape="\\"),
                    exists(select(Service.id).where(and_(*svc_conditions))),
                )
            )

        count_stmt = select(func.count(Location.id)).where(*conditions)
        total = int((await self.session.execute(count_stmt)).scalar_one())

        data_stmt = (
            select(Location)
            .where(*conditions)
            .order_by(Location.city_code.asc(), Location.name.asc(), Location.id.asc())
            .limit(bounded_limit)
            .offset(bounded_offset)
        )
        locations = list((await self.session.execute(data_stmt)).scalars().all())
        counts = await self._service_counts_map(
            [loc.id for loc in locations], public_only=True, include_simulated=allow_sim
        )
        return PaginatedResponse(
            items=[_to_public_facility(loc, counts.get(loc.id, 0)) for loc in locations],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def get_public_facility_by_slug(
        self, slug: str, *, include_simulated: bool = False
    ) -> DirectoryFacilityPublic:
        allow_sim = _allow_simulated_in_public(include_simulated)
        conditions = [
            Location.slug == slug.strip().lower(),
            *self._public_location_conditions(include_simulated=allow_sim),
        ]
        location = (
            await self.session.execute(select(Location).where(*conditions))
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", slug)
        counts = await self._service_counts_map(
            [location.id], public_only=True, include_simulated=allow_sim
        )
        return _to_public_facility(location, counts.get(location.id, 0))

    async def list_public_facility_services(
        self,
        slug: str,
        *,
        include_simulated: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[DirectoryServicePublic]:
        allow_sim = _allow_simulated_in_public(include_simulated)
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)

        loc_conditions = [
            Location.slug == slug.strip().lower(),
            *self._public_location_conditions(include_simulated=allow_sim),
        ]
        location = (
            await self.session.execute(select(Location).where(*loc_conditions))
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", slug)

        svc_conditions: list[Any] = [
            Service.location_id == location.id,
            Service.publication_status == PublicationStatus.PUBLISHED,
            Service.is_archived.is_(False),
        ]
        if not allow_sim:
            svc_conditions.append(Service.data_provenance != DataProvenance.SIMULATED)

        total = int(
            (
                await self.session.execute(select(func.count(Service.id)).where(*svc_conditions))
            ).scalar_one()
        )
        services = list(
            (
                await self.session.execute(
                    select(Service)
                    .where(*svc_conditions)
                    .order_by(Service.name.asc(), Service.id.asc())
                    .limit(bounded_limit)
                    .offset(bounded_offset)
                )
            )
            .scalars()
            .all()
        )
        return PaginatedResponse(
            items=[_to_public_service(svc, location) for svc in services],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    # ------------------------------------------------------------------
    # Administrative Directory Management (ADMIN only)
    # ------------------------------------------------------------------
    async def admin_list_facilities(
        self,
        *,
        city: str | None = None,
        q: str | None = None,
        category: LocationCategory | None = None,
        ownership_type: FacilityOwnership | None = None,
        verification_status: VerificationStatus | None = None,
        partnership_status: PartnershipStatus | None = None,
        publication_status: PublicationStatus | None = None,
        data_provenance: DataProvenance | None = None,
        include_archived: bool = True,
        include_simulated: bool = True,
        limit: int = 20,
        offset: int = 0,
    ) -> PaginatedResponse[AdminFacilityResponse]:
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)
        conditions: list[Any] = []
        if not include_archived:
            conditions.append(Location.is_archived.is_(False))
        if not include_simulated:
            conditions.append(Location.data_provenance != DataProvenance.SIMULATED)
        if city and city.strip():
            city_norm = slugify_identifier(city, fallback="")
            conditions.append(
                or_(
                    Location.city_code == city_norm,
                    func.lower(Location.city) == city.strip().lower(),
                )
            )
        if category is not None:
            conditions.append(Location.category == category.value)
        if ownership_type is not None:
            conditions.append(Location.ownership_type == ownership_type.value)
        if verification_status is not None:
            conditions.append(Location.verification_status == verification_status.value)
        if partnership_status is not None:
            conditions.append(Location.partnership_status == partnership_status.value)
        if publication_status is not None:
            conditions.append(Location.publication_status == publication_status.value)
        if data_provenance is not None:
            conditions.append(Location.data_provenance == data_provenance.value)
        if q and q.strip():
            pattern = f"%{_escape_like(q.strip().lower())}%"
            conditions.append(
                or_(
                    func.lower(Location.name).like(pattern, escape="\\"),
                    func.lower(Location.slug).like(pattern, escape="\\"),
                    func.lower(Location.address).like(pattern, escape="\\"),
                )
            )

        count_stmt = select(func.count(Location.id))
        data_stmt = select(Location)
        if conditions:
            count_stmt = count_stmt.where(*conditions)
            data_stmt = data_stmt.where(*conditions)

        total = int((await self.session.execute(count_stmt)).scalar_one())
        locations = list(
            (
                await self.session.execute(
                    data_stmt.order_by(
                        Location.city_code.asc(), Location.name.asc(), Location.id.asc()
                    )
                    .limit(bounded_limit)
                    .offset(bounded_offset)
                )
            )
            .scalars()
            .all()
        )
        counts = await self._service_counts_map(
            [loc.id for loc in locations], public_only=False, include_simulated=True
        )
        return PaginatedResponse(
            items=[_to_admin_facility(loc, counts.get(loc.id, 0)) for loc in locations],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def admin_get_facility(self, facility_id: uuid.UUID) -> AdminFacilityResponse:
        location = (
            await self.session.execute(select(Location).where(Location.id == facility_id))
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", str(facility_id))
        counts = await self._service_counts_map(
            [location.id], public_only=False, include_simulated=True
        )
        return _to_admin_facility(location, counts.get(location.id, 0))

    async def admin_create_facility(
        self, data: AdminFacilityCreate, *, actor_user_id: uuid.UUID
    ) -> AdminFacilityResponse:
        settings = get_settings()
        if (
            settings.ENVIRONMENT in ("production", "staging")
            and data.data_provenance == DataProvenance.SIMULATED
        ):
            raise OperationNotPermittedError(
                "Simulated facilities cannot be created in staging or production environments."
            )

        slug = await self._generate_unique_slug(data.city, data.name, data.slug)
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
            source_title=data.source_title,
            source_url=data.source_url,
            website_url=data.website_url,
            contact_phone=data.contact_phone,
            contact_email=data.contact_email,
            is_archived=False,
        )
        self.session.add(location)
        try:
            await self.session.flush()
        except IntegrityError as exc:
            await self.session.rollback()
            raise ConflictError(f"Facility slug '{slug}' is already in use.") from exc

        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="facility",
            entity_id=location.id,
            action="facility.created",
            changes={
                "slug": location.slug,
                "name": location.name,
                "city": location.city,
                "ownership_type": location.ownership_type,
                "data_provenance": location.data_provenance,
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(location)
        return _to_admin_facility(location, 0)

    async def admin_update_facility(
        self,
        facility_id: uuid.UUID,
        data: AdminFacilityUpdate,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminFacilityResponse:
        location = (
            await self.session.execute(
                select(Location)
                .where(Location.id == facility_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", str(facility_id))

        settings = get_settings()
        updates = data.model_dump(exclude_unset=True)
        note = updates.pop("note", None)
        if not updates:
            counts = await self._service_counts_map(
                [location.id], public_only=False, include_simulated=True
            )
            return _to_admin_facility(location, counts.get(location.id, 0))

        if (
            "data_provenance" in updates
            and updates["data_provenance"] == DataProvenance.SIMULATED
            and settings.ENVIRONMENT in ("production", "staging")
        ):
            raise OperationNotPermittedError(
                "Simulated provenance cannot be assigned in staging or production environments."
            )
        if (
            "data_provenance" in updates
            and updates["data_provenance"] == DataProvenance.SIMULATED
            and location.verification_status == VerificationStatus.VERIFIED
        ):
            raise DomainError(
                "Cannot mark a verified facility as simulated without resetting verification."
            )
        if "slug" in updates and updates["slug"] and updates["slug"] != location.slug:
            existing = (
                await self.session.execute(
                    select(Location.id).where(
                        Location.slug == updates["slug"], Location.id != facility_id
                    )
                )
            ).scalar_one_or_none()
            if existing is not None:
                raise ConflictError(f"Facility slug '{updates['slug']}' is already in use.")

        changes: dict[str, Any] = {}
        for field, val in updates.items():
            serialized = val.value if hasattr(val, "value") else val
            old_val = getattr(location, field)
            if old_val != serialized:
                changes[field] = {"from": old_val, "to": serialized}
                setattr(location, field, serialized)

        if "city" in updates and updates["city"]:
            location.city_code = slugify_identifier(updates["city"], fallback="city")
        if "state" in updates and updates["state"]:
            location.state_code = slugify_identifier(updates["state"], fallback="state")

        if changes:
            await self._record_audit(
                actor_user_id=actor_user_id,
                entity_type="facility",
                entity_id=location.id,
                action="facility.updated",
                changes=changes,
                note=note,
            )
        await self.session.commit()
        await self.session.refresh(location)
        counts = await self._service_counts_map(
            [location.id], public_only=False, include_simulated=True
        )
        return _to_admin_facility(location, counts.get(location.id, 0))

    async def admin_review_facility(
        self,
        facility_id: uuid.UUID,
        data: AdminVerificationReviewRequest,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminFacilityResponse:
        location = (
            await self.session.execute(
                select(Location)
                .where(Location.id == facility_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", str(facility_id))

        if location.updated_at is None:
            raise ConflictError(
                "Facility version timestamp is unavailable. Refresh and retry review."
            )
        current_ts = (
            location.updated_at
            if location.updated_at.tzinfo is not None
            else location.updated_at.replace(tzinfo=UTC)
        ).astimezone(UTC)
        expected_ts = data.expected_updated_at.astimezone(UTC)
        if current_ts != expected_ts:
            raise ConflictError(
                "This facility was updated by another reviewer. Refresh and review "
                "the latest details before saving."
            )

        target_status = data.verification_status
        if target_status == VerificationStatus.VERIFIED:
            if location.data_provenance == DataProvenance.SIMULATED:
                raise DomainError(
                    "Simulated facilities cannot be marked as verified real-world listings."
                )
            eff_title = data.source_title or location.source_title
            eff_url = data.source_url or location.source_url
            if not eff_title or not eff_url:
                raise DomainError("Verifying a facility requires both source_title and source_url.")
            location.source_title = eff_title
            location.source_url = eff_url
            location.last_verified_at = datetime.now(UTC)
            location.verified_by_user_id = actor_user_id
        else:
            if data.source_title is not None:
                location.source_title = data.source_title
            if data.source_url is not None:
                location.source_url = data.source_url

        prev_status = location.verification_status
        location.verification_status = target_status.value
        # Advance updated_at strictly monotonically at UTC microsecond precision
        # so rapid consecutive reviews never reuse the same optimistic version token.
        next_ts = datetime.now(UTC)
        if next_ts <= current_ts:
            next_ts = current_ts + timedelta(microseconds=1)
        location.updated_at = next_ts
        # Explicitly NEVER alter partnership_status here.
        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="facility",
            entity_id=location.id,
            action="facility.reviewed",
            changes={
                "verification_status": {"from": prev_status, "to": location.verification_status},
                "source_title": location.source_title,
                "source_url": location.source_url,
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(location)
        counts = await self._service_counts_map(
            [location.id], public_only=False, include_simulated=True
        )
        return _to_admin_facility(location, counts.get(location.id, 0))

    async def admin_set_facility_publication(
        self,
        facility_id: uuid.UUID,
        data: AdminPublicationUpdateRequest,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminFacilityResponse:
        location = (
            await self.session.execute(
                select(Location)
                .where(Location.id == facility_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", str(facility_id))

        settings = get_settings()
        target = data.publication_status
        if (
            target == PublicationStatus.PUBLISHED
            and location.data_provenance == DataProvenance.SIMULATED
            and settings.ENVIRONMENT in ("production", "staging")
        ):
            raise OperationNotPermittedError(
                "Simulated facilities cannot be published in staging or production environments."
            )

        prev_pub = location.publication_status
        prev_archived = location.is_archived
        if target == PublicationStatus.ARCHIVED:
            location.publication_status = PublicationStatus.ARCHIVED
            location.is_archived = True
            location.status = LocationStatus.INACTIVE
            action = "facility.archived"
        elif target == PublicationStatus.PUBLISHED:
            location.publication_status = PublicationStatus.PUBLISHED
            location.is_archived = False
            action = "facility.published"
        else:
            location.publication_status = PublicationStatus.DRAFT
            location.is_archived = False
            action = "facility.unpublished"

        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="facility",
            entity_id=location.id,
            action=action,
            changes={
                "publication_status": {"from": prev_pub, "to": location.publication_status},
                "is_archived": {"from": prev_archived, "to": location.is_archived},
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(location)
        counts = await self._service_counts_map(
            [location.id], public_only=False, include_simulated=True
        )
        return _to_admin_facility(location, counts.get(location.id, 0))

    async def admin_create_service(
        self,
        facility_id: uuid.UUID,
        data: AdminServiceCreate,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminServiceResponse:
        location = (
            await self.session.execute(
                select(Location)
                .where(Location.id == facility_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Facility", str(facility_id))

        settings = get_settings()
        if (
            settings.ENVIRONMENT in ("production", "staging")
            and data.data_provenance == DataProvenance.SIMULATED
        ):
            raise OperationNotPermittedError(
                "Simulated services cannot be created in staging or production environments."
            )

        svc = Service(
            location_id=facility_id,
            name=data.name,
            description=data.description,
            status=data.status.value,
            publication_status=PublicationStatus.DRAFT,
            data_provenance=data.data_provenance.value,
            verification_status=VerificationStatus.UNVERIFIED,
            availability_status=data.availability_status.value,
            source_title=data.source_title,
            source_url=data.source_url,
            is_archived=False,
        )
        self.session.add(svc)
        await self.session.flush()
        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="service",
            entity_id=svc.id,
            action="service.created",
            changes={
                "location_id": str(facility_id),
                "name": svc.name,
                "data_provenance": svc.data_provenance,
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(svc)
        return AdminServiceResponse.model_validate(svc)

    async def admin_update_service(
        self,
        service_id: uuid.UUID,
        data: AdminServiceUpdate,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminServiceResponse:
        svc = (
            await self.session.execute(
                select(Service)
                .where(Service.id == service_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not svc:
            raise ResourceNotFoundError("Service", str(service_id))

        settings = get_settings()
        updates = data.model_dump(exclude_unset=True)
        note = updates.pop("note", None)
        if (
            "data_provenance" in updates
            and updates["data_provenance"] == DataProvenance.SIMULATED
            and settings.ENVIRONMENT in ("production", "staging")
        ):
            raise OperationNotPermittedError(
                "Simulated provenance cannot be assigned in staging or production environments."
            )
        if (
            "data_provenance" in updates
            and updates["data_provenance"] == DataProvenance.SIMULATED
            and svc.verification_status == VerificationStatus.VERIFIED
        ):
            raise DomainError(
                "Cannot mark a verified service as simulated without resetting verification."
            )

        changes: dict[str, Any] = {}
        for field, val in updates.items():
            serialized = val.value if hasattr(val, "value") else val
            old_val = getattr(svc, field)
            if old_val != serialized:
                changes[field] = {"from": old_val, "to": serialized}
                setattr(svc, field, serialized)

        if changes:
            await self._record_audit(
                actor_user_id=actor_user_id,
                entity_type="service",
                entity_id=svc.id,
                action="service.updated",
                changes=changes,
                note=note,
            )
        await self.session.commit()
        await self.session.refresh(svc)
        return AdminServiceResponse.model_validate(svc)

    async def admin_review_service(
        self,
        service_id: uuid.UUID,
        data: AdminVerificationReviewRequest,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminServiceResponse:
        svc = (
            await self.session.execute(
                select(Service)
                .where(Service.id == service_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not svc:
            raise ResourceNotFoundError("Service", str(service_id))

        if svc.updated_at is None:
            raise ConflictError(
                "Service version timestamp is unavailable. Refresh and retry review."
            )
        current_ts = (
            svc.updated_at
            if svc.updated_at.tzinfo is not None
            else svc.updated_at.replace(tzinfo=UTC)
        ).astimezone(UTC)
        expected_ts = data.expected_updated_at.astimezone(UTC)
        if current_ts != expected_ts:
            raise ConflictError(
                "This service was updated by another reviewer. Refresh and review "
                "the latest details before saving."
            )

        target_status = data.verification_status
        if target_status == VerificationStatus.VERIFIED:
            if svc.data_provenance == DataProvenance.SIMULATED:
                raise DomainError(
                    "Simulated services cannot be marked as verified real-world listings."
                )
            eff_title = data.source_title or svc.source_title
            eff_url = data.source_url or svc.source_url
            if not eff_title or not eff_url:
                raise DomainError("Verifying a service requires both source_title and source_url.")
            svc.source_title = eff_title
            svc.source_url = eff_url
            svc.last_verified_at = datetime.now(UTC)
            svc.verified_by_user_id = actor_user_id
        else:
            if data.source_title is not None:
                svc.source_title = data.source_title
            if data.source_url is not None:
                svc.source_url = data.source_url

        prev_status = svc.verification_status
        svc.verification_status = target_status.value
        next_ts = datetime.now(UTC)
        if next_ts <= current_ts:
            next_ts = current_ts + timedelta(microseconds=1)
        svc.updated_at = next_ts
        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="service",
            entity_id=svc.id,
            action="service.reviewed",
            changes={
                "verification_status": {"from": prev_status, "to": svc.verification_status},
                "source_title": svc.source_title,
                "source_url": svc.source_url,
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(svc)
        return AdminServiceResponse.model_validate(svc)

    async def admin_set_service_publication(
        self,
        service_id: uuid.UUID,
        data: AdminPublicationUpdateRequest,
        *,
        actor_user_id: uuid.UUID,
    ) -> AdminServiceResponse:
        svc = (
            await self.session.execute(
                select(Service)
                .where(Service.id == service_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not svc:
            raise ResourceNotFoundError("Service", str(service_id))

        settings = get_settings()
        target = data.publication_status
        if (
            target == PublicationStatus.PUBLISHED
            and svc.data_provenance == DataProvenance.SIMULATED
            and settings.ENVIRONMENT in ("production", "staging")
        ):
            raise OperationNotPermittedError(
                "Simulated services cannot be published in staging or production environments."
            )

        prev_pub = svc.publication_status
        prev_archived = svc.is_archived
        if target == PublicationStatus.ARCHIVED:
            svc.publication_status = PublicationStatus.ARCHIVED
            svc.is_archived = True
            svc.status = ServiceStatus.INACTIVE
            action = "service.archived"
        elif target == PublicationStatus.PUBLISHED:
            svc.publication_status = PublicationStatus.PUBLISHED
            svc.is_archived = False
            action = "service.published"
        else:
            svc.publication_status = PublicationStatus.DRAFT
            svc.is_archived = False
            action = "service.unpublished"

        await self._record_audit(
            actor_user_id=actor_user_id,
            entity_type="service",
            entity_id=svc.id,
            action=action,
            changes={
                "publication_status": {"from": prev_pub, "to": svc.publication_status},
                "is_archived": {"from": prev_archived, "to": svc.is_archived},
            },
            note=data.note,
        )
        await self.session.commit()
        await self.session.refresh(svc)
        return AdminServiceResponse.model_validate(svc)

    async def admin_get_directory_summary(self) -> AdminDirectorySummaryResponse:
        """Computes exact database-level aggregate directory KPIs without pagination.

        Simulated fixtures (`data_provenance == 'simulated'`) are strictly excluded
        from real operational counts and reported separately in `simulated_facilities`.
        """
        allowed_codes = _allowed_public_city_codes()
        city_public_cond = (
            Location.city_code.in_(allowed_codes)
            if allowed_codes is not None
            else Location.city_code.isnot(None)
        )

        is_real = Location.data_provenance != DataProvenance.SIMULATED
        is_not_archived = Location.is_archived.is_(False)
        is_archived = or_(
            Location.is_archived.is_(True),
            Location.publication_status == PublicationStatus.ARCHIVED,
        )
        has_eligible_service = exists(
            select(1).where(
                and_(
                    Service.location_id == Location.id,
                    Service.is_archived.is_(False),
                    Service.status == ServiceStatus.ACTIVE,
                    Service.publication_status == PublicationStatus.PUBLISHED,
                    Service.data_provenance != DataProvenance.SIMULATED,
                    Service.availability_status.notin_(
                        (
                            ServiceAvailabilityStatus.DISCONTINUED,
                            ServiceAvailabilityStatus.TEMPORARILY_UNAVAILABLE,
                            ServiceAvailabilityStatus.PAUSED,
                        )
                    ),
                )
            )
        )

        agg_stmt = select(
            func.count(Location.id).filter(is_real).label("total_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.publication_status == PublicationStatus.PUBLISHED,
                )
            )
            .label("published_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.publication_status == PublicationStatus.PUBLISHED,
                    city_public_cond,
                )
            )
            .label("publicly_visible_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.publication_status == PublicationStatus.DRAFT,
                )
            )
            .label("draft_facilities"),
            func.count(Location.id).filter(and_(is_real, is_archived)).label("archived_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.verification_status == VerificationStatus.UNVERIFIED,
                )
            )
            .label("unverified_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.verification_status == VerificationStatus.IN_REVIEW,
                )
            )
            .label("in_review_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.verification_status == VerificationStatus.NEEDS_REVERIFICATION,
                )
            )
            .label("needs_reverification_facilities"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.verification_status.in_(
                        (
                            VerificationStatus.UNVERIFIED,
                            VerificationStatus.IN_REVIEW,
                            VerificationStatus.NEEDS_REVERIFICATION,
                        )
                    ),
                )
            )
            .label("verification_workload"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.partnership_status == PartnershipStatus.ACTIVE_PARTNER,
                )
            )
            .label("active_partners"),
            func.count(Location.id)
            .filter(
                and_(
                    is_real,
                    is_not_archived,
                    Location.status == LocationStatus.ACTIVE,
                    Location.publication_status == PublicationStatus.PUBLISHED,
                    Location.partnership_status == PartnershipStatus.ACTIVE_PARTNER,
                    city_public_cond,
                    has_eligible_service,
                )
            )
            .label("live_queue_eligible_facilities"),
            func.count(Location.id)
            .filter(Location.data_provenance == DataProvenance.SIMULATED)
            .label("simulated_facilities"),
        )
        row = (await self.session.execute(agg_stmt)).one()
        pending_staff = int(
            (
                await self.session.execute(
                    select(func.count(User.id)).where(User.is_active.is_(False))
                )
            ).scalar_one()
        )

        return AdminDirectorySummaryResponse(
            total_facilities=int(row.total_facilities or 0),
            published_facilities=int(row.published_facilities or 0),
            publicly_visible_facilities=int(row.publicly_visible_facilities or 0),
            draft_facilities=int(row.draft_facilities or 0),
            archived_facilities=int(row.archived_facilities or 0),
            unverified_facilities=int(row.unverified_facilities or 0),
            in_review_facilities=int(row.in_review_facilities or 0),
            needs_reverification_facilities=int(row.needs_reverification_facilities or 0),
            verification_workload=int(row.verification_workload or 0),
            active_partners=int(row.active_partners or 0),
            live_queue_eligible_facilities=int(row.live_queue_eligible_facilities or 0),
            simulated_facilities=int(row.simulated_facilities or 0),
            pending_staff_approvals=pending_staff,
            public_city_allowlist_active=allowed_codes is not None,
        )

    async def admin_list_facility_services(
        self,
        facility_id: uuid.UUID,
        *,
        include_archived: bool = True,
        include_simulated: bool = True,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[AdminServiceResponse]:
        """Lists services under a facility across draft, published, and archived states."""
        facility_exists = (
            await self.session.execute(select(Location.id).where(Location.id == facility_id))
        ).scalar_one_or_none()
        if not facility_exists:
            raise ResourceNotFoundError("Location", str(facility_id))

        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)
        conditions: list[Any] = [Service.location_id == facility_id]
        if not include_archived:
            conditions.append(Service.is_archived.is_(False))
        if not include_simulated:
            conditions.append(Service.data_provenance != DataProvenance.SIMULATED)

        total = int(
            (
                await self.session.execute(select(func.count(Service.id)).where(*conditions))
            ).scalar_one()
        )
        rows = list(
            (
                await self.session.execute(
                    select(Service)
                    .where(*conditions)
                    .order_by(
                        Service.is_archived.asc(),
                        Service.created_at.desc(),
                        Service.id.asc(),
                    )
                    .limit(bounded_limit)
                    .offset(bounded_offset)
                )
            )
            .scalars()
            .all()
        )
        return PaginatedResponse(
            items=[AdminServiceResponse.model_validate(s) for s in rows],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def admin_list_audit_logs(
        self,
        *,
        entity_type: str | None = None,
        entity_id: uuid.UUID | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[DirectoryAuditLogResponse]:
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)
        conditions: list[Any] = []
        if entity_type:
            conditions.append(DirectoryAuditLog.entity_type == entity_type.strip().lower())
        if entity_id:
            conditions.append(DirectoryAuditLog.entity_id == entity_id)

        count_stmt = select(func.count(DirectoryAuditLog.id))
        data_stmt = select(DirectoryAuditLog)
        if conditions:
            count_stmt = count_stmt.where(*conditions)
            data_stmt = data_stmt.where(*conditions)

        total = int((await self.session.execute(count_stmt)).scalar_one())
        rows = list(
            (
                await self.session.execute(
                    data_stmt.order_by(
                        DirectoryAuditLog.created_at.desc(), DirectoryAuditLog.id.asc()
                    )
                    .limit(bounded_limit)
                    .offset(bounded_offset)
                )
            )
            .scalars()
            .all()
        )
        return PaginatedResponse(
            items=[DirectoryAuditLogResponse.model_validate(row) for row in rows],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def admin_list_audit_logs_with_provenance(
        self,
        *,
        entity_type: str | None = None,
        entity_id: uuid.UUID | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedResponse[DirectoryAuditLogResponse]:
        """Returns immutable audit rows enriched with read-only entity provenance metadata."""
        page = await self.admin_list_audit_logs(
            entity_type=entity_type,
            entity_id=entity_id,
            limit=limit,
            offset=offset,
        )
        fac_ids = {r.entity_id for r in page.items if r.entity_type == "facility"}
        svc_ids = {r.entity_id for r in page.items if r.entity_type == "service"}

        fac_prov: dict[uuid.UUID, str] = {}
        if fac_ids:
            fac_rows = (
                await self.session.execute(
                    select(Location.id, Location.data_provenance).where(Location.id.in_(fac_ids))
                )
            ).all()
            fac_prov = {row[0]: row[1] for row in fac_rows}

        svc_prov: dict[uuid.UUID, tuple[str, str | None]] = {}
        if svc_ids:
            svc_rows = (
                await self.session.execute(
                    select(Service.id, Service.data_provenance, Location.data_provenance)
                    .join(Location, Location.id == Service.location_id)
                    .where(Service.id.in_(svc_ids))
                )
            ).all()
            svc_prov = {row[0]: (row[1], row[2]) for row in svc_rows}

        enriched: list[DirectoryAuditLogResponse] = []
        for row in page.items:
            provenance: str | None = None
            is_sim: bool | None = None
            prov_source: str = "unknown"

            # Prefer immutable event-level provenance when recorded at mutation time.
            chg_prov = row.changes.get("data_provenance") if isinstance(row.changes, dict) else None
            if isinstance(chg_prov, str):
                provenance = chg_prov
                is_sim = chg_prov == DataProvenance.SIMULATED
                prov_source = "event"
            elif isinstance(chg_prov, dict) and isinstance(chg_prov.get("to"), str):
                provenance = chg_prov["to"]
                is_sim = chg_prov["to"] == DataProvenance.SIMULATED
                prov_source = "event"
            # Otherwise fall back to the entity's CURRENT record provenance (clearly labeled).
            elif row.entity_type == "facility" and row.entity_id in fac_prov:
                provenance = fac_prov[row.entity_id]
                is_sim = provenance == DataProvenance.SIMULATED
                prov_source = "current_record"
            elif row.entity_type == "service" and row.entity_id in svc_prov:
                s_prov, p_prov = svc_prov[row.entity_id]
                provenance = s_prov
                is_sim = s_prov == DataProvenance.SIMULATED or p_prov == DataProvenance.SIMULATED
                prov_source = "current_record"

            enriched.append(
                row.model_copy(
                    update={
                        "data_provenance": provenance,
                        "is_simulated": is_sim,
                        "provenance_source": prov_source,
                    }
                )
            )

        return PaginatedResponse(
            items=enriched,
            total=page.total,
            limit=page.limit,
            offset=page.offset,
        )
