"""QueuelessBharat backend application entrypoint."""

import json
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from starlette.datastructures import Headers, MutableHeaders

from app.api.router import api_router
from app.api.v1.endpoints.health import check_health
from app.core.config import get_settings
from app.core.logging import (
    LoggingMiddleware,
    get_logger,
    sanitize_sensitive_text,
    setup_logging,
)
from app.core.rate_limit import (
    close_rate_limit_store,
    init_rate_limit_store,
    is_trusted_proxy,
)
from app.domain.exceptions import (
    ConflictError,
    DomainError,
    DuplicateIdempotencyKeyError,
    EstimationUnavailableError,
    InvalidStateTransitionError,
    OperationNotPermittedError,
    ResourceNotFoundError,
)

settings = get_settings()
logger = get_logger("app")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan manager initializing runtime services."""
    setup_logging()
    logger.info(
        "application_startup",
        environment=settings.ENVIRONMENT,
        project_name=settings.PROJECT_NAME,
        allowed_origins=settings.ALLOWED_ORIGINS,
        rate_limit_backend=settings.RATE_LIMIT_BACKEND,
    )
    await init_rate_limit_store(settings)
    try:
        yield
    finally:
        await close_rate_limit_store()
        logger.info("application_shutdown")


_docs_enabled = settings.ENVIRONMENT != "production"

app = FastAPI(
    title=settings.PROJECT_NAME,
    description=(
        "Queue intelligence platform for predictable waiting across public service touchpoints."
    ),
    version="0.1.0",
    openapi_url=f"{settings.API_V1_STR}/openapi.json" if _docs_enabled else None,
    docs_url=f"{settings.API_V1_STR}/docs" if _docs_enabled else None,
    redoc_url=f"{settings.API_V1_STR}/redoc" if _docs_enabled else None,
    lifespan=lifespan,
)


class _RequestBodyRejectedError(Exception):
    """Internal control-flow exception for malformed or oversized unbuffered streams."""

    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


class RequestBodyLimitMiddleware:
    """Enforces an application-level maximum request body size (HTTP 413).

    Protects application memory and prevents truncated-body side effects by
    validating framing headers and pre-reading bounded request bodies BEFORE
    invoking downstream routing, dependencies, or mutation handlers.
    """

    def __init__(self, app: Any, max_body_size: int | None = None) -> None:
        self.app = app
        self.max_body_size = max_body_size

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        current_settings = get_settings()
        max_size = (
            self.max_body_size
            if self.max_body_size is not None
            else current_settings.MAX_REQUEST_BODY_BYTES
        )

        response_started = False

        async def send_once(message: Any) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                if response_started:
                    return
                response_started = True
            await send(message)

        # 1. Validate framing headers prior to reading body or touching application state
        raw_headers = Headers(scope=scope)
        content_length_values = raw_headers.getlist("content-length")
        transfer_encoding_values = [
            v.strip() for v in raw_headers.getlist("transfer-encoding") if v.strip()
        ]

        if content_length_values and transfer_encoding_values:
            await self._send_error(
                send_once, 400, "Conflicting Content-Length and Transfer-Encoding headers."
            )
            return

        declared_length: int | None = None
        if content_length_values:
            parsed_lengths: list[int] = []
            for raw_len in content_length_values:
                token = raw_len.strip()
                if not token or not token.isascii() or not token.isdigit():
                    await self._send_error(send_once, 400, "Invalid Content-Length header.")
                    return
                parsed_lengths.append(int(token))
            if len(set(parsed_lengths)) > 1:
                await self._send_error(
                    send_once, 400, "Invalid or conflicting Content-Length header."
                )
                return
            declared_length = parsed_lengths[0]
            if declared_length > max_size:
                await self._send_413(send_once, max_size)
                return

        method = str(scope.get("method", "GET")).upper()
        may_carry_body = (
            method not in ("GET", "HEAD", "OPTIONS")
            or bool(transfer_encoding_values)
            or (declared_length is not None and declared_length > 0)
        )

        if may_carry_body:
            # Pre-buffer up to max_size BEFORE invoking self.app so truncated JSON
            # prefixes cannot trigger downstream handlers or DB side effects.
            body_buffer = bytearray()
            bytes_received = 0

            while True:
                try:
                    message = await receive()
                except Exception:
                    body_buffer.clear()
                    await self._send_error(
                        send_once, 400, "Malformed or incomplete request stream."
                    )
                    return

                if not isinstance(message, dict):
                    body_buffer.clear()
                    await self._send_error(send_once, 400, "Malformed request stream message.")
                    return

                msg_type = message.get("type")
                if msg_type == "http.disconnect":
                    body_buffer.clear()
                    await self._send_error(
                        send_once,
                        400,
                        "Client disconnected before completing request body.",
                    )
                    return

                if msg_type != "http.request":
                    body_buffer.clear()
                    await self._send_error(send_once, 400, "Unexpected request stream message.")
                    return

                chunk = message.get("body", b"")
                if not isinstance(chunk, bytes | bytearray):
                    body_buffer.clear()
                    await self._send_error(send_once, 400, "Malformed request body chunk.")
                    return

                more_body = message.get("more_body", False)
                if not isinstance(more_body, bool):
                    body_buffer.clear()
                    await self._send_error(send_once, 400, "Malformed request stream flag.")
                    return

                bytes_received += len(chunk)
                if bytes_received > max_size:
                    body_buffer.clear()
                    await self._send_413(send_once, max_size)
                    return

                if chunk:
                    body_buffer.extend(chunk)

                if not more_body:
                    break

            complete_body = bytes(body_buffer)
            body_buffer.clear()
            body_delivered = False

            async def replay_receive() -> dict[str, Any]:
                nonlocal body_delivered
                if not body_delivered:
                    body_delivered = True
                    return {
                        "type": "http.request",
                        "body": complete_body,
                        "more_body": False,
                    }
                next_msg = await receive()
                if (
                    isinstance(next_msg, dict)
                    and next_msg.get("type") == "http.request"
                    and next_msg.get("body")
                ):
                    return {"type": "http.request", "body": b"", "more_body": False}
                return next_msg

            await self.app(scope, replay_receive, send_once)
            return

        # 2. Guarded pass-through for headerless/zero-length safe methods (GET/HEAD/OPTIONS)
        bytes_seen = 0

        async def guarded_receive() -> Any:
            nonlocal bytes_seen
            try:
                message = await receive()
            except Exception as exc:
                raise _RequestBodyRejectedError(
                    400, "Malformed or incomplete request stream."
                ) from exc

            if not isinstance(message, dict):
                raise _RequestBodyRejectedError(400, "Malformed request stream message.")
            if message.get("type") == "http.request":
                chunk = message.get("body", b"")
                if not isinstance(chunk, bytes | bytearray):
                    raise _RequestBodyRejectedError(400, "Malformed request body chunk.")
                bytes_seen += len(chunk)
                if bytes_seen > max_size:
                    raise _RequestBodyRejectedError(
                        413,
                        f"Request body exceeds maximum allowed size of {max_size} bytes",
                    )
            return message

        try:
            await self.app(scope, guarded_receive, send_once)
        except _RequestBodyRejectedError as exc:
            if not response_started:
                await self._send_error(send_once, exc.status_code, exc.detail)

    async def _send_413(self, send: Any, max_size: int) -> None:
        await self._send_error(
            send,
            413,
            f"Request body exceeds maximum allowed size of {max_size} bytes",
        )

    async def _send_error(self, send: Any, status_code: int, detail: str) -> None:
        body = json.dumps({"detail": detail}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status_code,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("latin1")),
                ],
            }
        )
        await send(
            {
                "type": "http.response.body",
                "body": body,
                "more_body": False,
            }
        )


_CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://accounts.google.com; "
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://accounts.google.com; "
    "img-src 'self' data: https://fastapi.tiangolo.com https://*.googleusercontent.com; "
    "font-src 'self' data:; "
    "connect-src 'self' http: https: ws: wss:; "
    "frame-src 'self' https://accounts.google.com; "
    "frame-ancestors 'none'; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self';"
)


class SecurityHeadersMiddleware:
    """Pure ASGI middleware enforcing standard HTTP security headers on every response."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        current_settings = get_settings()
        raw_headers = Headers(scope=scope)
        scheme = scope.get("scheme", "http")
        client = scope.get("client")
        direct_ip = client[0] if client else ""
        forwarded_proto = (raw_headers.get("x-forwarded-proto") or "").strip().lower()
        is_trusted_https = (
            current_settings.TRUST_PROXY_HEADERS
            and is_trusted_proxy(direct_ip, current_settings.TRUSTED_PROXIES)
            and forwarded_proto == "https"
        )
        emit_hsts = current_settings.ENABLE_HSTS or (
            current_settings.ENVIRONMENT in ("production", "staging")
            and (scheme == "https" or is_trusted_https)
        )
        req_path = str(scope.get("path", ""))
        auth_prefix = f"{current_settings.API_V1_STR.rstrip('/')}/auth"
        is_auth_route = req_path == auth_prefix or req_path.startswith(f"{auth_prefix}/")

        async def send_with_security_headers(message: Any) -> None:
            if message.get("type") == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                headers["Content-Security-Policy"] = _CSP_POLICY
                headers["X-XSS-Protection"] = "0"
                headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
                if is_auth_route:
                    headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
                    headers["Pragma"] = "no-cache"
                    headers["Expires"] = "0"
                if emit_hsts:
                    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
            await send(message)

        await self.app(scope, receive, send_with_security_headers)


