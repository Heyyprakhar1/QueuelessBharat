"""Structured logging configuration and secret redaction."""

import logging
import re
import sys
import time
import uuid
from typing import Any

import structlog
from fastapi import Request
from starlette.datastructures import MutableHeaders

from app.core.config import get_settings
from app.core.rate_limit import resolve_client_ip

SENSITIVE_KEYS = {
    "password",
    "token",
    "secret",
    "authorization",
    "api_key",
    "access_key",
    "refresh_token",
    "cookie",
    "credentials",
}

_SENSITIVE_PATTERNS = [
    # DB URI password: postgresql://user:password@host...
    (
        re.compile(r"(postgres(?:ql)?(?:\+[a-z0-9_]+)?://[^:]+:)([^@]+)(@)", re.IGNORECASE),
        r"\1[REDACTED_DB_PASS]\3",
    ),
    # Bearer tokens and JWTs
    (
        re.compile(
            r"Bearer\s+ey[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+\.[A-Za-z0-9-_.+/=]*", re.IGNORECASE
        ),
        "Bearer [REDACTED_JWT]",
    ),
    (
        re.compile(r"ey[A-Za-z0-9-_=]{10,}\.ey[A-Za-z0-9-_=]{10,}\.[A-Za-z0-9-_.+/=]*"),
        "[REDACTED_JWT]",
    ),
    # QueuelessBharat public queue display credentials (qbd_ prefix)
    (
        re.compile(r"qbd_[A-Za-z0-9_-]{8,}"),
        "[REDACTED_DISPLAY_TOKEN]",
    ),
    # Sensitive key-value pairs (password=xyz, secret=xyz, token=xyz)
    (
        re.compile(
            r"""(?i)(["']?(?:password|secret|auth_secret|access_token|refresh_token|api_key)["']?\s*[:=]\s*["']?)[^"',\s}]+(["']?)"""
        ),
        r"\1[REDACTED]\2",
    ),
]


def sanitize_sensitive_text(text: str) -> str:
    """Sanitizes passwords, secrets, tokens, and database credentials from freeform error text."""
    if not text:
        return text
    for pattern, replacement in _SENSITIVE_PATTERNS:
        text = pattern.sub(replacement, text)
    return text


def redact_sensitive_data(
    logger: logging.Logger, method_name: str, event_dict: dict[str, Any]
) -> dict[str, Any]:
    """Redacts known sensitive keys and sanitizes sensitive values from log event dictionaries."""
    for key, value in list(event_dict.items()):
        key_lower = key.lower()
        if any(s in key_lower for s in SENSITIVE_KEYS):
            event_dict[key] = "[REDACTED]"
        elif isinstance(value, str):
            event_dict[key] = sanitize_sensitive_text(value)
        elif isinstance(value, dict):
            event_dict[key] = redact_sensitive_data(logger, method_name, value)
    return event_dict


def setup_logging() -> None:
    """Configures structured logging for application and external libraries."""
    settings = get_settings()

    log_level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)

    shared_processors: list[structlog.types.Processor] = [
        structlog.contextvars.merge_contextvars,
        structlog.stdlib.add_logger_name,
        structlog.stdlib.add_log_level,
        structlog.processors.TimeStamper(fmt="iso", utc=True),
        redact_sensitive_data,
        structlog.processors.StackInfoRenderer(),
    ]

    if settings.ENVIRONMENT == "development":
        # Formatted console output for local development
        renderer = structlog.dev.ConsoleRenderer(colors=True)
    else:
        # Structured JSON records for staging and production (CloudWatch)
        renderer = structlog.processors.JSONRenderer()

    structlog.configure(
        processors=[
            *shared_processors,
            structlog.stdlib.PositionalArgumentsFormatter(),
            structlog.processors.UnicodeDecoder(),
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )

    formatter = structlog.stdlib.ProcessorFormatter(
        foreign_pre_chain=shared_processors,
        processors=[
            structlog.stdlib.ProcessorFormatter.remove_processors_meta,
            renderer,
        ],
    )

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)

    root_logger = logging.getLogger()
    root_logger.handlers = [handler]
    root_logger.setLevel(log_level)

    # Silence overly verbose external loggers
    logging.getLogger("uvicorn.access").handlers = []
    logging.getLogger("uvicorn.access").propagate = False


def get_logger(name: str = "queless") -> structlog.stdlib.BoundLogger:
    """Returns a bound structured logger."""
    return structlog.get_logger(name)


_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def sanitize_request_id(raw_id: str | None) -> str:
    """Validates caller-supplied X-Request-ID or issues a fresh random UUID hex."""
    if raw_id:
        candidate = raw_id.strip()
        if _REQUEST_ID_PATTERN.fullmatch(candidate):
            return candidate
    return uuid.uuid4().hex


class LoggingMiddleware:
    """Pure ASGI middleware capturing structured logs and X-Request-ID across all responses."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request = Request(scope)
        request_id = sanitize_request_id(request.headers.get("X-Request-ID"))
        client_ip = resolve_client_ip(request)
        start_time = time.perf_counter()

        logger = get_logger("http_access")
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=request_id, client_ip=client_ip)

        status_code = 500

        async def send_with_request_id(message: Any) -> None:
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = message.get("status", 500)
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        except Exception as exc:
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            logger.error(
                "request_failed",
                path=scope.get("path", ""),
                method=scope.get("method", ""),
                status=500,
                duration_ms=duration_ms,
                error=sanitize_sensitive_text(str(exc)),
            )
            raise
        else:
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            logger.info(
                "request_completed",
                path=scope.get("path", ""),
                method=scope.get("method", ""),
                status=status_code,
                duration_ms=duration_ms,
            )
