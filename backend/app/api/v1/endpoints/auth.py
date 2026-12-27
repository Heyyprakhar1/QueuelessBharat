"""Authentication and identity endpoints."""

import hmac
import uuid
from datetime import UTC, datetime
from typing import Annotated
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from jwt import PyJWTError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import bearer_scheme, get_current_admin, get_current_user
from app.core.config import get_settings
from app.core.rate_limit import (
    clear_login_failures,
    enforce_authenticated_rate_limit,
    enforce_best_effort_logout_rate_limit,
    rate_limit_admin_mutation,
    rate_limit_admin_read,
    rate_limit_auth_csrf,
    rate_limit_auth_google_config,
    rate_limit_auth_login,
    rate_limit_auth_me,
    rate_limit_auth_refresh,
    rate_limit_auth_register,
    reserve_login_attempt,
)
from app.core.security import (
    decode_access_token,
    generate_pre_session_csrf_token,
    generate_session_csrf_token,
    parse_session_csrf_token_id,
    verify_csrf_token,
)
from app.db.session import get_db
from app.domain.exceptions import DomainError, ResourceNotFoundError
from app.domain.models import User
from app.schemas.auth import (
    AdminActivateUserRequest,
    AdminCreateUserRequest,
    CitizenAccessRequest,
    CitizenRegisterRequest,
    CsrfTokenResponse,
    GoogleAuthConfigResponse,
    GoogleAuthRequest,
    LogoutResponse,
    StaffRegisterRequest,
    TokenResponse,
    UserLoginRequest,
    UserResponse,
)
from app.services.auth_service import AuthService, SessionCsrfMismatchError

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _normalize_origin(origin_or_url: str, *, strict_origin: bool = False) -> str | None:
    raw = (origin_or_url or "").strip()
    if not raw or raw.lower() == "null":
        return None
    parsed = urlparse(raw)
    if not parsed.scheme or not parsed.netloc:
        return None
    if strict_origin and (
        parsed.path not in ("", "/")
        or parsed.params
        or parsed.query
        or parsed.fragment
        or parsed.username is not None
        or parsed.password is not None
    ):
        return None
    return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"


def _extract_unique_header(request: Request, header_name: str) -> str | None:
    values = request.headers.getlist(header_name)
    if len(values) > 1:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Conflicting {header_name} headers rejected.",
        )
    return values[0] if values else None


def _extract_unique_cookie(request: Request, cookie_name: str) -> str | None:
    """Extracts a cookie from raw ASGI headers, rejecting injection or duplicate keys."""
    raw_cookie_headers = request.headers.getlist("cookie")
    matched: list[str] = []
    for header_val in raw_cookie_headers:
        if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in header_val):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Malformed Cookie header rejected.",
            )
        for segment in header_val.split(";"):
            part = segment.strip()
            if not part or "=" not in part:
                continue
            name, val = part.split("=", 1)
            if name.strip() == cookie_name:
                cleaned = val.strip()
                if len(cleaned) >= 2 and cleaned[0] == '"' and cleaned[-1] == '"':
                    cleaned = cleaned[1:-1]
                matched.append(cleaned)
    if len(matched) > 1:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Duplicate authentication cookie rejected.",
        )
    return matched[0] if matched else None


def _validate_request_origin(
    request: Request,
    *,
    allow_fetch_metadata_without_origin: bool = False,
) -> bool:
    """Validates explicit Origin / Referer against ALLOWED_ORIGINS without relying on Sec-Fetch."""
    settings = get_settings()
    allowed = {norm for o in settings.ALLOWED_ORIGINS if (norm := _normalize_origin(o)) is not None}

    origin_hdr = _extract_unique_header(request, "origin")
    referer_hdr = _extract_unique_header(request, "referer")
    sec_fetch_site = (_extract_unique_header(request, "sec-fetch-site") or "").strip().lower()
    sec_fetch_mode = (_extract_unique_header(request, "sec-fetch-mode") or "").strip().lower()
    sec_fetch_dest = (_extract_unique_header(request, "sec-fetch-dest") or "").strip().lower()
    has_fetch_metadata = bool(sec_fetch_site or sec_fetch_mode or sec_fetch_dest)

    if origin_hdr is not None:
        normalized = _normalize_origin(origin_hdr, strict_origin=True)
        if not normalized or normalized not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Untrusted request origin.",
            )
        return True

    if referer_hdr is not None:
        if sec_fetch_site == "cross-site":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-site request blocked.",
            )
        normalized = _normalize_origin(referer_hdr)
        if not normalized or normalized not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Untrusted request referer.",
            )
        return True

    if has_fetch_metadata:
        if allow_fetch_metadata_without_origin and sec_fetch_site == "same-origin":
            return True
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Explicit trusted Origin or Referer header required.",
        )

    return False


