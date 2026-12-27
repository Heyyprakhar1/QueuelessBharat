"""Secure facility-scoped display credential management and PII-free board service."""

import hashlib
import hmac
import re
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlparse

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.domain.enums import (
    CounterStatus,
    DataProvenance,
    LocationStatus,
    PartnershipStatus,
    PublicationStatus,
    QueueSessionStatus,
    ServiceAvailabilityStatus,
    ServiceStatus,
)
from app.domain.exceptions import (
    ConflictError,
    DomainError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)
from app.domain.models import (
    Counter,
    DirectoryAuditLog,
    FacilityDisplayToken,
    Location,
    QueueSession,
    Service,
    User,
)
from app.schemas.display import (
    DisplayBoardCallItem,
    DisplayBoardCounts,
    DisplayBoardFacility,
    DisplayBoardLimits,
    DisplayBoardResponse,
    DisplayBoardServiceSummary,
    DisplayBoardWaitingItem,
    DisplayEligibilityBlocker,
    DisplayModeLiteral,
    DisplayServiceOption,
    DisplayTokenCreateRequest,
    DisplayTokenInventoryResponse,
    DisplayTokenItemResponse,
    DisplayTokenRevokeRequest,
    DisplayTokenRotateRequest,
    DisplayTokenSecretResponse,
)
from app.services.access_scope_service import AccessScopeService
from app.services.directory_service import is_city_allowed_for_public, is_live_queue_eligible
from app.services.provenance import is_simulated_environment

DISPLAY_TOKEN_PREFIX = "qbd_"
DISPLAY_TOKEN_RANDOM_BYTES = 32  # 256 bits of CSPRNG entropy
DISPLAY_TOKEN_PATTERN = re.compile(r"^qbd_[A-Za-z0-9_-]{43}$")

MAX_ACTIVE_DISPLAY_TOKENS = 10
DEFAULT_DISPLAY_EXPIRY_DAYS = 7
MAX_DISPLAY_EXPIRY_DAYS = 30
DISPLAY_REFRESH_INTERVAL_SECONDS = 5
DISPLAY_STALE_AFTER_SECONDS = 20

# Strict bounded response & query caps
MAX_BOARD_SERVICES = 25
MAX_BOARD_CALLING = 12
MAX_BOARD_IN_SERVICE = 12
MAX_BOARD_WAITING = 20
LAST_SEEN_UPDATE_INTERVAL_SECONDS = 30


class InvalidDisplayCredentialError(Exception):
    """Raised when a presented display token is malformed, unknown, expired, or revoked."""


class DisplayIneligibleError(Exception):
    """Raised when a facility or allowlisted service fails live or preview eligibility."""


def generate_display_token() -> str:
    """Generates a cryptographically random qbd_ credential with 256 bits of entropy."""
    return f"{DISPLAY_TOKEN_PREFIX}{secrets.token_urlsafe(DISPLAY_TOKEN_RANDOM_BYTES)}"


def is_valid_display_token_format(raw_token: str | None) -> bool:
    """Strictly checks token prefix, length, and URL-safe base64 character set."""
    if not raw_token or not isinstance(raw_token, str):
        return False
    return bool(DISPLAY_TOKEN_PATTERN.match(raw_token))


