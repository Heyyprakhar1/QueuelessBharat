"""Isolated, reproducible local demo environment seeder for ABC College, Muzaffarpur.

SAFETY GUARANTEES:
- Strictly opt-in; never invoked automatically during application startup.
- Fails closed outside explicitly allowlisted local/dev/test environments.
- Never modifies, overwrites, or deletes records outside `abc-college-muzaffarpur`
  and its dedicated `@abc-demo.example` accounts.
- Marks BOTH facility and service as `DataProvenance.SIMULATED` so demo activity
  is isolated from real operational analytics (`FULLY_SIMULATED_FIXTURE`).
- Never stores plaintext display tokens; prints a newly created preview display URL
  fragment once to stdout when `--with-display-token` is passed.

Usage (from `backend/`):
    ENVIRONMENT=development python scripts/seed_demo_abc_college.py seed
    ENVIRONMENT=development python scripts/seed_demo_abc_college.py status
    ENVIRONMENT=development python scripts/seed_demo_abc_college.py reset \
        --confirm-reset-abc-college-demo
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

# Ensure backend root directory is importable when invoked as a script.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts.demo_db_policy import (
    AuthorizedDemoTarget,
    DemoDatabaseAuthorizationError,
    validate_cli_db_confirmation,
    validate_static_database_target,
    verify_live_database_authorization,
)
from scripts.demo_env_policy import DemoEnvironmentError, validate_demo_environment

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.domain.enums import FacilityRole, UserRole
    from app.domain.models import Counter, FacilityMembership, Location, Service, User

# Optional module-level seams for isolated unit tests / monkeypatching.
# Left as None at import time so direct CLI execution never initializes
# `app.core.config.get_settings()` or `app.db.session` before policy validation.
get_settings: Any = None
async_session_factory: Any = None


class DemoPasswordError(ValueError):
    """Static, non-sensitive password configuration error safe to display to users."""


DEMO_FACILITY_SLUG = "abc-college-muzaffarpur"
DEMO_FACILITY_NAME = "ABC College, Muzaffarpur"
DEMO_CITY = "Muzaffarpur"
DEMO_STATE = "Bihar"
DEMO_TIMEZONE = "Asia/Kolkata"
DEMO_SERVICE_NAME = "Bonafide & Student Verification Desk"
DEMO_TOKEN_PREFIX = "BN"
DEMO_COUNTER_NAMES = (
    "Counter 1 - Document Verification",
    "Counter 2 - Certificate Issuance",
)

DEMO_MANAGER_EMAIL = "manager@abc-demo.example"
DEMO_OPERATOR_1_EMAIL = "operator1@abc-demo.example"
DEMO_OPERATOR_2_EMAIL = "operator2@abc-demo.example"
DEMO_CITIZEN_EMAIL = "citizen@abc-demo.example"
DEMO_USER_EMAILS: tuple[str, ...] = (
    DEMO_MANAGER_EMAIL,
    DEMO_OPERATOR_1_EMAIL,
    DEMO_OPERATOR_2_EMAIL,
    DEMO_CITIZEN_EMAIL,
)

DEMO_RESET_CONFIRM_FLAG = "confirm_reset_abc_college_demo"
# Non-production local development passphrase (never permitted outside dev/test).
_LOCAL_DEV_DEFAULT_PASS = "abc-college-demo-local"  # nosec B105


def _load_settings() -> Any:
    """Lazily loads application settings (honoring test monkeypatches)."""
    if get_settings is not None:
        return get_settings()
    from app.core.config import get_settings as _app_get_settings

    return _app_get_settings()


def _load_session_factory() -> Any:
    """Lazily loads async session factory (honoring test monkeypatches)."""
    if async_session_factory is not None:
        return async_session_factory
    from app.db.session import async_session_factory as _app_session_factory

    return _app_session_factory


def _assert_safe_demo_environment() -> str:
    """Fails closed unless ENVIRONMENT is explicitly and consistently allowlisted."""
    backend_root = Path(__file__).resolve().parent.parent
    project_root = backend_root.parent

    # Validate raw declaration sources first so missing/empty/conflicting/malformed
    # values fail closed with sanitized diagnostics before Settings is imported or built.
    validate_demo_environment(project_root=project_root, backend_root=backend_root)

    # Cross-check loaded application settings to ensure consistency with explicit sources.
    settings = _load_settings()
    return validate_demo_environment(
        project_root=project_root,
        backend_root=backend_root,
        settings_environment=getattr(settings, "ENVIRONMENT", None),
        settings_provided=True,
    )


def _assert_safe_demo_database_target(canonical_env: str) -> AuthorizedDemoTarget:
    """Validates explicit local database target before engine/session initialization."""
    backend_root = Path(__file__).resolve().parent.parent
    project_root = backend_root.parent

    # Validate explicit target sources before consulting resolved settings.
    validate_static_database_target(
        canonical_env=canonical_env,
        project_root=project_root,
        backend_root=backend_root,
    )

    settings = _load_settings()
    return validate_static_database_target(
        canonical_env=canonical_env,
        project_root=project_root,
        backend_root=backend_root,
        settings_database_url=getattr(settings, "async_database_url", None),
        settings_provided=True,
    )


def _resolve_demo_password(*, allow_local_default: bool) -> str:
    """Resolves demo account password from env, explicit local default, or TTY prompt."""
    env_pw = (os.getenv("ABC_DEMO_PASSWORD") or "").strip()
    if env_pw:
        if len(env_pw) < 8:
            raise DemoPasswordError("ABC_DEMO_PASSWORD must be at least 8 characters long.")
        return env_pw
    if allow_local_default:
        return _LOCAL_DEV_DEFAULT_PASS
    if sys.stdin.isatty():
        entered = getpass.getpass("Enter local demo password (min 8 chars): ").strip()
        if len(entered) < 8:
            raise DemoPasswordError("Demo password must be at least 8 characters long.")
        return entered
    raise DemoPasswordError(
        "Set ABC_DEMO_PASSWORD (min 8 chars) or pass --use-local-default in local dev."
    )


async def _get_or_create_demo_user(
    session: AsyncSession,
    *,
    email: str,
    full_name: str,
    role: UserRole,
    password: str,
    assigned_service_id: Any = None,
) -> tuple[User, bool]:
    """Creates a demo user if absent; preserves existing credentials if present."""
    from sqlalchemy import select

    from app.core.security import get_password_hash
    from app.domain.models import User

    existing = (await session.execute(select(User).where(User.email == email))).scalars().first()
    if existing:
        return existing, False
    user = User(
        email=email,
        hashed_password=get_password_hash(password),
        full_name=full_name,
        role=role,
        is_active=True,
        assigned_service_id=assigned_service_id,
    )
    session.add(user)
    await session.flush()
    return user, True


async def _ensure_membership(
    session: AsyncSession,
    *,
    location: Location,
    user: User,
    facility_role: FacilityRole,
    assigned_service_id: Any,
    granted_by_id: Any,
) -> tuple[FacilityMembership, bool]:
    from sqlalchemy import select

    from app.domain.models import FacilityMembership

    existing = (
        (
            await session.execute(
                select(FacilityMembership).where(
                    FacilityMembership.location_id == location.id,
                    FacilityMembership.user_id == user.id,
                )
            )
        )
        .scalars()
        .first()
    )
    if existing:
        if not existing.is_active:
            existing.is_active = True
            existing.revoked_at = None
            existing.revoked_by_user_id = None
        existing.facility_role = facility_role
        existing.assigned_service_id = assigned_service_id
        await session.flush()
        return existing, False

    membership = FacilityMembership(
        location_id=location.id,
        user_id=user.id,
        facility_role=facility_role,
        assigned_service_id=assigned_service_id,
        is_active=True,
        granted_by_user_id=granted_by_id,
    )
    session.add(membership)
    await session.flush()
    return membership, True


async def _ensure_counter_assignment(
    session: AsyncSession,
    *,
    counter: Counter,
    membership: FacilityMembership,
    user: User,
    assigned_by_id: Any,
) -> bool:
    from sqlalchemy import select

    from app.domain.models import CounterAssignment

    existing = (
        (
            await session.execute(
                select(CounterAssignment).where(
                    CounterAssignment.user_id == user.id,
                    CounterAssignment.released_at.is_(None),
                )
            )
        )
        .scalars()
        .first()
    )
    if existing:
        return False

    counter_taken = (
        (
            await session.execute(
                select(CounterAssignment).where(
                    CounterAssignment.counter_id == counter.id,
                    CounterAssignment.released_at.is_(None),
                )
            )
        )
        .scalars()
        .first()
    )
    if counter_taken:
        return False

    session.add(
        CounterAssignment(
            counter_id=counter.id,
            facility_membership_id=membership.id,
            user_id=user.id,
            assigned_by_user_id=assigned_by_id,
        )
    )
    await session.flush()
    return True


async def _seed_sample_queue_activity(
    session: AsyncSession,
    *,
    location: Location,
    service: Service,
    counters: list[Counter],
    now: datetime,
) -> dict[str, int]:
    """Seeds minimal realistic FIFO sample activity ONLY when the service has no sessions.

    Creates:
    - 3 completed simulated sessions (with full timestamps, ServiceSession durations,
      and append-only QueueEvent history) so deterministic wait estimates and reports
      work from genuine demo records strictly classified as FULLY_SIMULATED_FIXTURE.
    - 2 active waiting walk-in tokens (BN-001, BN-002) with DailyTokenSequence set to 2
      so the very next check-in allocates BN-003.
    """
    from sqlalchemy import func, select

    from app.domain.enums import ObservationSource, QueueEventType, QueueSessionStatus
    from app.domain.models import (
        DailyTokenSequence,
        QueueEvent,
        QueueSession,
        ServiceSession,
        WaitObservation,
    )

    existing_count = int(
        (
            await session.execute(
                select(func.count())
                .select_from(QueueSession)
                .where(QueueSession.service_id == service.id)
            )
        ).scalar_one()
    )
    if existing_count > 0:
        return {"completed_created": 0, "waiting_created": 0}

    local_tz = ZoneInfo(DEMO_TIMEZONE)
    local_date = now.astimezone(local_tz).date()

    # 1. Three completed sessions from earlier in the current window (durations: 3m, 4m, 3.5m)
    completed_specs = [
        ("BN-D01", 210, 24, counters[0], "Demo Alumni Verification"),
        ("BN-D02", 240, 18, counters[1], "Demo Scholarship Form"),
        ("BN-D03", 180, 12, counters[0], "Demo Bonafide Copy"),
    ]
    for token_code, duration_sec, mins_ago_completed, ctr, label in completed_specs:
        completed_at = now - timedelta(minutes=mins_ago_completed)
        started_at = completed_at - timedelta(seconds=duration_sec)
        called_at = started_at - timedelta(seconds=30)
        checked_in_at = called_at - timedelta(minutes=6)
        qs = QueueSession(
            service_id=service.id,
            user_id=label,
            user_uuid=None,
            token_code=token_code,
            token_sequence=None,
            issued_date=local_date,
            token_is_legacy=False,
            status=QueueSessionStatus.COMPLETED,
            active_counter_id=None,
            checked_in_at=checked_in_at,
            called_at=called_at,
            service_started_at=started_at,
            completed_at=completed_at,
        )
        session.add(qs)
        await session.flush()

        session.add_all(
            [
                QueueEvent(
                    queue_session_id=qs.id,
                    facility_id=location.id,
                    service_id=service.id,
                    counter_id=None,
                    event_type=QueueEventType.CHECKED_IN,
                    event_time=checked_in_at,
                    previous_status=None,
                    new_status=QueueSessionStatus.WAITING,
                    event_metadata={"mode": "simulated", "dataset": DEMO_FACILITY_SLUG},
                ),
                QueueEvent(
                    queue_session_id=qs.id,
                    facility_id=location.id,
                    service_id=service.id,
                    counter_id=ctr.id,
                    event_type=QueueEventType.CALLED,
                    event_time=called_at,
                    previous_status=QueueSessionStatus.WAITING,
                    new_status=QueueSessionStatus.CALLED,
                    event_metadata={"mode": "simulated", "dataset": DEMO_FACILITY_SLUG},
                ),
                QueueEvent(
                    queue_session_id=qs.id,
                    facility_id=location.id,
                    service_id=service.id,
                    counter_id=ctr.id,
                    event_type=QueueEventType.SERVICE_STARTED,
                    event_time=started_at,
                    previous_status=QueueSessionStatus.CALLED,
                    new_status=QueueSessionStatus.IN_SERVICE,
                    event_metadata={"mode": "simulated", "dataset": DEMO_FACILITY_SLUG},
                ),
                QueueEvent(
                    queue_session_id=qs.id,
                    facility_id=location.id,
                    service_id=service.id,
                    counter_id=ctr.id,
                    event_type=QueueEventType.SERVICE_COMPLETED,
                    event_time=completed_at,
                    previous_status=QueueSessionStatus.IN_SERVICE,
                    new_status=QueueSessionStatus.COMPLETED,
                    event_metadata={
                        "mode": "simulated",
                        "dataset": DEMO_FACILITY_SLUG,
                        "duration_seconds": duration_sec,
                    },
                ),
                ServiceSession(
                    queue_session_id=qs.id,
                    service_id=service.id,
                    counter_id=ctr.id,
                    started_at=started_at,
                    completed_at=completed_at,
                    duration_seconds=duration_sec,
                ),
            ]
        )

    # 2. Two active waiting walk-in tokens (BN-001, BN-002)
    waiting_specs = [
        (1, "BN-001", "Demo Walk-in A", 8),
        (2, "BN-002", "Demo Walk-in B", 4),
    ]
    for seq, token_code, label, mins_ago in waiting_specs:
        checked_in_at = now - timedelta(minutes=mins_ago)
        qs_w = QueueSession(
            service_id=service.id,
            user_id=label,
            user_uuid=None,
            token_code=token_code,
            token_sequence=seq,
            issued_date=local_date,
            token_is_legacy=False,
            status=QueueSessionStatus.WAITING,
            checked_in_at=checked_in_at,
        )
        session.add(qs_w)
        await session.flush()
        session.add(
            QueueEvent(
                queue_session_id=qs_w.id,
                facility_id=location.id,
                service_id=service.id,
                event_type=QueueEventType.CHECKED_IN,
                event_time=checked_in_at,
                previous_status=None,
                new_status=QueueSessionStatus.WAITING,
                event_metadata={
                    "mode": "simulated",
                    "dataset": DEMO_FACILITY_SLUG,
                    "walk_in": True,
                },
            )
        )

    # Synchronize DailyTokenSequence so next real check-in gets BN-003.
    seq_row = (
        await session.execute(
            select(DailyTokenSequence).where(
                DailyTokenSequence.service_id == service.id,
                DailyTokenSequence.service_date == local_date,
            )
        )
    ).scalar_one_or_none()
    if seq_row is None:
        session.add(
            DailyTokenSequence(
                service_id=service.id,
                service_date=local_date,
                last_sequence=len(waiting_specs),
            )
        )
    else:
        seq_row.last_sequence = max(seq_row.last_sequence, len(waiting_specs))

    session.add(
        WaitObservation(
            service_id=service.id,
            observed_at=now - timedelta(minutes=2),
            people_ahead=len(waiting_specs),
            reported_wait_minutes=None,
            active_counters=len(counters),
            source=ObservationSource.SYSTEM,
        )
    )
    await session.flush()
    return {"completed_created": len(completed_specs), "waiting_created": len(waiting_specs)}


async def seed_abc_college_demo(
    session: AsyncSession,
    *,
    password: str,
    include_sample_queue: bool = True,
    with_display_token: bool = False,
) -> dict[str, Any]:
    """Idempotently seeds the isolated ABC College, Muzaffarpur demo institution."""
    from sqlalchemy import select

    from app.domain.enums import (
        CounterStatus,
        DataProvenance,
        FacilityOwnership,
        FacilityRole,
        LocationCategory,
        LocationStatus,
        PartnershipStatus,
        PublicationStatus,
        ServiceAvailabilityStatus,
        ServiceStatus,
        UserRole,
        VerificationStatus,
    )
    from app.domain.models import Counter, FacilityDisplayToken, Location, Service
    from app.schemas.directory import slugify_identifier
    from app.services.display_service import generate_display_token, hash_display_token

    now = datetime.now(UTC)

    location = (
        await session.execute(select(Location).where(Location.slug == DEMO_FACILITY_SLUG))
    ).scalar_one_or_none()
    location_created = False
    if location is None:
        location = Location(
            slug=DEMO_FACILITY_SLUG,
            name=DEMO_FACILITY_NAME,
            category=LocationCategory.COLLEGE,
            address="Simulated Demo Campus, Club Road, Muzaffarpur, Bihar 842001",
            city=DEMO_CITY,
            city_code=slugify_identifier(DEMO_CITY),
            state=DEMO_STATE,
            state_code=slugify_identifier(DEMO_STATE),
            timezone=DEMO_TIMEZONE,
            latitude=26.1209,
            longitude=85.3647,
            status=LocationStatus.ACTIVE,
            ownership_type=FacilityOwnership.PRIVATE,
            verification_status=VerificationStatus.UNVERIFIED,
            partnership_status=PartnershipStatus.UNPARTNERED,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.SIMULATED,
            source_title="Local Simulated Demo Dataset (NOT a real institution)",
            operational_support_contact="demo-local-only@abc-demo.example",
            advisory_no_show_minutes=10,
            operating_hours={"mon": [{"open": "10:00", "close": "16:00"}]},
        )
        session.add(location)
        await session.flush()
        location_created = True

    service = (
        (
            await session.execute(
                select(Service).where(
                    Service.location_id == location.id,
                    Service.name == DEMO_SERVICE_NAME,
                )
            )
        )
        .scalars()
        .first()
    )
    service_created = False
    if service is None:
        service = Service(
            location_id=location.id,
            name=DEMO_SERVICE_NAME,
            description=(
                "SIMULATED LOCAL DEMO: Student bonafide certificate and document "
                "verification FIFO desk with two active counters."
            ),
            status=ServiceStatus.ACTIVE,
            availability_status=ServiceAvailabilityStatus.AVAILABLE,
            token_prefix=DEMO_TOKEN_PREFIX,
            verification_status=VerificationStatus.UNVERIFIED,
            publication_status=PublicationStatus.PUBLISHED,
            data_provenance=DataProvenance.SIMULATED,
            source_title="Local Simulated Demo Dataset (NOT a real institution)",
        )
        session.add(service)
        await session.flush()
        service_created = True

    counters: list[Counter] = []
    counters_created = 0
    for c_name in DEMO_COUNTER_NAMES:
        cnt = (
            (
                await session.execute(
                    select(Counter).where(
                        Counter.service_id == service.id,
                        Counter.name == c_name,
                    )
                )
            )
            .scalars()
            .first()
        )
        if cnt is None:
            cnt = Counter(
                service_id=service.id,
                name=c_name,
                status=CounterStatus.ACTIVE,
            )
            session.add(cnt)
            await session.flush()
            counters_created += 1
        counters.append(cnt)

    # Demo accounts (isolated @abc-demo.example domain; preserves existing passwords on re-seed)
    manager, mgr_created = await _get_or_create_demo_user(
        session,
        email=DEMO_MANAGER_EMAIL,
        full_name="ABC Demo Manager",
        role=UserRole.OPERATOR,
        password=password,
        assigned_service_id=None,
    )
    op1, op1_created = await _get_or_create_demo_user(
        session,
        email=DEMO_OPERATOR_1_EMAIL,
        full_name="ABC Demo Operator 1",
        role=UserRole.OPERATOR,
        password=password,
        assigned_service_id=service.id,
    )
    op2, op2_created = await _get_or_create_demo_user(
        session,
        email=DEMO_OPERATOR_2_EMAIL,
        full_name="ABC Demo Operator 2",
        role=UserRole.OPERATOR,
        password=password,
        assigned_service_id=service.id,
    )
    citizen, cit_created = await _get_or_create_demo_user(
        session,
        email=DEMO_CITIZEN_EMAIL,
        full_name="ABC Demo Citizen",
        role=UserRole.CITIZEN,
        password=password,
    )

    mgr_mem, _ = await _ensure_membership(
        session,
        location=location,
        user=manager,
        facility_role=FacilityRole.FACILITY_MANAGER,
        assigned_service_id=None,
        granted_by_id=manager.id,
    )
    op1_mem, _ = await _ensure_membership(
        session,
        location=location,
        user=op1,
        facility_role=FacilityRole.OPERATOR,
        assigned_service_id=service.id,
        granted_by_id=manager.id,
    )
    op2_mem, _ = await _ensure_membership(
        session,
        location=location,
        user=op2,
        facility_role=FacilityRole.OPERATOR,
        assigned_service_id=service.id,
        granted_by_id=manager.id,
    )
    _ = mgr_mem
    await _ensure_counter_assignment(
        session, counter=counters[0], membership=op1_mem, user=op1, assigned_by_id=manager.id
    )
    await _ensure_counter_assignment(
        session, counter=counters[1], membership=op2_mem, user=op2, assigned_by_id=manager.id
    )

    queue_stats = {"completed_created": 0, "waiting_created": 0}
    if include_sample_queue:
        queue_stats = await _seed_sample_queue_activity(
            session, location=location, service=service, counters=counters, now=now
        )

    raw_display_token: str | None = None
    if with_display_token:
        raw_display_token = generate_display_token()
        session.add(
            FacilityDisplayToken(
                location_id=location.id,
                label="ABC Lobby Preview Screen",
                token_hash=hash_display_token(raw_display_token),
                mode="preview",
                allowed_service_ids=[str(service.id)],
                created_by_user_id=manager.id,
                # Strictly < 30 days to satisfy chk_fdt_expiry_max_30d despite clock skew.
                expires_at=now + timedelta(days=14),
            )
        )
        await session.flush()

    return {
        "facility_id": str(location.id),
        "facility_slug": location.slug,
        "facility_created": location_created,
        "service_id": str(service.id),
        "service_created": service_created,
        "counter_ids": [str(c.id) for c in counters],
        "counters_created": counters_created,
        "users_created": {
            DEMO_MANAGER_EMAIL: mgr_created,
            DEMO_OPERATOR_1_EMAIL: op1_created,
            DEMO_OPERATOR_2_EMAIL: op2_created,
            DEMO_CITIZEN_EMAIL: cit_created,
        },
        "queue_stats": queue_stats,
        "display_preview_token": raw_display_token,
    }


async def reset_abc_college_demo(
    session: AsyncSession,
    *,
    password: str,
    include_sample_queue: bool = True,
    with_display_token: bool = False,
) -> dict[str, Any]:
    """Deletes ONLY ABC College demo data and re-seeds cleanly.

    Never drops tables, never truncates, and never touches unrelated facilities or users.
    """
    from sqlalchemy import delete, select

    from app.domain.models import (
        Counter,
        CounterAssignment,
        DailyTokenSequence,
        FacilityDisplayToken,
        FacilityMembership,
        Location,
        QueueEvent,
        QueueIdempotencyKey,
        QueueSession,
        Service,
        ServiceSession,
        User,
        WaitObservation,
    )

    location = (
        await session.execute(select(Location).where(Location.slug == DEMO_FACILITY_SLUG))
    ).scalar_one_or_none()

    removed_counts = {
        "queue_sessions": 0,
        "display_tokens": 0,
        "memberships": 0,
        "counter_assignments": 0,
    }
    if location is not None:
        service_ids = list(
            (await session.execute(select(Service.id).where(Service.location_id == location.id)))
            .scalars()
            .all()
        )
        counter_ids = (
            list(
                (
                    await session.execute(
                        select(Counter.id).where(Counter.service_id.in_(service_ids))
                    )
                )
                .scalars()
                .all()
            )
            if service_ids
            else []
        )
        membership_ids = list(
            (
                await session.execute(
                    select(FacilityMembership.id).where(
                        FacilityMembership.location_id == location.id
                    )
                )
            )
            .scalars()
            .all()
        )
        if service_ids:
            qs_ids = list(
                (
                    await session.execute(
                        select(QueueSession.id).where(QueueSession.service_id.in_(service_ids))
                    )
                )
                .scalars()
                .all()
            )
            if qs_ids:
                await session.execute(
                    delete(ServiceSession).where(ServiceSession.queue_session_id.in_(qs_ids))
                )
                await session.execute(
                    delete(QueueEvent).where(QueueEvent.queue_session_id.in_(qs_ids))
                )
                res_qs = await session.execute(
                    delete(QueueSession).where(QueueSession.id.in_(qs_ids))
                )
                removed_counts["queue_sessions"] = int(res_qs.rowcount or 0)
            await session.execute(delete(QueueEvent).where(QueueEvent.service_id.in_(service_ids)))
            await session.execute(
                delete(DailyTokenSequence).where(DailyTokenSequence.service_id.in_(service_ids))
            )
            await session.execute(
                delete(WaitObservation).where(WaitObservation.service_id.in_(service_ids))
            )
            await session.execute(
                delete(QueueIdempotencyKey).where(QueueIdempotencyKey.resource_id.in_(service_ids))
            )
        if counter_ids:
            res_ca = await session.execute(
                delete(CounterAssignment).where(CounterAssignment.counter_id.in_(counter_ids))
            )
            removed_counts["counter_assignments"] = int(res_ca.rowcount or 0)
        if membership_ids:
            res_m = await session.execute(
                delete(FacilityMembership).where(FacilityMembership.id.in_(membership_ids))
            )
            removed_counts["memberships"] = int(res_m.rowcount or 0)
        res_dt = await session.execute(
            delete(FacilityDisplayToken).where(FacilityDisplayToken.location_id == location.id)
        )
        removed_counts["display_tokens"] = int(res_dt.rowcount or 0)

        # Also clean idempotency keys belonging strictly to demo accounts for this reset.
        demo_user_ids = list(
            (await session.execute(select(User.id).where(User.email.in_(DEMO_USER_EMAILS))))
            .scalars()
            .all()
        )
        if demo_user_ids:
            await session.execute(
                delete(QueueIdempotencyKey).where(
                    QueueIdempotencyKey.actor_user_id.in_(demo_user_ids)
                )
            )
        await session.flush()

    seed_result = await seed_abc_college_demo(
        session,
        password=password,
        include_sample_queue=include_sample_queue,
        with_display_token=with_display_token,
    )
    return {"removed": removed_counts, "seeded": seed_result}


async def get_abc_college_status(session: AsyncSession) -> dict[str, Any]:
    """Returns a read-only summary of the ABC College local demo dataset."""
    from sqlalchemy import func, select

    from app.domain.models import (
        Counter,
        FacilityDisplayToken,
        FacilityMembership,
        Location,
        QueueSession,
        Service,
    )

    location = (
        await session.execute(select(Location).where(Location.slug == DEMO_FACILITY_SLUG))
    ).scalar_one_or_none()
    if location is None:
        return {"present": False, "facility_slug": DEMO_FACILITY_SLUG}

    services = list(
        (await session.execute(select(Service).where(Service.location_id == location.id)))
        .scalars()
        .all()
    )
    service_ids = [s.id for s in services]
    counters_count = (
        int(
            (
                await session.execute(
                    select(func.count())
                    .select_from(Counter)
                    .where(Counter.service_id.in_(service_ids))
                )
            ).scalar_one()
        )
        if service_ids
        else 0
    )
    memberships_count = int(
        (
            await session.execute(
                select(func.count())
                .select_from(FacilityMembership)
                .where(
                    FacilityMembership.location_id == location.id,
                    FacilityMembership.is_active.is_(True),
                )
            )
        ).scalar_one()
    )
    status_counts: dict[str, int] = {}
    if service_ids:
        rows = (
            await session.execute(
                select(QueueSession.status, func.count())
                .where(QueueSession.service_id.in_(service_ids))
                .group_by(QueueSession.status)
            )
        ).all()
        status_counts = {str(st): int(cnt) for st, cnt in rows}
    display_tokens_active = int(
        (
            await session.execute(
                select(func.count())
                .select_from(FacilityDisplayToken)
                .where(
                    FacilityDisplayToken.location_id == location.id,
                    FacilityDisplayToken.revoked_at.is_(None),
                    FacilityDisplayToken.expires_at > datetime.now(UTC),
                )
            )
        ).scalar_one()
    )
    return {
        "present": True,
        "facility_id": str(location.id),
        "facility_slug": location.slug,
        "facility_name": location.name,
        "city": location.city,
        "data_provenance": location.data_provenance,
        "services": [{"id": str(s.id), "name": s.name} for s in services],
        "counters_count": counters_count,
        "active_memberships": memberships_count,
        "queue_sessions_by_status": status_counts,
        "active_display_tokens": display_tokens_active,
    }


def _print_summary(result: dict[str, Any], *, action: str) -> None:
    print(f"\n=== ABC College, Muzaffarpur — Demo {action.upper()} ===")
    print(f"Facility ID   : {result['facility_id']}")
    print(f"Facility Slug : {result['facility_slug']} (data_provenance=SIMULATED)")
    print(f"Service ID    : {result['service_id']}")
    print(f"Counters      : {len(result['counter_ids'])} active")
    print(
        f"Queue seeded  : {result['queue_stats']['completed_created']} completed, "
        f"{result['queue_stats']['waiting_created']} waiting"
    )
    print("Accounts (password not printed; set via ABC_DEMO_PASSWORD or local default):")
    for email, created in result["users_created"].items():
        state = "created" if created else "preserved"
        print(f"  - {email} ({state})")
    print(
        "\nLocal URLs (development mode):\n"
        "  - Citizen simulation check-in : /simulation\n"
        f"  - QR entry preview (sim)      : /facilities/{result['facility_slug']}"
        f"/services/{result['service_id']}?sim=1&entry=qr\n"
        "  - Citizen active tokens       : /tokens\n"
        "  - Partner queue workspace     : /partner/queue\n"
        "  - Partner displays (preview)  : /partner/displays\n"
        "  - Partner reports (simulated) : /partner/reports"
    )
    if result.get("display_preview_token"):
        print(
            "\nOne-time Preview Display URL (shown once; stored hashed on server):\n"
            f"  /display#token={result['display_preview_token']}"
        )


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Manage isolated ABC College, Muzaffarpur local demo dataset."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    seed_p = sub.add_parser("seed", help="Idempotently seed ABC College demo dataset.")
    seed_p.add_argument(
        "--expected-db",
        default=None,
        help="Required confirmation matching the authorized demo database (queless_demo or "
        "queless_demo_test).",
    )
    seed_p.add_argument(
        "--use-local-default",
        action="store_true",
        help="Use documented local-only demo passphrase when ABC_DEMO_PASSWORD is unset.",
    )
    seed_p.add_argument(
        "--no-sample-queue",
        action="store_true",
        help="Do not create initial sample queue sessions.",
    )
    seed_p.add_argument(
        "--with-display-token",
        action="store_true",
        help="Also issue one 14-day preview display credential and print it once.",
    )

    reset_p = sub.add_parser(
        "reset", help="Reset ONLY ABC College demo data and re-seed cleanly (opt-in)."
    )
    reset_p.add_argument(
        "--expected-db",
        default=None,
        help="Required confirmation matching the authorized demo database (queless_demo or "
        "queless_demo_test).",
    )
    reset_p.add_argument(
        "--confirm-reset-abc-college-demo",
        action="store_true",
        help="Required explicit confirmation flag to reset ABC College demo records.",
    )
    reset_p.add_argument(
        "--use-local-default",
        action="store_true",
        help="Use documented local-only demo passphrase when ABC_DEMO_PASSWORD is unset.",
    )
    reset_p.add_argument(
        "--no-sample-queue",
        action="store_true",
        help="Do not recreate sample queue sessions after reset.",
    )
    reset_p.add_argument(
        "--with-display-token",
        action="store_true",
        help="Also issue a fresh 14-day preview display credential and print it once.",
    )

    status_p = sub.add_parser(
        "status", help="Read-only status summary of ABC College demo dataset."
    )
    status_p.add_argument(
        "--expected-db",
        default=None,
        help="Optional confirmation matching the authorized demo database.",
    )
    return parser


async def _run_cli(args: argparse.Namespace) -> int:
    canonical_env = _assert_safe_demo_environment()
    authorized_target = _assert_safe_demo_database_target(canonical_env)

    # Enforce explicit CLI confirmations before opening any database engine or session.
    if args.command == "reset" and not args.confirm_reset_abc_college_demo:
        print(
            "ERROR: Refusing reset without explicit --confirm-reset-abc-college-demo.",
            file=sys.stderr,
        )
        return 2
    expected_db = validate_cli_db_confirmation(
        command=args.command,
        expected_db=getattr(args, "expected_db", None),
        authorized_target=authorized_target,
    )

    session_factory = _load_session_factory()
    async with session_factory() as session:
        # Verify live database identity and protected authorization marker on the
        # exact same session/connection used by the subsequent operation.
        await verify_live_database_authorization(
            session,
            authorized_target=authorized_target,
            expected_db=expected_db,
        )

        if args.command == "status":
            status = await get_abc_college_status(session)
            if not status["present"]:
                print(f"ABC College demo ({status['facility_slug']}) is NOT seeded.")
                return 0
            print(f"Facility : {status['facility_name']} ({status['facility_slug']})")
            print(f"City     : {status['city']} | Provenance: {status['data_provenance']}")
            print(f"Services : {status['services']}")
            print(f"Counters : {status['counters_count']}")
            print(f"Active memberships    : {status['active_memberships']}")
            print(f"Active display tokens : {status['active_display_tokens']}")
            print(f"Queue sessions        : {status['queue_sessions_by_status']}")
            return 0

        if args.command == "seed":
            password = _resolve_demo_password(allow_local_default=args.use_local_default)
            result = await seed_abc_college_demo(
                session,
                password=password,
                include_sample_queue=not args.no_sample_queue,
                with_display_token=args.with_display_token,
            )
            await session.commit()
            _print_summary(result, action="seed")
            return 0

        if args.command == "reset":
            password = _resolve_demo_password(allow_local_default=args.use_local_default)
            res = await reset_abc_college_demo(
                session,
                password=password,
                include_sample_queue=not args.no_sample_queue,
                with_display_token=args.with_display_token,
            )
            await session.commit()
            print(f"Removed scoped ABC College records: {res['removed']}")
            _print_summary(res["seeded"], action="reset")
            return 0

    return 1


def _format_safe_cli_error(exc: BaseException) -> str:
    """Formats CLI errors without exposing credentials, DSNs, or raw exception payloads."""
    if isinstance(exc, (DemoEnvironmentError, DemoDatabaseAuthorizationError, DemoPasswordError)):
        return f"ERROR: {exc}"
    return (
        f"ERROR: ABC College demo command failed ({type(exc).__name__}). "
        "Raw error details suppressed to avoid exposing sensitive configuration or credentials."
    )


def main() -> None:
    parser = _build_parser()
    args = parser.parse_args()
    try:
        rc = asyncio.run(_run_cli(args))
    except Exception as exc:
        print(_format_safe_cli_error(exc), file=sys.stderr)
        sys.exit(1)
    sys.exit(rc)


if __name__ == "__main__":
    main()