def _require_trusted_origin_for_mutation(request: Request) -> None:
    _validate_request_origin(request, allow_fetch_metadata_without_origin=False)


def _require_trusted_origin_for_csrf_read(request: Request) -> None:
    _validate_request_origin(request, allow_fetch_metadata_without_origin=True)


def _validate_login_csrf_tokens(request: Request) -> None:
    """Validates HMAC double-submit CSRF tokens for session-establishing requests."""
    settings = get_settings()
    cookie_token = (_extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME) or "").strip()
    header_token = (_extract_unique_header(request, "x-csrf-token") or "").strip()
    if (
        not cookie_token
        or not header_token
        or not hmac.compare_digest(cookie_token, header_token)
        or not verify_csrf_token(cookie_token, allow_pre_session=True)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing or invalid CSRF token.",
        )


def _validate_session_csrf_tokens(request: Request) -> uuid.UUID:
    """Validates session-bound HMAC CSRF tokens, rejecting pre-session or forged tokens."""
    settings = get_settings()
    cookie_token = (_extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME) or "").strip()
    header_token = (_extract_unique_header(request, "x-csrf-token") or "").strip()
    if not cookie_token or not header_token or not hmac.compare_digest(cookie_token, header_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing or invalid CSRF token.",
        )
    bound_session_id = parse_session_csrf_token_id(cookie_token)
    if bound_session_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Session-bound CSRF token required.",
        )
    return bound_session_id


def _set_csrf_cookie(
    response: Response,
    csrf_token: str,
    *,
    max_age: int,
    expires_at: datetime | None = None,
) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.AUTH_CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=max_age,
        expires=expires_at,
        path="/",
        domain=None,
        secure=settings.refresh_cookie_secure,
        httponly=False,
        samesite="lax",
    )


def _set_session_cookies(
    response: Response,
    *,
    session_id: uuid.UUID,
    raw_refresh_token: str,
    refresh_expires_at: datetime,
    rotate_csrf: bool = True,
    existing_csrf_token: str | None = None,
) -> None:
    settings = get_settings()
    now = datetime.now(UTC)
    max_age = max(0, int((refresh_expires_at - now).total_seconds()))

    response.set_cookie(
        key=settings.AUTH_REFRESH_COOKIE_NAME,
        value=raw_refresh_token,
        max_age=max_age,
        expires=refresh_expires_at,
        path=settings.auth_cookie_path,
        domain=None,
        secure=settings.refresh_cookie_secure,
        httponly=True,
        samesite="lax",
    )

    if (
        rotate_csrf
        or not existing_csrf_token
        or not verify_csrf_token(existing_csrf_token, session_id=session_id)
    ):
        csrf_val = generate_session_csrf_token(session_id)
    else:
        csrf_val = existing_csrf_token
    _set_csrf_cookie(response, csrf_val, max_age=max_age, expires_at=refresh_expires_at)


def _clear_refresh_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        key=settings.AUTH_REFRESH_COOKIE_NAME,
        path=settings.auth_cookie_path,
        domain=None,
        secure=settings.refresh_cookie_secure,
        httponly=True,
        samesite="lax",
    )


