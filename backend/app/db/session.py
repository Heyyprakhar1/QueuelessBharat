"""SQLAlchemy database engine and async session factory."""

import asyncio
import os
from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import get_settings
from app.core.logging import get_logger

settings = get_settings()
logger = get_logger("db")

is_testing = os.environ.get("TESTING", "").strip().lower() in ("true", "1", "yes")

engine_kwargs: dict = {
    "echo": False,
    "future": True,
    "connect_args": {
        "server_settings": {
            "statement_timeout": str(settings.DB_STATEMENT_TIMEOUT_MS),
            "idle_in_transaction_session_timeout": str(settings.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS),
        }
    },
}

if is_testing:
    engine_kwargs["poolclass"] = NullPool
else:
    engine_kwargs.update(
        {
            "pool_pre_ping": True,
            "pool_size": settings.DB_POOL_SIZE,
            "max_overflow": settings.DB_MAX_OVERFLOW,
            "pool_timeout": settings.DB_POOL_TIMEOUT_SECONDS,
            "pool_recycle": settings.DB_POOL_RECYCLE_SECONDS,
        }
    )

engine = create_async_engine(settings.async_database_url, **engine_kwargs)

async_session_factory = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    autoflush=False,
    expire_on_commit=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an async database session."""
    async with async_session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def check_db_connectivity(timeout_seconds: float | None = None) -> bool:
    """Verifies active connectivity to PostgreSQL within a bounded timeout."""
    timeout = (
        settings.DB_HEALTHCHECK_TIMEOUT_SECONDS if timeout_seconds is None else timeout_seconds
    )

    async def _probe() -> bool:
        async with engine.connect() as conn:
            result = await conn.execute(text("SELECT 1"))
            return result.scalar() == 1

    try:
        return await asyncio.wait_for(_probe(), timeout=timeout)
    except TimeoutError:
        logger.warning("database_connectivity_check_timed_out", timeout_seconds=timeout)
        return False
    except Exception as exc:
        logger.warning("database_connectivity_check_failed", error_type=type(exc).__name__)
        return False
