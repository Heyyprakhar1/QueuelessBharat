"""FastAPI dependency injection utilities for authentication and authorization."""

import uuid
from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWTError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import decode_access_token
from app.db.session import get_db
from app.domain.enums import UserRole
from app.domain.models import User
from app.services.auth_service import AuthService

bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_user_optional(
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User | None:
    """Optionally resolves current user if a valid session-backed bearer JWT is provided."""
    if not auth or not auth.credentials:
        return None

    try:
        payload = decode_access_token(auth.credentials)
        user_id_str = payload.get("sub")
        session_id_str = payload.get("sid")
        if not user_id_str or not session_id_str:
            return None
        user_id = uuid.UUID(user_id_str)
        session_id = uuid.UUID(session_id_str)
    except (PyJWTError, ValueError):
        return None

    auth_svc = AuthService(db)
    validated = await auth_svc.validate_active_session_user(
        user_id=user_id,
        session_id=session_id,
    )
    if not validated:
        return None
    user, _ = validated
    return user


async def get_current_user(
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    """Enforces session-backed authentication; returns active User or raises HTTP 401."""
    if not auth or not auth.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        payload = decode_access_token(auth.credentials)
        user_id_str = payload.get("sub")
        session_id_str = payload.get("sid")
        if not user_id_str or not session_id_str:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid token payload",
                headers={"WWW-Authenticate": "Bearer"},
            )
        user_id = uuid.UUID(user_id_str)
        session_id = uuid.UUID(session_id_str)
    except PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed token identifier",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    auth_svc = AuthService(db)
    validated = await auth_svc.validate_active_session_user(
        user_id=user_id,
        session_id=session_id,
    )
    if not validated:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication session is expired, revoked, or inactive",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user, _ = validated
    return user


def require_roles(*allowed_roles: UserRole) -> Callable[[User], User]:
    """Dependency factory checking that authenticated user holds one of the required roles."""

    def role_checker(
        current_user: Annotated[User, Depends(get_current_user)],
    ) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Forbidden: role '{current_user.role}' lacks permission for this action",
            )
        return current_user

    return role_checker


# Role-specific shortcut dependencies
get_current_citizen = require_roles(UserRole.CITIZEN, UserRole.ADMIN)
get_current_operator = require_roles(UserRole.OPERATOR, UserRole.ADMIN)
get_current_admin = require_roles(UserRole.ADMIN)