@router.get(
    "/csrf",
    response_model=CsrfTokenResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[
        Depends(rate_limit_auth_csrf),
        Depends(_require_trusted_origin_for_csrf_read),
    ],
)
async def get_csrf_token(request: Request, response: Response) -> CsrfTokenResponse:
    """Issues a pre-session CSRF cookie, or preserves an existing valid CSRF cookie."""
    settings = get_settings()
    existing = (_extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME) or "").strip()
    token = (
        existing
        if existing and verify_csrf_token(existing, allow_pre_session=True)
        else generate_pre_session_csrf_token()
    )
    _set_csrf_cookie(response, token, max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86_400)
    return CsrfTokenResponse(csrf_token=token)


@router.get(
    "/google/config",
    response_model=GoogleAuthConfigResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(rate_limit_auth_google_config)],
)
async def google_auth_config() -> GoogleAuthConfigResponse:
    """Returns Google client configuration status for frontend client initialization."""
    settings = get_settings()
    is_enabled = bool(settings.GOOGLE_AUTH_ENABLED and settings.GOOGLE_CLIENT_ID)
    return GoogleAuthConfigResponse(
        enabled=is_enabled,
        client_id=settings.GOOGLE_CLIENT_ID if is_enabled else None,
    )


@router.post(
    "/google",
    response_model=TokenResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[
        Depends(rate_limit_auth_login),
        Depends(_require_trusted_origin_for_mutation),
    ],
)
async def google_auth(
    data: GoogleAuthRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Authenticates a citizen via Google OIDC ID token and establishes a revocable session."""
    settings = get_settings()
    existing_refresh = _extract_unique_cookie(request, settings.AUTH_REFRESH_COOKIE_NAME)
    existing_csrf = _extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME)
    browser_ctx = _validate_request_origin(request, allow_fetch_metadata_without_origin=False)
    has_auth_cookies = existing_refresh is not None or existing_csrf is not None
    if browser_ctx or has_auth_cookies or request.headers.get("x-csrf-token") is not None:
        _validate_login_csrf_tokens(request)

    auth_svc = AuthService(db)
    try:
        issued = await auth_svc.authenticate_google_user_with_session(data.id_token)
    except DomainError as exc:
        msg = str(exc)
        if "not configured" in msg.lower():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=msg,
            ) from exc
        if "Staff accounts" in msg or "Privileged staff accounts" in msg:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=msg,
            ) from exc
        if "already exists" in msg.lower() or "conflict" in msg.lower():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=msg,
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=msg,
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    _set_session_cookies(
        response,
        session_id=issued.session.id,
        raw_refresh_token=issued.raw_refresh_token,
        refresh_expires_at=issued.refresh_expires_at,
        rotate_csrf=True,
    )
    return TokenResponse(
        access_token=issued.access_token,
        token_type="bearer",
        expires_in=issued.expires_in,
        user=UserResponse.model_validate(issued.user),
    )


@router.post(
    "/citizen-access",
    status_code=status.HTTP_410_GONE,
    dependencies=[Depends(rate_limit_auth_login)],
)
async def citizen_access(
    data: CitizenAccessRequest | None = None,
) -> dict[str, str]:
    """Retired unauthenticated citizen-access endpoint.

    Citizen identities must be verified through Google OpenID Connect (/auth/google).
    """
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail=(
            "The unauthenticated citizen-access endpoint has been retired. "
            "Please authenticate using Google via /api/v1/auth/google."
        ),
    )


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_auth_register)],
)
async def register(
    data: CitizenRegisterRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Public registration for citizens. Role is strictly assigned as CITIZEN."""
    auth_svc = AuthService(db)
    try:
        user = await auth_svc.register_citizen(data)
    except DomainError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    return UserResponse.model_validate(user)


@router.post(
    "/staff-register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_auth_register)],
)
async def request_staff_registration(
    data: StaffRegisterRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserResponse:
    """Public staff access request. Creates a pending account with is_active=False.
    Must be reviewed and activated by an Administrator before login is permitted.
    """
    auth_svc = AuthService(db)
    try:
        user = await auth_svc.request_staff_account(data)
    except DomainError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    return UserResponse.model_validate(user)


@router.post(
    "/admin/users",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_privileged_user(
    data: AdminCreateUserRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
) -> UserResponse:
    """Administrator-only workflow for provisioning privileged or scoped accounts
    (OPERATOR, ADMIN).
    """
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    auth_svc = AuthService(db)
    try:
        user = await auth_svc.create_privileged_user(data)
    except DomainError as exc:
        err_msg = str(exc)
        if "already exists" in err_msg.lower():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=err_msg,
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=err_msg,
        ) from exc
    except ResourceNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    return UserResponse.model_validate(user)


@router.get(
    "/admin/users",
    response_model=list[UserResponse],
    status_code=status.HTTP_200_OK,
)
async def list_users(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    is_active: bool | None = None,
) -> list[UserResponse]:
    """Administrator-only: list all registered identities, optionally filtered by active status."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_read)
    auth_svc = AuthService(db)
    users = await auth_svc.list_users(is_active=is_active)
    return [UserResponse.model_validate(u) for u in users]


@router.post(
    "/admin/users/{user_id}/activate",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
)
async def activate_user(
    user_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_admin: Annotated[User, Depends(get_current_admin)],
    data: AdminActivateUserRequest | None = None,
) -> UserResponse:
    """Administrator-only: approve/activate a pending staff or inactive user account."""
    await enforce_authenticated_rate_limit(current_admin.id, rate_limit_admin_mutation)
    if current_admin.id == user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Administrators cannot approve their own account",
        )
    auth_svc = AuthService(db)
    assigned_service_id = data.assigned_service_id if data else None
    try:
        user = await auth_svc.activate_user(
            user_id,
            assigned_service_id=assigned_service_id,
            approver=current_admin,
        )
    except ResourceNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except DomainError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return UserResponse.model_validate(user)


@router.post(
    "/login",
    response_model=TokenResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[
        Depends(rate_limit_auth_login),
        Depends(_require_trusted_origin_for_mutation),
    ],
)
async def login(
    data: UserLoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Authenticates with email and password, issuing a short-lived JWT and refresh cookie."""
    settings = get_settings()
    existing_refresh = _extract_unique_cookie(request, settings.AUTH_REFRESH_COOKIE_NAME)
    existing_csrf = _extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME)
    browser_ctx = _validate_request_origin(request, allow_fetch_metadata_without_origin=False)
    has_auth_cookies = existing_refresh is not None or existing_csrf is not None
    if browser_ctx or has_auth_cookies or request.headers.get("x-csrf-token") is not None:
        _validate_login_csrf_tokens(request)

    # Atomically reserve attempt slot BEFORE DB/bcrypt to eliminate concurrent TOCTOU races.
    await reserve_login_attempt(request, data.email)

    auth_svc = AuthService(db)
    try:
        issued = await auth_svc.authenticate_user_with_session(data.email, data.password)
    except DomainError as exc:
        msg = str(exc)
        if "pending administrator approval" in msg or "inactive" in msg:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=msg,
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=msg,
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    await clear_login_failures(request, data.email)

    _set_session_cookies(
        response,
        session_id=issued.session.id,
        raw_refresh_token=issued.raw_refresh_token,
        refresh_expires_at=issued.refresh_expires_at,
        rotate_csrf=True,
    )
    return TokenResponse(
        access_token=issued.access_token,
        token_type="bearer",
        expires_in=issued.expires_in,
        user=UserResponse.model_validate(issued.user),
    )


@router.post(
    "/refresh",
    response_model=TokenResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[
        Depends(rate_limit_auth_refresh),
        Depends(_require_trusted_origin_for_mutation),
    ],
)
async def refresh_session(
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> TokenResponse:
    """Rotates the single-use HttpOnly refresh cookie and issues a short-lived access JWT."""
    _validate_request_origin(request, allow_fetch_metadata_without_origin=False)
    csrf_session_id = _validate_session_csrf_tokens(request)

    settings = get_settings()
    raw_refresh = (_extract_unique_cookie(request, settings.AUTH_REFRESH_COOKIE_NAME) or "").strip()
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing refresh token cookie",
            headers={"WWW-Authenticate": "Bearer"},
        )

    auth_svc = AuthService(db)
    try:
        issued = await auth_svc.refresh_session(
            raw_refresh,
            expected_session_id=csrf_session_id,
        )
    except SessionCsrfMismatchError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except DomainError as exc:
        err_resp = JSONResponse(
            status_code=status.HTTP_401_UNAUTHORIZED,
            content={"detail": str(exc)},
            headers={"WWW-Authenticate": "Bearer"},
        )
        _clear_refresh_cookie(err_resp)
        return err_resp

    existing_csrf = (_extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME) or "").strip()
    _set_session_cookies(
        response,
        session_id=issued.session.id,
        raw_refresh_token=issued.raw_refresh_token,
        refresh_expires_at=issued.refresh_expires_at,
        rotate_csrf=False,
        existing_csrf_token=existing_csrf,
    )
    return TokenResponse(
        access_token=issued.access_token,
        token_type="bearer",
        expires_in=issued.expires_in,
        user=UserResponse.model_validate(issued.user),
    )


