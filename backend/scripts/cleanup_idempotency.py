"""Read-only idempotency key retention report CLI (Phase 2D safety gate).

Safety decision:
- Destructive deletion of `queue_idempotency_keys` is INTENTIONALLY DISABLED because
  deleting an expired key makes a delayed retry indistinguishable from a brand-new
  request. For non-entity-scoped mutations such as `call_next` (or `check_in`),
  deleting the key would allow a delayed retry to call a DIFFERENT participant or
  mint a duplicate token.
- Even a terminal linked `queue_session` does NOT prove a historical `call_next` or
  check-in key can never be replayed.
- Until durable replay tombstones with an approved retention contract are designed,
  this utility operates strictly in read-only report mode and refuses `--execute`.
- NEVER deletes `queue_events`, `queue_sessions`, `service_sessions`, or audit logs.
"""

import argparse
import asyncio
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import async_session_factory
from app.domain.enums import QueueSessionStatus
from app.domain.models import QueueIdempotencyKey, QueueSession

TERMINAL_STATUSES = (
    QueueSessionStatus.COMPLETED.value,
    QueueSessionStatus.CANCELLED.value,
    QueueSessionStatus.NO_SHOW.value,
)


async def report_idempotency_retention(
    session: AsyncSession,
    *,
    retention_days: int = 30,
    execute: bool = False,
    now: datetime | None = None,
) -> dict[str, int | bool | str]:
    """Reports age/status breakdown of `queue_idempotency_keys`; refuses destructive delete."""
    if retention_days < 1:
        raise ValueError("retention_days must be at least 1 day.")
    if execute:
        raise RuntimeError(
            "Destructive idempotency cleanup is disabled for replay safety: deleting expired "
            "keys without durable replay tombstones would allow delayed retries (especially "
            "`call_next` and `check_in`) to execute new logical mutations. Run without "
            "`--execute` for read-only reporting."
        )

    ref_time = now or datetime.now(UTC)
    cutoff = ref_time - timedelta(days=retention_days)

    total_keys = int(
        (await session.execute(select(func.count(QueueIdempotencyKey.id)))).scalar_one()
    )
    older_terminal_count = int(
        (
            await session.execute(
                select(func.count(QueueIdempotencyKey.id))
                .select_from(QueueIdempotencyKey)
                .join(QueueSession, QueueIdempotencyKey.queue_session_id == QueueSession.id)
                .where(
                    QueueIdempotencyKey.created_at < cutoff,
                    QueueSession.status.in_(TERMINAL_STATUSES),
                )
            )
        ).scalar_one()
    )
    older_non_terminal_count = int(
        (
            await session.execute(
                select(func.count(QueueIdempotencyKey.id))
                .select_from(QueueIdempotencyKey)
                .join(QueueSession, QueueIdempotencyKey.queue_session_id == QueueSession.id)
                .where(
                    QueueIdempotencyKey.created_at < cutoff,
                    QueueSession.status.notin_(TERMINAL_STATUSES),
                )
            )
        ).scalar_one()
    )

    return {
        "mode": "report_only",
        "destructive_cleanup_enabled": False,
        "execute": False,
        "retention_days": retention_days,
        "cutoff": cutoff.isoformat(),
        "total_keys": total_keys,
        "older_terminal_keys": older_terminal_count,
        "older_non_terminal_keys": older_non_terminal_count,
        "deleted_count": 0,
    }


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Read-only retention report for queue idempotency keys (deletion disabled)."
    )
    parser.add_argument(
        "--retention-days",
        type=int,
        default=30,
        help="Reporting age threshold in days (default: 30, min: 1).",
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Disabled for replay safety; passing this flag exits with an error.",
    )
    return parser.parse_args()


async def _main() -> None:
    args = _parse_args()
    async with async_session_factory() as session:
        result = await report_idempotency_retention(
            session,
            retention_days=args.retention_days,
            execute=args.execute,
        )
    print(
        f"[REPORT-ONLY] cutoff={result['cutoff']} total={result['total_keys']} "
        f"older_terminal={result['older_terminal_keys']} "
        f"older_non_terminal={result['older_non_terminal_keys']} deleted=0"
    )


if __name__ == "__main__":
    asyncio.run(_main())
