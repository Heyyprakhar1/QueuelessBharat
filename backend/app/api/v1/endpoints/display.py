"""Facility-scoped display credential management & public read-only display board endpoints."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_operator
from app.core.rate_limit import (
    enforce_authenticated_rate_limit,
    enforce_display_board_rate_limit,
    enforce_display_invalid_credential_rate_limit,
    rate_limit_operations_mutation,
    rate_limit_reports_read,
)
from app.db.session import get_db
from app.domain.models import User
from app.schemas.display import (
    DisplayBoardResponse,
    DisplayTokenCreateRequest,
    DisplayTokenInventoryResponse,
    DisplayTokenItemResponse,
    DisplayTokenRevokeRequest,
    DisplayTokenRotateRequest,
    DisplayTokenSecretResponse,
)
from app.services.access_scope_service import AccessScopeService
from app.services.display_service import (
    DisplayIneligibleError,
    DisplayService,
    InvalidDisplayCredentialError,
    hash_display_token,
    is_valid_display_token_format,
)

_NO_STORE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    "Pragma": "no-cache",
    "Expires": "0",
    "X-Content-Type-Options": "nosniff",
}

_FORBIDDEN_QUERY_KEYS = {
    "token",
    "display_token",
    "x-display-token",
    "x_display_token",
    "access_token",
    "auth",
    "authorization",
    "key",
    "api_key",
    "secret",
    "credential",
}

manage_router = APIRouter(
    prefix="/operations/facilities/{facility_id}/display-tokens",
    tags=["Display Credentials"],
)

public_router = APIRouter(
    prefix="/display",
    tags=["Public Queue Display"],
)


def _apply_no_store(response: Response) -> None:
    for header, value in _NO_STORE_HEADERS.items():
        response.headers[header] = value


@manage_router.get("", response_model=DisplayTokenInventoryResponse)
async def list_facility_display_tokens(
    facility_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    include_inactive: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> DisplayTokenInventoryResponse:
    """List display credentials and eligibility status for an authorized facility."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_reports_read)
    _apply_no_store(response)
    svc = DisplayService(db)
    return await svc.list_display_tokens(
        facility_id=facility_id,
        actor=current_user,
        include_inactive=include_inactive,
        limit=limit,
        offset=offset,
    )


@manage_router.post(
    "",
    response_model=DisplayTokenSecretResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_facility_display_token(
    facility_id: uuid.UUID,
    data: DisplayTokenCreateRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
) -> DisplayTokenSecretResponse:
    """Create a new display credential. Plaintext token is returned ONCE."""
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    _apply_no_store(response)
    svc = DisplayService(db)
    return await svc.create_display_token(
        facility_id=facility_id,
        data=data,
        actor=current_user,
    )


@manage_router.post(
    "/{token_id}/rotate",
    response_model=DisplayTokenSecretResponse,
)
async def rotate_facility_display_token(
    facility_id: uuid.UUID,
    token_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: DisplayTokenRotateRequest | None = None,
) -> DisplayTokenSecretResponse:
    """Atomically revoke an active display credential and issue a replacement ONCE.

    Rotation creates a new credential with a distinct ``credential.id``; callers must
    pass the returned replacement ID to revoke the newly issued screen credential.
    """
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    _apply_no_store(response)
    svc = DisplayService(db)
    return await svc.rotate_display_token(
        facility_id=facility_id,
        token_id=token_id,
        data=data or DisplayTokenRotateRequest(),
        actor=current_user,
    )


@manage_router.post(
    "/{token_id}/revoke",
    response_model=DisplayTokenItemResponse,
)
async def revoke_facility_display_token(
    facility_id: uuid.UUID,
    token_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_current_operator)],
    data: DisplayTokenRevokeRequest | None = None,
) -> DisplayTokenItemResponse:
    """Revoke a facility display credential immediately.

    Idempotent on already-revoked or pre-rotation IDs: revoking an old rotated ID does
    not revoke its replacement credential.
    """
    await AccessScopeService(db).require_facility_manager(current_user, facility_id)
    await enforce_authenticated_rate_limit(current_user.id, rate_limit_operations_mutation)
    _apply_no_store(response)
    svc = DisplayService(db)
    return await svc.revoke_display_token(
        facility_id=facility_id,
        token_id=token_id,
        data=data or DisplayTokenRevokeRequest(),
        actor=current_user,
    )


@public_router.get("/board", response_model=DisplayBoardResponse)
async def get_public_display_board(
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    x_display_token: Annotated[str | None, Header(alias="X-Display-Token")] = None,
) -> DisplayBoardResponse:
    """Return PII-free public queue board authorized solely via X-Display-Token header."""
    _apply_no_store(response)

    # Strictly forbid passing credentials via query string.
    if request.query_params:
        lower_keys = {k.strip().lower() for k in request.query_params.keys()}
        if lower_keys & _FORBIDDEN_QUERY_KEYS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Display credentials must be sent via the X-Display-Token header, "
                    "never in query parameters."
                ),
                headers=_NO_STORE_HEADERS,
            )

    # Dedicated fail-closed per-IP and per-credential Valkey rate limits.
    token_bucket_hash = (
        hash_display_token(x_display_token)[:32]
        if is_valid_display_token_format(x_display_token)
        else None
    )
    await enforce_display_board_rate_limit(request, token_bucket_hash)

    svc = DisplayService(db)
    try:
        return await svc.get_public_display_board(x_display_token)
    except InvalidDisplayCredentialError as exc:
        # Malformed tokens already consumed display_board_invalid_ip before lookup.
        if token_bucket_hash is not None:
            await enforce_display_invalid_credential_rate_limit(request)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers=_NO_STORE_HEADERS,
        ) from exc
    except DisplayIneligibleError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            headers=_NO_STORE_HEADERS,
        ) from exc
