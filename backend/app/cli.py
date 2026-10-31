"""QueuelessBharat Administrative CLI.

Provides out-of-band administrative operational tasks such as one-time
production root administrator bootstrap. Never exposed over HTTP.
"""

import argparse
import asyncio
import getpass
import os
import re
import sys
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession

from app.core.logging import get_logger
from app.core.security import get_password_hash, validate_admin_password_strength
from app.db.session import engine
from app.domain.enums import UserRole
from app.domain.models import User

logger = get_logger("admin.cli")

# Fixed 32-bit integer key for PostgreSQL advisory locking
BOOTSTRAP_LOCK_KEY = 987654321


def validate_admin_email(email: str) -> str:
    """Validates that the email address is well-formed."""
    cleaned = email.strip().lower()
    pattern = r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$"
    if not re.match(pattern, cleaned):
        raise ValueError(f"Invalid administrator email address: '{email}'")
    return cleaned


def get_bootstrap_password() -> str:
    """Safely retrieves the bootstrap password without exposing it in CLI arguments.

    Order of resolution:
    1. BOOTSTRAP_ADMIN_PASSWORD_FILE (recommended for container secrets)
    2. BOOTSTRAP_ADMIN_PASSWORD (for automated headless test/CI environments)
    3. Interactive TTY prompt via getpass
    """
    pwd_file = os.environ.get("BOOTSTRAP_ADMIN_PASSWORD_FILE")
    if pwd_file:
        file_path = Path(pwd_file)
        if not file_path.is_file():
            raise ValueError(f"Password file '{pwd_file}' does not exist or is not a regular file.")
        content = file_path.read_text(encoding="utf-8").strip()
        if not content:
            raise ValueError(f"Password file '{pwd_file}' is empty.")
        return content

    env_pwd = os.environ.get("BOOTSTRAP_ADMIN_PASSWORD")
    if env_pwd:
        pwd = env_pwd.strip()
        if not pwd:
            raise ValueError("BOOTSTRAP_ADMIN_PASSWORD environment variable is empty.")
        return pwd

    if sys.stdin.isatty():
        p1 = getpass.getpass("Enter Root Admin Password: ")
        if not p1:
            raise ValueError("Password cannot be empty.")
        p2 = getpass.getpass("Confirm Root Admin Password: ")
        if p1 != p2:
            raise ValueError("Passwords do not match.")
        return p1

    raise ValueError(
        "Password must be supplied via BOOTSTRAP_ADMIN_PASSWORD_FILE, "
        "BOOTSTRAP_ADMIN_PASSWORD, or an interactive TTY."
    )


async def acquire_advisory_lock(target: AsyncConnection | AsyncSession) -> bool:
    """Attempts to acquire a PostgreSQL advisory lock on a pinned connection or session.

    Safety invariants:
    - Dialect is inspected explicitly: if dialect is PostgreSQL, locking is mandatory.
    - If database errors/disconnects occur on PostgreSQL, fail closed by raising RuntimeError.
    - Never swallow database exceptions into 'True'.
    - If dialect is non-PostgreSQL (e.g. SQLite test engine), skip advisory lock.
    """
    if isinstance(target, AsyncSession):
        conn = await target.connection()
    else:
        conn = target

    if conn.dialect.name != "postgresql":
        return True

    try:
        res = await conn.execute(
            text("SELECT pg_try_advisory_lock(:lock_key);"),
            {"lock_key": BOOTSTRAP_LOCK_KEY},
        )
        val = res.scalar()
        return bool(val)
    except Exception as exc:
        logger.error("bootstrap_advisory_lock_failed", error=str(exc))
        raise RuntimeError(
            f"PostgreSQL advisory lock acquisition failed due to database error: {exc}"
        ) from exc


async def release_advisory_lock(target: AsyncConnection | AsyncSession) -> bool:
    """Releases the PostgreSQL advisory lock on the pinned connection or session.

    Returns True if successfully unlocked, or True if skipped for non-PostgreSQL dialects.
    Raises RuntimeError if unlock query returns False or fails due to a database error.
    """
    if isinstance(target, AsyncSession):
        conn = await target.connection()
    else:
        conn = target

    if conn.dialect.name != "postgresql":
        return True

    try:
        res = await conn.execute(
            text("SELECT pg_advisory_unlock(:lock_key);"),
            {"lock_key": BOOTSTRAP_LOCK_KEY},
        )
        unlocked = bool(res.scalar())
        if not unlocked:
            logger.error("bootstrap_advisory_unlock_not_held")
            raise RuntimeError(
                "PostgreSQL advisory unlock failed: lock was not held or could not be released."
            )
        return True
    except Exception as exc:
        logger.error("bootstrap_advisory_unlock_error", error=str(exc))
        raise RuntimeError(
            f"PostgreSQL advisory unlock failed due to database error: {exc}"
        ) from exc