@router.get(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
)
async def get_me(
    current_user: Annotated[User, Depends(get_current_user)],
) -> UserResponse:
    """Retrieve identity profile of current authenticated user."""
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_auth_me)
    return UserResponse.model_validate(current_user)


@router.post(
    "/logout",
    response_model=LogoutResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[
        Depends(enforce_best_effort_logout_rate_limit),
        Depends(_require_trusted_origin_for_mutation),
    ],
)
async def logout(
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    auth: Annotated[object | None, Depends(bearer_scheme)] = None,
) -> LogoutResponse:
    """Revokes the active DB-backed authentication session and clears refresh cookie."""
    browser_ctx = _validate_request_origin(request, allow_fetch_metadata_without_origin=False)
    settings = get_settings()
    raw_refresh = (
        _extract_unique_cookie(request, settings.AUTH_REFRESH_COOKIE_NAME) or ""
    ).strip() or None
    _extract_unique_cookie(request, settings.AUTH_CSRF_COOKIE_NAME)

    has_csrf_or_cookies = (
        browser_ctx
        or bool(request.headers.getlist("cookie"))
        or request.headers.get("x-csrf-token") is not None
    )
    csrf_session_id: uuid.UUID | None = None
    if has_csrf_or_cookies:
        csrf_session_id = _validate_session_csrf_tokens(request)

    token_session_id: uuid.UUID | None = None
    token_user_id: uuid.UUID | None = None
    bearer_creds = getattr(auth, "credentials", None) if auth else None
    if bearer_creds:
        try:
            payload = decode_access_token(bearer_creds)
            sid_str = payload.get("sid")
            sub_str = payload.get("sub")
            if sid_str and sub_str:
                token_session_id = uuid.UUID(sid_str)
                token_user_id = uuid.UUID(sub_str)
        except (PyJWTError, ValueError) as exc:
            # When cookie + CSRF are present, allow logout to proceed using the refresh cookie.
            if not raw_refresh:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid or expired authentication token",
                    headers={"WWW-Authenticate": "Bearer"},
                ) from exc

    if (
        csrf_session_id is not None
        and token_session_id is not None
        and token_session_id != csrf_session_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CSRF token is not bound to this session.",
        )

    if not has_csrf_or_cookies and not raw_refresh and token_session_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided",
            headers={"WWW-Authenticate": "Bearer"},
        )

    auth_svc = AuthService(db)
    try:
        await auth_svc.revoke_session(
            session_id=token_session_id or (None if raw_refresh else csrf_session_id),
            user_id=token_user_id,
            raw_refresh_token=raw_refresh,
            expected_csrf_session_id=csrf_session_id,
            reason="logout",
        )
    except SessionCsrfMismatchError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except DomainError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    _clear_refresh_cookie(response)
    return LogoutResponse(status="ok", message="Successfully logged out")