class UnhandledExceptionMiddleware:
    """Catches unhandled exceptions inside CORS/Logging/Security layers so 500 responses
    remain sanitized and retain security headers, request IDs, and permitted CORS headers.
    """

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        response_started = False

        async def send_tracker(message: Any) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, send_tracker)
        except _RequestBodyRejectedError:
            raise
        except Exception as exc:
            sanitized_error = sanitize_sensitive_text(str(exc))
            logger.error(
                "unhandled_server_error",
                path=scope.get("path", ""),
                method=scope.get("method", ""),
                error=sanitized_error,
                exc_info=True,
            )
            if response_started:
                raise
            response = JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={"detail": "An internal server error occurred. Please try again later."},
            )
            await response(scope, receive, send)


# Middleware registration order (LIFO execution: last registered is outermost).
# Runtime order: SecurityHeaders -> Logging -> CORS -> BodyLimit -> Exception -> App.
app.add_middleware(UnhandledExceptionMiddleware)
app.add_middleware(RequestBodyLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Retry-After"],
)
app.add_middleware(LoggingMiddleware)
app.add_middleware(SecurityHeadersMiddleware)


# Domain exception handlers for clean RESTful error mapping
@app.exception_handler(ResourceNotFoundError)
async def resource_not_found_handler(request: Request, exc: ResourceNotFoundError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content={"detail": exc.message, "entity": exc.entity_name, "identifier": exc.identifier},
    )


