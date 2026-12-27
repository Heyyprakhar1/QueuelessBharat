"""Pytest shared test fixtures for PostgreSQL-backed integration and API tests."""

import uuid
from collections.abc import AsyncGenerator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import InMemoryRateLimitStore, set_rate_limit_store
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    get_password_hash,
    hash_refresh_token,
)
from app.core.test_safety import assert_safe_test_database
from app.db.session import async_session_factory, engine
from app.domain.enums import UserRole
from app.domain.models import AuthRefreshToken, AuthSession, User
from app.main import app

DATABASE_FIXTURES: frozenset[str] = frozenset(
    {
        "db_session",
        "client",
        "unauth_client",
        "make_user",
        "admin_auth",
        "operator_auth",
        "citizen_auth",
    }
)


@pytest.fixture(autouse=True)
def isolate_rate_limiter(monkeypatch: pytest.MonkeyPatch):
    """Provides explicit, isolated rate-limiter state per test without implicit env bypasses.

    Tests that verify rate-limit enforcement explicitly set `RATE_LIMIT_ENABLED = True`
    (and optionally inject a `ValkeyRateLimitStore` or fresh `InMemoryRateLimitStore`).
    """
    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    store = InMemoryRateLimitStore(max_keys=settings.RATE_LIMIT_MEMORY_MAX_KEYS)
    set_rate_limit_store(store)
    yield store
    set_rate_limit_store(None)


@pytest.fixture(autouse=True)
async def clean_database(request: pytest.FixtureRequest) -> AsyncGenerator[None, None]:
    """Ensures completely isolated, clean PostgreSQL state for database-backed tests.

    Safety Guard:
    Strictly verifies that TESTING=true is set, the configured database is an approved
    disposable test database, and the live connection matches the test database before
    issuing any TRUNCATE statement. Non-database unit tests bypass this fixture.
    """
    test_path = str(getattr(request, "path", ""))
    uses_db_fixture = any(f in request.fixturenames for f in DATABASE_FIXTURES)
    is_non_db_valkey_test = "test_valkey_rate_limit" in test_path and not uses_db_fixture
    is_db_test = not is_non_db_valkey_test and (
        uses_db_fixture
        or bool(request.node.get_closest_marker("database"))
        or "/tests/api/" in test_path
        or "/tests/integration/" in test_path
    )
    if not is_db_test:
        yield
        return

    async with async_session_factory() as session:
        # Fail closed: must verify connection is an approved test database before TRUNCATE
        await assert_safe_test_database(session)
        await session.execute(
            text(
                "TRUNCATE TABLE directory_audit_logs, partnership_applications, "
                "facility_display_tokens, "
                "counter_assignments, facility_memberships, "
                "auth_refresh_tokens, auth_sessions, queue_idempotency_keys, "
                "daily_token_sequences, users, user_identities, locations, services, "
                "counters, queue_sessions, queue_events, service_sessions, "
                "wait_observations, estimates CASCADE;"
            )
        )
        await session.commit()
    yield
    await engine.dispose()


@pytest.fixture
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    """Yields a managed database session for direct repository/service testing."""
    async with async_session_factory() as session:
        await assert_safe_test_database(session)
        yield session


@pytest.fixture
async def make_user():
    """Factory fixture to create test users with genuine hashed passwords and JWT tokens."""

    async def _make_user(
        email: str,
        role: UserRole = UserRole.CITIZEN,
        full_name: str = "Test User",
        assigned_service_id: uuid.UUID | None = None,
        is_active: bool = True,
        password: str = "queuelessbharat",
    ) -> tuple[User, str, dict[str, str]]:
        async with async_session_factory() as session:
            await assert_safe_test_database(session)
            user = User(
                email=email.lower(),
                full_name=full_name,
                hashed_password=get_password_hash(password),
                role=role,
                assigned_service_id=assigned_service_id,
                is_active=is_active,
            )
            session.add(user)
            await session.flush()

            now = datetime.now(UTC)
            expires_at = now + timedelta(days=7)
            auth_session = AuthSession(
                id=uuid.uuid4(),
                user_id=user.id,
                created_at=now,
                expires_at=expires_at,
                last_seen_at=now,
            )
            refresh_tok = AuthRefreshToken(
                id=uuid.uuid4(),
                session_id=auth_session.id,
                token_hash=hash_refresh_token(generate_refresh_token()),
                created_at=now,
                expires_at=expires_at,
            )
            session.add(auth_session)
            session.add(refresh_tok)
            await session.commit()
            await session.refresh(user)

            token = create_access_token(
                subject=str(user.id),
                role=user.role,
                session_id=auth_session.id,
                extra_claims={"email": user.email, "name": user.full_name},
            )
            headers = {"Authorization": f"Bearer {token}"}
            return user, token, headers

    return _make_user


@pytest.fixture
async def admin_auth(make_user) -> tuple[User, str, dict[str, str]]:
    """Yields default admin user, token, and headers."""
    return await make_user("admin@queless.gov.in", role=UserRole.ADMIN, full_name="Admin Director")


@pytest.fixture
async def operator_auth(make_user) -> tuple[User, str, dict[str, str]]:
    """Yields default operator user, token, and headers."""
    return await make_user(
        "operator@queless.gov.in", role=UserRole.OPERATOR, full_name="Desk Operator 1"
    )


@pytest.fixture
async def citizen_auth(make_user) -> tuple[User, str, dict[str, str]]:
    """Yields default citizen user, token, and headers."""
    return await make_user(
        "citizen@queless.gov.in", role=UserRole.CITIZEN, full_name="Citizen Rahul"
    )


@pytest.fixture
async def unauth_client() -> AsyncGenerator[httpx.AsyncClient, None]:
    """Provides an unauthenticated asynchronous HTTP test client."""
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


@pytest.fixture
async def client(admin_auth) -> AsyncGenerator[httpx.AsyncClient, None]:
    """Provides a default authenticated HTTP test client (Admin role) for domain regressions."""
    _, _, headers = admin_auth
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test", headers=headers
    ) as ac:
        yield ac
