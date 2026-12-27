"""Authentication and user management business logic."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.google_auth import async_verify_google_id_token
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    get_dummy_password_hash,
    get_password_hash,
    hash_refresh_token,
    verify_password,
)
from app.domain.enums import FacilityRole, UserRole
from app.domain.exceptions import DomainError, ResourceNotFoundError
from app.domain.models import (
    AuthRefreshToken,
    AuthSession,
    DirectoryAuditLog,
    FacilityMembership,
    Service,
    User,
    UserIdentity,
)
from app.schemas.auth import (
    AdminCreateUserRequest,
    CitizenRegisterRequest,
    StaffRegisterRequest,
)


@dataclass(frozen=True, slots=True)
class IssuedSessionTokens:
    """Result of establishing or rotating a revocable user session."""

    user: User
    session: AuthSession
    access_token: str
    raw_refresh_token: str
    expires_in: int
    refresh_expires_at: datetime


class SessionCsrfMismatchError(DomainError):
    """Raised when a CSRF token does not match the target session."""


class AuthService:
    """Handles user identity registration, verification, and token issuance."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def request_staff_account(self, data: StaffRegisterRequest) -> User:
        """Self-service staff account request.
        Strictly creates an unapproved, inactive account (is_active=False) with role OPERATOR.
        Admin role cannot be self-requested.
        """
        # 1. Uniqueness check (generic message avoids echoing email / account enumeration — L-01)
        stmt = select(User).where(User.email == data.email.lower())
        existing = (await self.session.execute(stmt)).scalar_one_or_none()
        if existing:
            raise DomainError("Unable to complete registration with the provided details.")

        # 2. Secure password hashing
        hashed_pw = get_password_hash(data.password)

        user = User(
            email=data.email.lower(),
            full_name=data.full_name,
            hashed_password=hashed_pw,
            role=UserRole.OPERATOR,
            is_active=False,
            assigned_service_id=None,
        )
        self.session.add(user)
        await self.session.commit()
        await self.session.refresh(user)
        return user

    async def register_citizen(self, data: CitizenRegisterRequest) -> User:
        """Public registration: strictly creates an unprivileged CITIZEN identity."""
        # 1. Uniqueness check (generic message avoids echoing email / account enumeration — L-01)
        stmt = select(User).where(User.email == data.email.lower())
        existing = (await self.session.execute(stmt)).scalar_one_or_none()
        if existing:
            raise DomainError("Unable to complete registration with the provided details.")

        # 2. Secure password hashing
        hashed_pw = get_password_hash(data.password)

        user = User(
            email=data.email.lower(),
            full_name=data.full_name,
            hashed_password=hashed_pw,
            role=UserRole.CITIZEN,
            is_active=True,
            assigned_service_id=None,
        )
        self.session.add(user)
        await self.session.commit()
        await self.session.refresh(user)
        return user

    async def create_privileged_user(self, data: AdminCreateUserRequest) -> User:
        """Administrator-only provisioning for privileged (OPERATOR, CITIZEN) or scoped identities.

        Direct creation of ADMIN accounts is prohibited.
        """
        if data.role == UserRole.ADMIN:
            raise DomainError(
                "Direct administrator provisioning is prohibited. Administrator accounts "
                "must be created through the secure bootstrap CLI or invitation lifecycle."
            )

        # 1. Uniqueness check (generic message avoids echoing email / account enumeration — L-01)
        stmt = select(User).where(User.email == data.email.lower())
        existing = (await self.session.execute(stmt)).scalar_one_or_none()
        if existing:
            raise DomainError("Unable to complete registration with the provided details.")

        # 2. Service assignment validation
        if data.assigned_service_id:
            svc_stmt = select(Service).where(Service.id == data.assigned_service_id)
            service = (await self.session.execute(svc_stmt)).scalar_one_or_none()
            if not service:
                raise ResourceNotFoundError("Service", str(data.assigned_service_id))

        # 3. Secure password hashing
        hashed_pw = get_password_hash(data.password)

        user = User(
            email=data.email.lower(),
            full_name=data.full_name,
            hashed_password=hashed_pw,
            role=data.role,
            is_active=True,
            assigned_service_id=data.assigned_service_id,
        )
        self.session.add(user)
        await self.session.commit()
        await self.session.refresh(user)
        return user

    async def register_user(self, data: CitizenRegisterRequest) -> User:
        """Backward-compatible alias delegating to register_citizen."""
        return await self.register_citizen(data)

    async def create_session_for_user(self, user: User) -> IssuedSessionTokens:
        """Creates a persisted, revocable auth session with hashed single-use refresh token."""
        settings = get_settings()
        now = datetime.now(UTC)
        session_expires_at = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
        raw_refresh_token = generate_refresh_token()
        token_hash = hash_refresh_token(raw_refresh_token)

        auth_session = AuthSession(
            id=uuid.uuid4(),
            user_id=user.id,
            created_at=now,
            expires_at=session_expires_at,
            last_seen_at=now,
        )
        refresh_token = AuthRefreshToken(
            id=uuid.uuid4(),
            session_id=auth_session.id,
            token_hash=token_hash,
            created_at=now,
            expires_at=session_expires_at,
        )
        self.session.add(auth_session)
        self.session.add(refresh_token)
        try:
            await self.session.commit()
            await self.session.refresh(auth_session)
        except Exception:
            await self.session.rollback()
            raise

        expires_in = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
        access_token = create_access_token(
            subject=str(user.id),
            role=user.role,
            session_id=auth_session.id,
            extra_claims={"email": user.email, "name": user.full_name},
        )
        return IssuedSessionTokens(
            user=user,
            session=auth_session,
            access_token=access_token,
            raw_refresh_token=raw_refresh_token,
            expires_in=expires_in,
            refresh_expires_at=session_expires_at,
        )

    async def authenticate_user_with_session(
        self, email: str, password: str
    ) -> IssuedSessionTokens:
        """Validates credentials and creates a revocable DB-backed authentication session."""
        stmt = select(User).where(User.email == email.lower())
        user = (await self.session.execute(stmt)).scalar_one_or_none()

        # Always execute bcrypt verification (using dummy hash when user/password absent)
        # to mitigate account-existence timing side-channels (L-02).
        candidate_hash = (
            user.hashed_password
            if user is not None and user.hashed_password
            else get_dummy_password_hash()
        )
        password_ok = verify_password(password, candidate_hash)
        if not user or not user.hashed_password or not password_ok:
            raise DomainError("Invalid email or password")

        if not user.is_active:
            raise DomainError(
                "Account is pending administrator approval or inactive. "
                "Please contact your system administrator."
            )

        return await self.create_session_for_user(user)

    async def authenticate_user(self, email: str, password: str) -> tuple[User, str]:
        """Validates credentials and issues a session-bound JWT access token."""
        issued = await self.authenticate_user_with_session(email, password)
        return issued.user, issued.access_token

    async def _resolve_google_citizen_user(self, id_token_str: str) -> User:
        """Verifies a Google OIDC ID token and resolves the authoritative CITIZEN user."""
        payload = await async_verify_google_id_token(id_token_str)
        sub = payload["sub"]
        email = payload["email"]
        full_name = payload["name"]

        # 1. Lookup external federated identity by (provider, provider_subject)
        stmt = select(UserIdentity).where(
            UserIdentity.provider == "google", UserIdentity.provider_subject == sub
        )
        identity = (await self.session.execute(stmt)).scalar_one_or_none()

        if identity:
            user = await self.get_user_by_id(identity.user_id)
            if not user:
                raise DomainError("Associated user account not found.")

            if not user.is_active:
                raise DomainError("Account is inactive")

            # Role guard: Google citizen auth can NEVER authenticate or downgrade staff accounts
            if user.role != UserRole.CITIZEN:
                raise DomainError(
                    "Privileged staff accounts cannot sign in via citizen Google authentication."
                )

            # Update provider email or name if changed
            if identity.provider_email != email:
                identity.provider_email = email
            if full_name and user.full_name != full_name:
                user.full_name = full_name
            await self.session.commit()
            await self.session.refresh(user)

        else:
            # 2. Check if an account already exists with this email
            user_stmt = select(User).where(User.email == email)
            existing_user = (await self.session.execute(user_stmt)).scalar_one_or_none()

            if existing_user:
                if existing_user.role != UserRole.CITIZEN:
                    raise DomainError("Staff accounts must sign in via the Staff Portal.")

                # Concurrency check: check if a concurrent request already linked
                # this exact Google identity
                matching_ident_stmt = select(UserIdentity).where(
                    UserIdentity.user_id == existing_user.id,
                    UserIdentity.provider == "google",
                    UserIdentity.provider_subject == sub,
                )
                matching_identity = (
                    await self.session.execute(matching_ident_stmt)
                ).scalar_one_or_none()

                if matching_identity:
                    # Concurrently created by identical Google identity
                    user = existing_user
                    if not user.is_active:
                        raise DomainError("Account is inactive")
                    if matching_identity.provider_email != email:
                        matching_identity.provider_email = email
                    if full_name and user.full_name != full_name:
                        user.full_name = full_name
                    await self.session.commit()
                    await self.session.refresh(user)
                else:
                    # Safe account-linking rule: do not silently link an existing password account
                    # or an account belonging to a different external identity
                    raise DomainError(
                        f"An existing account with email '{email}' already exists. "
                        "Silent account linking is disabled for security."
                    )
            else:
                # 3. Create new CITIZEN user and link federated identity with concurrency handling
                try:
                    user = User(
                        email=email,
                        full_name=full_name,
                        hashed_password=None,  # No password for Google-authenticated users
                        role=UserRole.CITIZEN,
                        is_active=True,
                        assigned_service_id=None,
                    )
                    self.session.add(user)
                    await self.session.flush()

                    identity = UserIdentity(
                        user_id=user.id,
                        provider="google",
                        provider_subject=sub,
                        provider_email=email,
                    )
                    self.session.add(identity)
                    await self.session.commit()
                    await self.session.refresh(user)
                except IntegrityError as exc:
                    await self.session.rollback()
                    # Concurrency race: another request created the identity or email concurrently
                    retry_stmt = select(UserIdentity).where(
                        UserIdentity.provider == "google", UserIdentity.provider_subject == sub
                    )
                    retry_identity = (await self.session.execute(retry_stmt)).scalar_one_or_none()
                    if retry_identity:
                        user = await self.get_user_by_id(retry_identity.user_id)
                        if not user or not user.is_active or user.role != UserRole.CITIZEN:
                            raise DomainError(
                                "Authentication failed during identity resolution."
                            ) from exc
                    else:
                        raise DomainError(
                            f"An existing account with email '{email}' already exists. "
                            "Silent account linking is disabled for security."
                        ) from exc

        return user

    async def authenticate_google_user_with_session(self, id_token_str: str) -> IssuedSessionTokens:
        """Verifies Google ID token and creates a revocable DB-backed citizen session."""
        user = await self._resolve_google_citizen_user(id_token_str)
        return await self.create_session_for_user(user)

    async def authenticate_google_user(self, id_token_str: str) -> tuple[User, str]:
        """Verifies a Google ID token and returns user plus session-bound access JWT."""
        issued = await self.authenticate_google_user_with_session(id_token_str)
        return issued.user, issued.access_token

    async def refresh_session(
        self,
        raw_refresh_token: str,
        *,
        expected_session_id: uuid.UUID | None = None,
    ) -> IssuedSessionTokens:
        """Atomically validates, consumes, and rotates a refresh token under DB row locks.

        Detects consumed-token replay, immediately revokes the affected session family,
        and commits revocation before raising authentication errors.
        """
        if not raw_refresh_token or not raw_refresh_token.strip():
            raise DomainError("Missing refresh token.")

        settings = get_settings()
        token_hash = hash_refresh_token(raw_refresh_token.strip())

        # Scalar lookup avoids caching stale ORM state before row locks are acquired.
        candidate = (
            await self.session.execute(
                select(AuthRefreshToken.id, AuthRefreshToken.session_id).where(
                    AuthRefreshToken.token_hash == token_hash
                )
            )
        ).one_or_none()
        if not candidate:
            raise DomainError("Invalid or unrecognized refresh token.")

        candidate_token_id, candidate_session_id = candidate
        if expected_session_id is not None and candidate_session_id != expected_session_id:
            raise SessionCsrfMismatchError("CSRF token is not bound to this session.")

        # Canonical lock ordering: lock parent session BEFORE token row with populate_existing=True
        # so SQLAlchemy always refreshes attributes from the post-lock committed PostgreSQL row.
        auth_session = (
            await self.session.execute(
                select(AuthSession)
                .where(AuthSession.id == candidate_session_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not auth_session:
            raise DomainError("Authentication session not found.")

        locked_token = (
            await self.session.execute(
                select(AuthRefreshToken)
                .where(AuthRefreshToken.id == candidate_token_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not locked_token:
            raise DomainError("Refresh token no longer exists.")

        user = await self.get_user_by_id(auth_session.user_id)
        now = datetime.now(UTC)

        # Replay detection takes priority: commit family revocation before raising.
        if locked_token.consumed_at is not None:
            if auth_session.revoked_at is None:
                auth_session.revoked_at = now
                auth_session.revoked_reason = "refresh_token_reuse_detected"
            await self.session.execute(
                update(AuthRefreshToken)
                .where(
                    AuthRefreshToken.session_id == auth_session.id,
                    AuthRefreshToken.revoked_at.is_(None),
                )
                .values(revoked_at=now)
            )
            await self.session.commit()
            raise DomainError("Refresh token reuse detected. Session has been revoked.")

        if auth_session.revoked_at is not None or locked_token.revoked_at is not None:
            raise DomainError("Authentication session has been revoked.")

        if auth_session.expires_at <= now or locked_token.expires_at <= now:
            if auth_session.revoked_at is None:
                auth_session.revoked_at = now
                auth_session.revoked_reason = "expired"
            await self.session.execute(
                update(AuthRefreshToken)
                .where(
                    AuthRefreshToken.session_id == auth_session.id,
                    AuthRefreshToken.revoked_at.is_(None),
                )
                .values(revoked_at=now)
            )
            await self.session.commit()
            raise DomainError("Authentication session has expired.")

        if not user or not user.is_active:
            if auth_session.revoked_at is None:
                auth_session.revoked_at = now
                auth_session.revoked_reason = "user_inactive"
            await self.session.execute(
                update(AuthRefreshToken)
                .where(
                    AuthRefreshToken.session_id == auth_session.id,
                    AuthRefreshToken.revoked_at.is_(None),
                )
                .values(revoked_at=now)
            )
            await self.session.commit()
            raise DomainError("User account is inactive.")

        # Atomic single-use consumption + replacement bounded by absolute session expiry.
        locked_token.consumed_at = now
        await self.session.flush()

        new_raw_refresh = generate_refresh_token()
        new_token_hash = hash_refresh_token(new_raw_refresh)
        replacement = AuthRefreshToken(
            id=uuid.uuid4(),
            session_id=auth_session.id,
            token_hash=new_token_hash,
            parent_token_id=locked_token.id,
            created_at=now,
            expires_at=auth_session.expires_at,
        )
        self.session.add(replacement)
        # Flush child token INSERT before linking self-referential replaced_by_token_id FK.
        await self.session.flush()
        locked_token.replaced_by_token_id = replacement.id
        auth_session.last_seen_at = now

        try:
            await self.session.commit()
            await self.session.refresh(auth_session)
        except Exception:
            await self.session.rollback()
            raise

        expires_in = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
        access_token = create_access_token(
            subject=str(user.id),
            role=user.role,
            session_id=auth_session.id,
            extra_claims={"email": user.email, "name": user.full_name},
        )
        return IssuedSessionTokens(
            user=user,
            session=auth_session,
            access_token=access_token,
            raw_refresh_token=new_raw_refresh,
            expires_in=expires_in,
            refresh_expires_at=auth_session.expires_at,
        )

    async def revoke_session(
        self,
        *,
        session_id: uuid.UUID | None = None,
        user_id: uuid.UUID | None = None,
        raw_refresh_token: str | None = None,
        expected_csrf_session_id: uuid.UUID | None = None,
        reason: str = "logout",
    ) -> bool:
        """Idempotently revokes a session addressed by session_id and/or raw_refresh_token."""
        target_session_id = session_id
        if raw_refresh_token and raw_refresh_token.strip():
            token_hash = hash_refresh_token(raw_refresh_token.strip())
            tok_session_id = (
                await self.session.execute(
                    select(AuthRefreshToken.session_id).where(
                        AuthRefreshToken.token_hash == token_hash
                    )
                )
            ).scalar_one_or_none()
            if tok_session_id:
                if target_session_id is not None and target_session_id != tok_session_id:
                    raise DomainError("Session mismatch during logout.")
                target_session_id = tok_session_id

        if target_session_id is None:
            return False

        if expected_csrf_session_id is not None and target_session_id != expected_csrf_session_id:
            raise SessionCsrfMismatchError("CSRF token is not bound to this session.")

        auth_session = (
            await self.session.execute(
                select(AuthSession)
                .where(AuthSession.id == target_session_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if not auth_session:
            return False

        if user_id is not None and auth_session.user_id != user_id:
            raise DomainError("Session does not belong to authenticated user.")

        now = datetime.now(UTC)
        if auth_session.revoked_at is None:
            auth_session.revoked_at = now
            auth_session.revoked_reason = reason
            await self.session.execute(
                update(AuthRefreshToken)
                .where(
                    AuthRefreshToken.session_id == auth_session.id,
                    AuthRefreshToken.revoked_at.is_(None),
                )
                .values(revoked_at=now)
            )
            await self.session.commit()
        return True

    async def validate_active_session_user(
        self,
        *,
        user_id: uuid.UUID,
        session_id: uuid.UUID,
    ) -> tuple[User, AuthSession] | None:
        """Validates session existence, ownership, non-revocation, expiry, and active user."""
        now = datetime.now(UTC)
        stmt = (
            select(AuthSession, User)
            .join(User, User.id == AuthSession.user_id)
            .where(AuthSession.id == session_id)
        )
        row = (await self.session.execute(stmt)).one_or_none()
        if not row:
            return None

        auth_session, user = row
        if auth_session.user_id != user_id:
            return None
        if auth_session.revoked_at is not None:
            return None
        if auth_session.expires_at <= now:
            return None
        if not user.is_active:
            return None
        return user, auth_session

    async def cleanup_expired_sessions(
        self,
        *,
        now: datetime | None = None,
        retention_days: int | None = None,
    ) -> int:
        """Deletes expired sessions whose replay-detection retention window has elapsed."""
        settings = get_settings()
        ref_now = now or datetime.now(UTC)
        keep_days = (
            retention_days
            if retention_days is not None
            else settings.REFRESH_TOKEN_REPLAY_RETENTION_DAYS
        )
        cutoff = ref_now - timedelta(days=keep_days)
        expired_sessions = (
            (
                await self.session.execute(
                    select(AuthSession).where(AuthSession.expires_at <= cutoff)
                )
            )
            .scalars()
            .all()
        )
        deleted_count = len(expired_sessions)
        for sess in expired_sessions:
            await self.session.delete(sess)
        if deleted_count:
            await self.session.commit()
        return deleted_count

    async def get_or_create_citizen(self, full_name: str, email: str) -> tuple[User, str]:
        """Retired unauthenticated citizen access endpoint."""
        raise DomainError(
            "The unauthenticated citizen-access endpoint has been retired. "
            "Please use Google authentication."
        )

    async def get_user_by_id(self, user_id: uuid.UUID) -> User | None:
        """Retrieves user entity by identifier."""
        stmt = select(User).where(User.id == user_id)
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def list_users(self, is_active: bool | None = None) -> list[User]:
        """Lists users, optionally filtered by active status for administrator review."""
        stmt = select(User).order_by(User.created_at.desc())
        if is_active is not None:
            stmt = stmt.where(User.is_active == is_active)
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def activate_user(
        self,
        user_id: uuid.UUID,
        assigned_service_id: uuid.UUID | None = None,
        approver: User | None = None,
    ) -> User:
        """Activates a pending or inactive user identity with atomic service assignment.

        Invariants:
        1. Approver cannot self-approve.
        2. Target user identity must exist.
        3. If target user is an OPERATOR, assigned_service_id is strictly required.
        4. If assigned_service_id is provided, the referenced Service must exist.
        5. Service assignment and account activation are committed atomically in one transaction.
           If commit fails, the session is rolled back so neither change persists.
        """
        # Self-approval guard
        if approver and approver.id == user_id:
            raise DomainError("Administrators cannot self-approve their own account")

        stmt = select(User).where(User.id == user_id)
        user = (await self.session.execute(stmt)).scalar_one_or_none()
        if not user:
            raise ResourceNotFoundError("User", str(user_id))

        # Enforce that OPERATOR accounts must be assigned to an operational service
        if user.role == UserRole.OPERATOR:
            if not assigned_service_id:
                raise DomainError("Service assignment is required to activate an operator account")

        service: Service | None = None
        if assigned_service_id:
            svc_stmt = select(Service).where(Service.id == assigned_service_id)
            service = (await self.session.execute(svc_stmt)).scalar_one_or_none()
            if not service:
                raise ResourceNotFoundError("Service", str(assigned_service_id))
            user.assigned_service_id = assigned_service_id

        user.is_active = True

        # Atomically provision an explicit facility membership when activating an OPERATOR
        # if no membership row already exists (never auto-reactivates revoked memberships).
        if user.role == UserRole.OPERATOR and service is not None:
            existing_fm = (
                await self.session.execute(
                    select(FacilityMembership).where(
                        FacilityMembership.location_id == service.location_id,
                        FacilityMembership.user_id == user.id,
                    )
                )
            ).scalar_one_or_none()
            if existing_fm is None:
                membership = FacilityMembership(
                    location_id=service.location_id,
                    user_id=user.id,
                    facility_role=FacilityRole.OPERATOR,
                    assigned_service_id=service.id,
                    is_active=True,
                    revoked_at=None,
                    granted_by_user_id=approver.id if approver else None,
                )
                self.session.add(membership)
                await self.session.flush()
                self.session.add(
                    DirectoryAuditLog(
                        actor_user_id=approver.id if approver else None,
                        entity_type="facility_membership",
                        entity_id=membership.id,
                        action="facility_membership.created",
                        changes={
                            "location_id": str(service.location_id),
                            "user_id": str(user.id),
                            "facility_role": str(FacilityRole.OPERATOR),
                            "assigned_service_id": str(service.id),
                            "source": "staff_approval",
                        },
                    )
                )

        try:
            await self.session.commit()
            await self.session.refresh(user)
        except Exception:
            await self.session.rollback()
            raise

        return user