async def run_bootstrap(
    email: str,
    full_name: str,
    password: str,
    session: AsyncSession | None = None,
    connection: AsyncConnection | None = None,
) -> tuple[bool, str]:
    """Atomically creates the root administrator identity if none exists.

    Enforces:
    - Connection pinning throughout lock acquisition, data queries, and lock release.
    - Mutual exclusion via PostgreSQL advisory lock on the pinned connection.
    - Check for any existing administrator (active or inactive).
    - Email uniqueness validation.
    - High-entropy password verification.
    - Atomic database commit and structured audit logging.
    - Guaranteed lock release in finally block on success, rollback, and unexpected exceptions.

    Returns (success: bool, message: str).
    """
    email_clean = validate_admin_email(email)
    validate_admin_password_strength(password)
    name_clean = full_name.strip() or "System Administrator"

    owns_conn = connection is None
    if connection is not None:
        conn = connection
    else:
        conn = await engine.connect()

    lock_acquired = False
    owns_session = session is None
    db_session = session if session is not None else AsyncSession(bind=conn, expire_on_commit=False)

    try:
        # 1. Acquire PostgreSQL advisory lock on the pinned connection
        lock_acquired = await acquire_advisory_lock(conn)
        if not lock_acquired:
            return False, "Another administrative bootstrap process is currently running."

        # 2. Check for ANY existing ADMIN accounts (active or inactive)
        existing_admin_stmt = select(User).where(User.role == UserRole.ADMIN)
        existing_admin = (await db_session.execute(existing_admin_stmt)).scalars().first()
        if existing_admin:
            return (
                False,
                f"Bootstrap aborted: An administrator account ('{existing_admin.email}') "
                f"already exists. Refusing to create or overwrite administrative credentials.",
            )

        # 3. Check for email collision
        existing_user_stmt = select(User).where(User.email == email_clean)
        existing_user = (await db_session.execute(existing_user_stmt)).scalars().first()
        if existing_user:
            return (
                False,
                f"Bootstrap aborted: A user account with email '{email_clean}' already exists.",
            )

        # 4. Hash password with bcrypt
        hashed_pw = get_password_hash(password)

        # 5. Persist administrator entity atomically
        admin_user = User(
            email=email_clean,
            full_name=name_clean,
            hashed_password=hashed_pw,
            role=UserRole.ADMIN,
            is_active=True,
            assigned_service_id=None,
        )
        db_session.add(admin_user)
        await db_session.commit()
        if owns_conn and conn.in_transaction():
            await conn.commit()
        await db_session.refresh(admin_user)

        # 6. Structured audit log
        logger.info(
            "admin_bootstrap_completed",
            admin_id=str(admin_user.id),
            email=admin_user.email,
            role=admin_user.role,
            is_active=admin_user.is_active,
        )

        return True, f"Root administrator '{admin_user.email}' bootstrapped successfully."

    except Exception as exc:
        await db_session.rollback()
        if owns_conn and conn.in_transaction():
            await conn.rollback()
        raise exc
    finally:
        unlock_exc: Exception | None = None
        if lock_acquired and not conn.closed:
            try:
                await release_advisory_lock(conn)
            except Exception as exc:
                unlock_exc = exc

        if owns_session:
            await db_session.close()

        if owns_conn and not conn.closed:
            try:
                if conn.in_transaction():
                    await conn.rollback()
            finally:
                await conn.close()

        if unlock_exc is not None:
            raise unlock_exc


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli",
        description="QueuelessBharat Administrative CLI",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    bootstrap_parser = subparsers.add_parser(
        "bootstrap-admin",
        help="One-time secure initialization of root administrator.",
    )
    bootstrap_parser.add_argument(
        "--email",
        type=str,
        default=None,
        help="Email address for the root administrator.",
    )
    bootstrap_parser.add_argument(
        "--full-name",
        "--name",
        type=str,
        default=None,
        help="Display name for the root administrator.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """Main CLI entrypoint."""
    try:
        args = parse_args(argv)
    except SystemExit as exc:
        return exc.code if isinstance(exc.code, int) else 1

    if args.command == "bootstrap-admin":
        email = args.email
        if not email:
            if sys.stdin.isatty():
                try:
                    email = input("Enter Root Admin Email: ").strip()
                except (EOFError, KeyboardInterrupt):
                    print("\nOperation cancelled.", file=sys.stderr)
                    return 1
            else:
                print(
                    "Error: Admin email must be specified via --email or interactive prompt.",
                    file=sys.stderr,
                )
                return 1

        full_name = args.full_name
        if not full_name:
            if sys.stdin.isatty():
                try:
                    full_name = input("Enter Root Admin Full Name [System Administrator]: ").strip()
                except (EOFError, KeyboardInterrupt):
                    print("\nOperation cancelled.", file=sys.stderr)
                    return 1
            if not full_name:
                full_name = "System Administrator"

        try:
            password = get_bootstrap_password()
        except ValueError as err:
            print(f"Error: {err}", file=sys.stderr)
            return 1

        try:
            success, msg = asyncio.run(
                run_bootstrap(email=email, full_name=full_name, password=password)
            )
        except Exception as exc:
            print(f"Error: Database bootstrap failed: {exc}", file=sys.stderr)
            return 1

        if success:
            print(f"Success: {msg}")
            return 0
        else:
            print(f"Error: {msg}", file=sys.stderr)
            return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