def hash_display_token(raw_token: str) -> str:
    """Computes lowercase hex SHA-256 hash of the display credential."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def evaluate_live_facility_blockers(location: Location) -> list[DisplayEligibilityBlocker]:
    """Returns understandable blocking reasons when a facility is not live-display eligible."""
    blockers: list[DisplayEligibilityBlocker] = []
    if location.is_archived:
        blockers.append(
            DisplayEligibilityBlocker(
                code="facility_archived",
                message="This facility listing is archived and cannot run a live public display.",
            )
        )
    if location.status != LocationStatus.ACTIVE:
        blockers.append(
            DisplayEligibilityBlocker(
                code="facility_inactive",
                message="This facility is currently inactive or suspended.",
            )
        )
    if location.data_provenance == DataProvenance.SIMULATED:
        blockers.append(
            DisplayEligibilityBlocker(
                code="simulated_facility",
                message=(
                    "Simulated fixture facilities cannot issue live displays. "
                    "Use Preview mode in allowed development or test environments."
                ),
            )
        )
    if location.partnership_status != PartnershipStatus.ACTIVE_PARTNER:
        blockers.append(
            DisplayEligibilityBlocker(
                code="partnership_not_active",
                message=(
                    f"Partnership status is '{location.partnership_status.replace('_', ' ')}'; "
                    "an active partnership is required for live public displays."
                ),
            )
        )
    if location.publication_status != PublicationStatus.PUBLISHED:
        blockers.append(
            DisplayEligibilityBlocker(
                code="facility_unpublished",
                message=(
                    f"Facility listing is '{location.publication_status}'; "
                    "it must be published in the public directory before going live."
                ),
            )
        )
    if not is_city_allowed_for_public(location.city_code):
        blockers.append(
            DisplayEligibilityBlocker(
                code="city_restricted",
                message=(
                    "This facility's city is outside the currently enabled public directory "
                    "rollout allowlist."
                ),
            )
        )
    return blockers


def evaluate_preview_facility_blockers(location: Location) -> list[DisplayEligibilityBlocker]:
    """Returns blocking reasons when simulated preview displays are not allowed."""
    blockers: list[DisplayEligibilityBlocker] = []
    if not is_simulated_environment():
        blockers.append(
            DisplayEligibilityBlocker(
                code="preview_env_disabled",
                message=(
                    "Preview display mode is disabled in this environment "
                    "(allowed only in development and test)."
                ),
            )
        )
    if location.is_archived:
        blockers.append(
            DisplayEligibilityBlocker(
                code="facility_archived",
                message="Archived facilities cannot serve preview displays.",
            )
        )
    if location.status != LocationStatus.ACTIVE:
        blockers.append(
            DisplayEligibilityBlocker(
                code="facility_inactive",
                message="Inactive facilities cannot serve preview displays.",
            )
        )
    if location.data_provenance != DataProvenance.SIMULATED:
        blockers.append(
            DisplayEligibilityBlocker(
                code="not_simulated_fixture",
                message="Preview displays are strictly restricted to simulated fixture facilities.",
            )
        )
    return blockers


def is_preview_service_eligible(location: Location, service: Service) -> bool:
    """Checks whether a service can appear on a dev/test simulated preview board."""
    if not is_simulated_environment():
        return False
    if (
        location.is_archived
        or location.status != LocationStatus.ACTIVE
        or location.data_provenance != DataProvenance.SIMULATED
    ):
        return False
    if (
        service.is_archived
        or service.status != ServiceStatus.ACTIVE
        or service.data_provenance != DataProvenance.SIMULATED
        or service.availability_status
        in (
            ServiceAvailabilityStatus.DISCONTINUED,
            ServiceAvailabilityStatus.TEMPORARILY_UNAVAILABLE,
            ServiceAvailabilityStatus.PAUSED,
        )
    ):
        return False
    return True


def _resolve_display_origin_meta() -> tuple[str | None, str, str | None]:
    """Resolves validated DISPLAY_BASE_URL metadata without trusting Host headers."""
    settings = get_settings()
    base = (settings.DISPLAY_BASE_URL or "").strip() or None
    if not base:
        return (
            None,
            "unconfigured",
            (
                "No trusted DISPLAY_BASE_URL is configured on the server. "
                "Links use the current browser origin; verify they are reachable "
                "from target screens."
            ),
        )
    parsed = urlparse(base)
    host = (parsed.hostname or "").lower()
    # Denylist classifying unspecified/loopback host as local_only, not a listener bind.
    if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or host.endswith(".local"):  # nosec B104
        return (
            base,
            "local_only",
            "Local-only link: works only on this device, not on another waiting-room TV or tablet.",
        )
    if parsed.scheme == "https":
        return base, "public_https", None
    return (
        base,
        "configured_http",
        "Unencrypted HTTP origin configured (development/internal use only; "
        "HTTPS required in production).",
    )


def _token_status(tok: FacilityDisplayToken, now: datetime) -> str:
    if tok.revoked_at is not None:
        return "revoked"
    if tok.expires_at <= now:
        return "expired"
    return "active"


def _parse_allowed_service_ids(raw: Any) -> list[uuid.UUID]:
    if not raw or not isinstance(raw, list):
        return []
    out: list[uuid.UUID] = []
    for item in raw:
        try:
            out.append(uuid.UUID(str(item)))
        except (ValueError, TypeError):
            continue
    return out


class DisplayService:
    """Manages display tokens and serves PII-free public queue board snapshots."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.access = AccessScopeService(session)

    async def _record_audit(
        self,
        *,
        actor_user_id: uuid.UUID,
        token_id: uuid.UUID,
        action: str,
        changes: dict[str, Any],
        note: str | None = None,
    ) -> None:
        # Defense-in-depth: guarantee neither secrets nor hashes ever enter audit metadata.
        sanitized = {
            k: v
            for k, v in changes.items()
            if k not in {"token", "token_hash", "raw_token", "secret", "credential"}
        }
        self.session.add(
            DirectoryAuditLog(
                actor_user_id=actor_user_id,
                entity_type="display_token",
                entity_id=token_id,
                action=action,
                changes=sanitized,
                note=note,
            )
        )

    async def _lock_facility(self, facility_id: uuid.UUID) -> Location:
        location = (
            await self.session.execute(
                select(Location).where(Location.id == facility_id).with_for_update()
            )
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Location", str(facility_id))
        return location

    async def _validate_services_for_mode(
        self,
        *,
        location: Location,
        service_ids: list[uuid.UUID],
        mode: DisplayModeLiteral,
    ) -> list[Service]:
        if not service_ids:
            return []
        rows = list(
            (await self.session.execute(select(Service).where(Service.id.in_(service_ids))))
            .scalars()
            .all()
        )
        by_id = {s.id: s for s in rows}
        ordered: list[Service] = []
        for sid in service_ids:
            svc = by_id.get(sid)
            if not svc:
                raise ResourceNotFoundError("Service", str(sid))
            if svc.location_id != location.id:
                raise OperationNotPermittedError(
                    "Forbidden: Selected service does not belong to this facility."
                )
            if mode == "live":
                if not is_live_queue_eligible(location, svc):
                    raise DomainError(
                        f"Service '{svc.name}' is not currently eligible for live public display."
                    )
            else:
                if not is_preview_service_eligible(location, svc):
                    raise DomainError(
                        f"Service '{svc.name}' is not eligible for simulated preview display."
                    )
            ordered.append(svc)
        return ordered

    def _to_item_response(
        self,
        tok: FacilityDisplayToken,
        service_names_by_id: dict[uuid.UUID, str],
        now: datetime,
    ) -> DisplayTokenItemResponse:
        allowed_ids = _parse_allowed_service_ids(tok.allowed_service_ids)
        return DisplayTokenItemResponse(
            id=tok.id,
            location_id=tok.location_id,
            label=tok.label,
            mode=tok.mode,  # type: ignore[arg-type]
            allowed_service_ids=allowed_ids,
            allowed_service_names=[
                service_names_by_id.get(sid, "Unavailable service") for sid in allowed_ids
            ],
            status=_token_status(tok, now),  # type: ignore[arg-type]
            created_at=tok.created_at,
            expires_at=tok.expires_at,
            last_seen_at=tok.last_seen_at,
            revoked_at=tok.revoked_at,
            revoked_reason=tok.revoked_reason,
            rotated_from_token_id=tok.rotated_from_token_id,
        )

    # ------------------------------------------------------------------
    # Management APIs (ADMIN or active FACILITY_MANAGER of facility)
    # ------------------------------------------------------------------
    async def list_display_tokens(
        self,
        *,
        facility_id: uuid.UUID,
        actor: User,
        include_inactive: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> DisplayTokenInventoryResponse:
        await self.access.require_facility_manager(actor, facility_id)
        location = (
            await self.session.execute(select(Location).where(Location.id == facility_id))
        ).scalar_one_or_none()
        if not location:
            raise ResourceNotFoundError("Location", str(facility_id))

        now = datetime.now(UTC)
        bounded_limit = min(max(1, limit), 100)
        bounded_offset = max(0, offset)

        services = list(
            (
                await self.session.execute(
                    select(Service)
                    .where(Service.location_id == facility_id)
                    .order_by(Service.is_archived.asc(), Service.name.asc(), Service.id.asc())
                )
            )
            .scalars()
            .all()
        )
        service_names_by_id = {s.id: s.name for s in services}

        active_count = int(
            (
                await self.session.execute(
                    select(func.count(FacilityDisplayToken.id)).where(
                        FacilityDisplayToken.location_id == facility_id,
                        FacilityDisplayToken.revoked_at.is_(None),
                        FacilityDisplayToken.expires_at > now,
                    )
                )
            ).scalar_one()
        )

        conditions = [FacilityDisplayToken.location_id == facility_id]
        if not include_inactive:
            conditions.append(FacilityDisplayToken.revoked_at.is_(None))
            conditions.append(FacilityDisplayToken.expires_at > now)

        total = int(
            (
                await self.session.execute(
                    select(func.count(FacilityDisplayToken.id)).where(*conditions)
                )
            ).scalar_one()
        )
        tokens = list(
            (
                await self.session.execute(
                    select(FacilityDisplayToken)
                    .where(*conditions)
                    .order_by(
                        FacilityDisplayToken.created_at.desc(),
                        FacilityDisplayToken.id.desc(),
                    )
                    .limit(bounded_limit)
                    .offset(bounded_offset)
                )
            )
            .scalars()
            .all()
        )

        live_blockers = evaluate_live_facility_blockers(location)
        preview_blockers = evaluate_preview_facility_blockers(location)
        origin_url, origin_scope, origin_warning = _resolve_display_origin_meta()

        return DisplayTokenInventoryResponse(
            facility_id=location.id,
            facility_name=location.name,
            data_provenance=location.data_provenance,
            partnership_status=location.partnership_status,
            publication_status=location.publication_status,
            facility_status=location.status,
            live_eligible=len(live_blockers) == 0,
            live_blockers=live_blockers,
            preview_environment_allowed=is_simulated_environment(),
            preview_eligible=len(preview_blockers) == 0,
            preview_blockers=preview_blockers,
            display_base_url=origin_url,
            display_origin_scope=origin_scope,  # type: ignore[arg-type]
            display_origin_warning=origin_warning,
            active_count=active_count,
            max_active_tokens=MAX_ACTIVE_DISPLAY_TOKENS,
            default_expiry_days=DEFAULT_DISPLAY_EXPIRY_DAYS,
            max_expiry_days=MAX_DISPLAY_EXPIRY_DAYS,
            services=[
                DisplayServiceOption(
                    id=s.id,
                    name=s.name,
                    status=s.status,
                    availability_status=s.availability_status,
                    publication_status=s.publication_status,
                    data_provenance=s.data_provenance,
                    is_archived=s.is_archived,
                    live_eligible=is_live_queue_eligible(location, s),
                    preview_eligible=is_preview_service_eligible(location, s),
                )
                for s in services
            ],
            items=[self._to_item_response(t, service_names_by_id, now) for t in tokens],
            total=total,
            limit=bounded_limit,
            offset=bounded_offset,
        )

    async def create_display_token(
        self,
        *,
        facility_id: uuid.UUID,
        data: DisplayTokenCreateRequest,
        actor: User,
    ) -> DisplayTokenSecretResponse:
        await self.access.require_facility_manager(actor, facility_id)
        location = await self._lock_facility(facility_id)

        if data.mode == "preview":
            blockers = evaluate_preview_facility_blockers(location)
            if blockers:
                if not is_simulated_environment():
                    raise OperationNotPermittedError(blockers[0].message)
                raise DomainError(blockers[0].message)
        else:
            blockers = evaluate_live_facility_blockers(location)
            if blockers:
                raise DomainError(blockers[0].message)

        validated_services = await self._validate_services_for_mode(
            location=location,
            service_ids=data.allowed_service_ids,
            mode=data.mode,
        )

        now = datetime.now(UTC)
        active_count = int(
            (
                await self.session.execute(
                    select(func.count(FacilityDisplayToken.id)).where(
                        FacilityDisplayToken.location_id == facility_id,
                        FacilityDisplayToken.revoked_at.is_(None),
                        FacilityDisplayToken.expires_at > now,
                    )
                )
            ).scalar_one()
        )
        if active_count >= MAX_ACTIVE_DISPLAY_TOKENS:
            raise ConflictError(
                f"Maximum of {MAX_ACTIVE_DISPLAY_TOKENS} active display credentials per facility "
                "reached. Revoke or rotate an existing screen credential first."
            )

        raw_token = generate_display_token()
        token_hash = hash_display_token(raw_token)
        expires_at = now + timedelta(days=data.expires_in_days)
        allowed_strs = [str(s.id) for s in validated_services]

        tok = FacilityDisplayToken(
            id=uuid.uuid4(),
            location_id=facility_id,
            label=data.label,
            token_hash=token_hash,
            mode=data.mode,
            allowed_service_ids=allowed_strs,
            created_by_user_id=actor.id,
            created_at=now,
            expires_at=expires_at,
        )
        self.session.add(tok)
        await self.session.flush()

        await self._record_audit(
            actor_user_id=actor.id,
            token_id=tok.id,
            action="display_token.created",
            changes={
                "location_id": str(facility_id),
                "label": tok.label,
                "mode": tok.mode,
                "allowed_service_ids": allowed_strs,
                "expires_at": expires_at.isoformat(),
                "expires_in_days": data.expires_in_days,
            },
        )
        await self.session.commit()
        await self.session.refresh(tok)

        service_names = {s.id: s.name for s in validated_services}
        origin_url, origin_scope, origin_warning = _resolve_display_origin_meta()
        return DisplayTokenSecretResponse(
            credential=self._to_item_response(tok, service_names, now),
            token=raw_token,
            display_base_url=origin_url,
            display_origin_scope=origin_scope,  # type: ignore[arg-type]
            display_origin_warning=origin_warning,
        )

    async def rotate_display_token(
        self,
        *,
        facility_id: uuid.UUID,
        token_id: uuid.UUID,
        data: DisplayTokenRotateRequest,
        actor: User,
    ) -> DisplayTokenSecretResponse:
        await self.access.require_facility_manager(actor, facility_id)
        location = await self._lock_facility(facility_id)

        old_tok = (
            await self.session.execute(
                select(FacilityDisplayToken)
                .where(
                    FacilityDisplayToken.id == token_id,
                    FacilityDisplayToken.location_id == facility_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if not old_tok:
            raise ResourceNotFoundError("DisplayToken", str(token_id))

        now = datetime.now(UTC)
        if old_tok.revoked_at is not None:
            raise ConflictError("Revoked display credentials cannot be rotated.")
        if old_tok.expires_at <= now:
            raise ConflictError("Expired display credentials cannot be rotated. Create a new one.")

        mode: DisplayModeLiteral = old_tok.mode  # type: ignore[assignment]
        if mode == "preview":
            blockers = evaluate_preview_facility_blockers(location)
            if blockers:
                if not is_simulated_environment():
                    raise OperationNotPermittedError(blockers[0].message)
                raise DomainError(blockers[0].message)
        else:
            blockers = evaluate_live_facility_blockers(location)
            if blockers:
                raise DomainError(blockers[0].message)

        allowed_ids = _parse_allowed_service_ids(old_tok.allowed_service_ids)
        validated_services = await self._validate_services_for_mode(
            location=location,
            service_ids=allowed_ids,
            mode=mode,
        )

        # Atomic invalidation of previous credential + issuance of replacement
        old_tok.revoked_at = now
        old_tok.revoked_by_user_id = actor.id
        old_tok.revoked_reason = "rotated"

        raw_token = generate_display_token()
        token_hash = hash_display_token(raw_token)
        new_label = data.label if data.label is not None else old_tok.label
        expires_at = now + timedelta(days=data.expires_in_days)
        allowed_strs = [str(s.id) for s in validated_services]

        new_tok = FacilityDisplayToken(
            id=uuid.uuid4(),
            location_id=facility_id,
            label=new_label,
            token_hash=token_hash,
            mode=mode,
            allowed_service_ids=allowed_strs,
            created_by_user_id=actor.id,
            rotated_from_token_id=old_tok.id,
            created_at=now,
            expires_at=expires_at,
        )
        self.session.add(new_tok)
        await self.session.flush()

        await self._record_audit(
            actor_user_id=actor.id,
            token_id=new_tok.id,
            action="display_token.rotated",
            changes={
                "location_id": str(facility_id),
                "rotated_from_token_id": str(old_tok.id),
                "label": new_tok.label,
                "mode": new_tok.mode,
                "allowed_service_ids": allowed_strs,
                "expires_at": expires_at.isoformat(),
                "expires_in_days": data.expires_in_days,
            },
        )
        await self.session.commit()
        await self.session.refresh(new_tok)

        service_names = {s.id: s.name for s in validated_services}
        origin_url, origin_scope, origin_warning = _resolve_display_origin_meta()
        return DisplayTokenSecretResponse(
            credential=self._to_item_response(new_tok, service_names, now),
            token=raw_token,
            display_base_url=origin_url,
            display_origin_scope=origin_scope,  # type: ignore[arg-type]
            display_origin_warning=origin_warning,
        )

    async def revoke_display_token(
        self,
        *,
        facility_id: uuid.UUID,
        token_id: uuid.UUID,
        data: DisplayTokenRevokeRequest,
        actor: User,
    ) -> DisplayTokenItemResponse:
        await self.access.require_facility_manager(actor, facility_id)
        await self._lock_facility(facility_id)

        tok = (
            await self.session.execute(
                select(FacilityDisplayToken)
                .where(
                    FacilityDisplayToken.id == token_id,
                    FacilityDisplayToken.location_id == facility_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if not tok:
            raise ResourceNotFoundError("DisplayToken", str(token_id))

        now = datetime.now(UTC)
        if tok.revoked_at is None:
            tok.revoked_at = now
            tok.revoked_by_user_id = actor.id
            tok.revoked_reason = (data.reason or "manual_revocation")[:255]
            await self._record_audit(
                actor_user_id=actor.id,
                token_id=tok.id,
                action="display_token.revoked",
                changes={
                    "location_id": str(facility_id),
                    "label": tok.label,
                    "mode": tok.mode,
                    "reason": tok.revoked_reason,
                },
                note=data.reason,
            )
            await self.session.commit()
            await self.session.refresh(tok)

        allowed_ids = _parse_allowed_service_ids(tok.allowed_service_ids)
        service_names: dict[uuid.UUID, str] = {}
        if allowed_ids:
            rows = (
                await self.session.execute(
                    select(Service.id, Service.name).where(Service.id.in_(allowed_ids))
                )
            ).all()
            service_names = {r[0]: r[1] for r in rows}

        return self._to_item_response(tok, service_names, now)

    # ------------------------------------------------------------------
    # Public Read-Only Display Board API (X-Display-Token)
    # ------------------------------------------------------------------
    async def get_public_display_board(self, raw_token: str | None) -> DisplayBoardResponse:
        """Validates X-Display-Token and returns strictly allowlisted, PII-free queue data."""
        if not is_valid_display_token_format(raw_token):
            raise InvalidDisplayCredentialError("Invalid, expired, or revoked display credential.")

        presented_hash = hash_display_token(raw_token)  # type: ignore[arg-type]
        now = datetime.now(UTC)

        tok = (
            await self.session.execute(
                select(FacilityDisplayToken).where(
                    FacilityDisplayToken.token_hash == presented_hash
                )
            )
        ).scalar_one_or_none()
        if tok is None or not hmac.compare_digest(tok.token_hash, presented_hash):
            raise InvalidDisplayCredentialError("Invalid, expired, or revoked display credential.")
        if tok.revoked_at is not None or tok.expires_at <= now:
            raise InvalidDisplayCredentialError("Invalid, expired, or revoked display credential.")

        location = (
            await self.session.execute(select(Location).where(Location.id == tok.location_id))
        ).scalar_one_or_none()
        if location is None:
            raise DisplayIneligibleError("Display is currently unavailable for this facility.")

        mode: DisplayModeLiteral = tok.mode  # type: ignore[assignment]
        if mode == "preview":
            env = get_settings().ENVIRONMENT
            if env in ("production", "staging") or not is_simulated_environment():
                raise DisplayIneligibleError("Preview displays are disabled in this environment.")
            if evaluate_preview_facility_blockers(location):
                raise DisplayIneligibleError(
                    "Preview display is currently unavailable for this facility."
                )
        else:
            if not is_live_queue_eligible(location):
                raise DisplayIneligibleError(
                    "Live display is unavailable because this facility is no longer eligible."
                )

        allowed_ids = _parse_allowed_service_ids(tok.allowed_service_ids)
        svc_stmt = (
            select(Service)
            .where(Service.location_id == location.id)
            .order_by(Service.name.asc(), Service.id.asc())
        )
        if allowed_ids:
            svc_stmt = svc_stmt.where(Service.id.in_(allowed_ids))
        svc_stmt = svc_stmt.limit(MAX_BOARD_SERVICES)
        candidate_services = list((await self.session.execute(svc_stmt)).scalars().all())

        # If explicitly allowlisted services were deleted, moved, or lost eligibility: fail closed.
        if allowed_ids:
            found_ids = {s.id for s in candidate_services}
            if len(found_ids) != len(set(allowed_ids)):
                raise DisplayIneligibleError(
                    "One or more configured services for this display are no longer available."
                )
            for s in candidate_services:
                eligible = (
                    is_preview_service_eligible(location, s)
                    if mode == "preview"
                    else is_live_queue_eligible(location, s)
                )
                if not eligible:
                    raise DisplayIneligibleError(
                        "One or more configured services for this display are no longer eligible."
                    )
            eligible_services = candidate_services
        else:
            eligible_services = [
                s
                for s in candidate_services
                if (
                    is_preview_service_eligible(location, s)
                    if mode == "preview"
                    else is_live_queue_eligible(location, s)
                )
            ]

        # Throttled last_seen_at update to avoid lock contention during 5s polling.
        cutoff = now - timedelta(seconds=LAST_SEEN_UPDATE_INTERVAL_SECONDS)
        await self.session.execute(
            update(FacilityDisplayToken)
            .where(
                FacilityDisplayToken.id == tok.id,
                (
                    FacilityDisplayToken.last_seen_at.is_(None)
                    | (FacilityDisplayToken.last_seen_at < cutoff)
                ),
            )
            .values(last_seen_at=now)
        )
        await self.session.commit()

        eligible_service_ids = [s.id for s in eligible_services]
        service_names = {s.id: s.name for s in eligible_services}

        now_calling_items: list[DisplayBoardCallItem] = []
        in_service_items: list[DisplayBoardCallItem] = []
        next_waiting_items: list[DisplayBoardWaitingItem] = []
        waiting_counts: dict[uuid.UUID, int] = {}
        active_counter_counts: dict[uuid.UUID, int] = {}
        total_now_calling = 0
        total_in_service = 0

        if eligible_service_ids:
            # 0. Exact totals across eligible services for truthful overflow indicators
            status_totals_rows = (
                await self.session.execute(
                    select(QueueSession.status, func.count(QueueSession.id))
                    .where(
                        QueueSession.service_id.in_(eligible_service_ids),
                        QueueSession.status.in_(
                            (QueueSessionStatus.CALLED, QueueSessionStatus.IN_SERVICE)
                        ),
                    )
                    .group_by(QueueSession.status)
                )
            ).all()
            status_totals = {r[0]: int(r[1]) for r in status_totals_rows}
            total_now_calling = status_totals.get(QueueSessionStatus.CALLED, 0)
            total_in_service = status_totals.get(QueueSessionStatus.IN_SERVICE, 0)

            # 1. NOW CALLING (CALLED): matches queue_service ordering (called_at DESC, id ASC)
            called_rows = (
                await self.session.execute(
                    select(QueueSession.token_code, QueueSession.service_id, Counter.name)
                    .outerjoin(Counter, QueueSession.active_counter_id == Counter.id)
                    .where(
                        QueueSession.service_id.in_(eligible_service_ids),
                        QueueSession.status == QueueSessionStatus.CALLED,
                    )
                    .order_by(QueueSession.called_at.desc().nullslast(), QueueSession.id.asc())
                    .limit(MAX_BOARD_CALLING)
                )
            ).all()
            now_calling_items = [
                DisplayBoardCallItem(
                    token_code=row[0],
                    service_name=service_names.get(row[1], ""),
                    counter_label=row[2],
                )
                for row in called_rows
            ]

            # 2. IN SERVICE: matches queue_service ordering (service_started_at DESC, id ASC)
            in_service_rows = (
                await self.session.execute(
                    select(QueueSession.token_code, QueueSession.service_id, Counter.name)
                    .outerjoin(Counter, QueueSession.active_counter_id == Counter.id)
                    .where(
                        QueueSession.service_id.in_(eligible_service_ids),
                        QueueSession.status == QueueSessionStatus.IN_SERVICE,
                    )
                    .order_by(
                        QueueSession.service_started_at.desc().nullslast(),
                        QueueSession.id.asc(),
                    )
                    .limit(MAX_BOARD_IN_SERVICE)
                )
            ).all()
            in_service_items = [
                DisplayBoardCallItem(
                    token_code=row[0],
                    service_name=service_names.get(row[1], ""),
                    counter_label=row[2],
                )
                for row in in_service_rows
            ]

            # 3. NEXT WAITING: FIFO arrival order (checked_in_at ASC, id ASC)
            waiting_rows = (
                await self.session.execute(
                    select(QueueSession.token_code, QueueSession.service_id)
                    .where(
                        QueueSession.service_id.in_(eligible_service_ids),
                        QueueSession.status == QueueSessionStatus.WAITING,
                    )
                    .order_by(QueueSession.checked_in_at.asc(), QueueSession.id.asc())
                    .limit(MAX_BOARD_WAITING)
                )
            ).all()
            next_waiting_items = [
                DisplayBoardWaitingItem(
                    token_code=row[0],
                    service_name=service_names.get(row[1], ""),
                )
                for row in waiting_rows
            ]

            # 4. Bounded per-service waiting and active-counter aggregates
            wc_rows = (
                await self.session.execute(
                    select(QueueSession.service_id, func.count(QueueSession.id))
                    .where(
                        QueueSession.service_id.in_(eligible_service_ids),
                        QueueSession.status == QueueSessionStatus.WAITING,
                    )
                    .group_by(QueueSession.service_id)
                )
            ).all()
            waiting_counts = {r[0]: int(r[1]) for r in wc_rows}

            ac_rows = (
                await self.session.execute(
                    select(Counter.service_id, func.count(Counter.id))
                    .where(
                        Counter.service_id.in_(eligible_service_ids),
                        Counter.status == CounterStatus.ACTIVE,
                    )
                    .group_by(Counter.service_id)
                )
            ).all()
            active_counter_counts = {r[0]: int(r[1]) for r in ac_rows}

        env_name = get_settings().ENVIRONMENT
        return DisplayBoardResponse(
            facility=DisplayBoardFacility(
                name=location.name,
                city=location.city,
                state=location.state,
                timezone=location.timezone,
            ),
            screen_label=tok.label,
            mode=mode,
            is_simulated_preview=(mode == "preview"),
            environment=env_name,
            is_production=(env_name == "production"),
            generated_at=now,
            refresh_interval_seconds=DISPLAY_REFRESH_INTERVAL_SECONDS,
            stale_after_seconds=DISPLAY_STALE_AFTER_SECONDS,
            services=[
                DisplayBoardServiceSummary(
                    name=s.name,
                    waiting_count=waiting_counts.get(s.id, 0),
                    active_counters=active_counter_counts.get(s.id, 0),
                )
                for s in eligible_services
            ],
            now_calling=now_calling_items,
            in_service=in_service_items,
            next_waiting=next_waiting_items,
            counts=DisplayBoardCounts(
                now_calling=total_now_calling,
                in_service=total_in_service,
                waiting=sum(waiting_counts.values()),
            ),
            limits=DisplayBoardLimits(
                now_calling=MAX_BOARD_CALLING,
                in_service=MAX_BOARD_IN_SERVICE,
                waiting=MAX_BOARD_WAITING,
            ),
        )