@app.exception_handler(InvalidStateTransitionError)
async def invalid_transition_handler(
    request: Request, exc: InvalidStateTransitionError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={
            "detail": exc.message,
            "current_status": exc.current_status,
            "target_status": exc.target_status,
        },
    )


@app.exception_handler(DuplicateIdempotencyKeyError)
async def duplicate_idempotency_handler(
    request: Request, exc: DuplicateIdempotencyKeyError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={"detail": exc.message, "idempotency_key": exc.idempotency_key},
    )


@app.exception_handler(EstimationUnavailableError)
async def estimation_unavailable_handler(
    request: Request, exc: EstimationUnavailableError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": exc.message, "reason": exc.reason},
    )


@app.exception_handler(OperationNotPermittedError)
async def operation_not_permitted_handler(
    request: Request, exc: OperationNotPermittedError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_403_FORBIDDEN,
        content={"detail": exc.message},
    )


@app.exception_handler(ConflictError)
async def conflict_error_handler(request: Request, exc: ConflictError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={"detail": exc.message},
    )


@app.exception_handler(DomainError)
async def domain_error_handler(request: Request, exc: DomainError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"detail": exc.message},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Safe fail-closed 500 handler preventing database/stack trace disclosure
    and credential leakage.
    """
    sanitized_error = sanitize_sensitive_text(str(exc))
    logger.error(
        "unhandled_server_error",
        path=request.url.path,
        method=request.method,
        error=sanitized_error,
        exc_info=True,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal server error occurred. Please try again later."},
    )


# Root-level health check endpoint for AWS ALB targets
app.add_api_route("/health", check_health, methods=["GET"], include_in_schema=False)

# Mount versioned API routes
app.include_router(api_router, prefix=settings.API_V1_STR)


@app.api_route("/docs", methods=["GET", "HEAD"], include_in_schema=False)
async def docs_redirect() -> RedirectResponse:
    """Convenience redirect to Swagger documentation (disabled in production)."""
    current_settings = get_settings()
    if current_settings.ENVIRONMENT == "production":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")
    return RedirectResponse(url=f"{current_settings.API_V1_STR}/docs")


@app.get("/", include_in_schema=False)
async def root() -> dict[str, str]:
    """Root info response."""
    current_settings = get_settings()
    info = {
        "service": current_settings.PROJECT_NAME,
        "health_url": f"{current_settings.API_V1_STR}/health",
    }
    if current_settings.ENVIRONMENT != "production":
        info["docs_url"] = f"{current_settings.API_V1_STR}/docs"
    return info
