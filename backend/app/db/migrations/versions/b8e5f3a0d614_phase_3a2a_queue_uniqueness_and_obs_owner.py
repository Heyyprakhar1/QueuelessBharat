"""phase 3a.2a active citizen queue uniqueness and observation ownership

Revision ID: b8e5f3a0d614
Revises: a7d4e2f9c503
Create Date: 2026-12-27 12:35:00.000000

Notes:
- M-01: Adds partial unique index `uq_queue_sessions_active_user_service` enforcing
  at most one active citizen-owned session (`WAITING`, `CALLED`, `IN_SERVICE`) per
  `(service_id, user_uuid)`. Operator walk-ins (`user_uuid IS NULL`) and terminal
  rejoins (`COMPLETED`, `CANCELLED`, `NO_SHOW`) remain allowed.
- Preflight strictly refuses to migrate if duplicate active citizen sessions exist
  (never deletes, merges, or mutates historical records).
- M-02: Adds nullable `wait_observations.submitted_by_user_id` FK (`users.id`,
  `ON DELETE SET NULL`), supporting index, and upper-bound checks matching API
  validation (with preflight check for out-of-range historical rows).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b8e5f3a0d614"
down_revision: str | None = "a7d4e2f9c503"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    conn = op.get_bind()

    # M-01 Preflight: fail closed if historical duplicate active citizen sessions exist.
    dup_rows = conn.execute(
        sa.text(
            """
            SELECT service_id, user_uuid, COUNT(*) AS active_count
            FROM queue_sessions
            WHERE user_uuid IS NOT NULL
              AND status IN ('WAITING', 'CALLED', 'IN_SERVICE')
            GROUP BY service_id, user_uuid
            HAVING COUNT(*) > 1
            ORDER BY active_count DESC
            LIMIT 20
            """
        )
    ).all()
    if dup_rows:
        sample = ", ".join(
            f"(service_id={r.service_id}, user_uuid={r.user_uuid}, count={r.active_count})"
            for r in dup_rows[:5]
        )
        raise RuntimeError(
            "Migration b8e5f3a0d614 aborted: duplicate active citizen queue sessions detected "
            f"({len(dup_rows)} group(s) shown; resolve manually without silent deletion): {sample}"
        )

    # M-02 Preflight: ensure existing wait_observations satisfy upper-bound checks.
    bad_obs_count = conn.execute(
        sa.text(
            """
            SELECT COUNT(*)
            FROM wait_observations
            WHERE people_ahead > 5000
               OR active_counters > 100
               OR (reported_wait_minutes IS NOT NULL AND reported_wait_minutes > 1440)
            """
        )
    ).scalar_one()
    if bad_obs_count:
        raise RuntimeError(
            "Migration b8e5f3a0d614 aborted: wait_observations contains "
            f"{bad_obs_count} row(s) exceeding API upper bounds (resolve manually)."
        )

    # M-01: Concurrency-safe partial unique index for active citizen bookings per service.
    op.create_index(
        "uq_queue_sessions_active_user_service",
        "queue_sessions",
        ["service_id", "user_uuid"],
        unique=True,
        postgresql_where=sa.text(
            "user_uuid IS NOT NULL AND status IN ('WAITING', 'CALLED', 'IN_SERVICE')"
        ),
    )

    # M-02: Server-derived observation submitter ownership + upper-bound checks.
    op.add_column(
        "wait_observations",
        sa.Column("submitted_by_user_id", sa.Uuid(), nullable=True),
    )
    op.create_foreign_key(
        "fk_wait_observations_submitted_by_user_id",
        "wait_observations",
        "users",
        ["submitted_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_wait_observations_service_user_observed",
        "wait_observations",
        ["service_id", "submitted_by_user_id", "observed_at"],
    )
    op.create_index(
        "ix_wait_observations_submitted_by_user_id",
        "wait_observations",
        ["submitted_by_user_id"],
    )
    op.create_check_constraint(
        "chk_wait_obs_people_ahead_max",
        "wait_observations",
        "people_ahead <= 5000",
    )
    op.create_check_constraint(
        "chk_wait_obs_active_counters_max",
        "wait_observations",
        "active_counters <= 100",
    )
    op.create_check_constraint(
        "chk_wait_obs_reported_wait_max",
        "wait_observations",
        "reported_wait_minutes IS NULL OR reported_wait_minutes <= 1440",
    )


def downgrade() -> None:
    conn = op.get_bind()
    owned_obs_count = conn.execute(
        sa.text("SELECT COUNT(*) FROM wait_observations WHERE submitted_by_user_id IS NOT NULL")
    ).scalar_one()
    if owned_obs_count:
        raise RuntimeError(
            "Downgrade from b8e5f3a0d614 refused: wait_observations contains "
            f"{owned_obs_count} row(s) with submitted_by_user_id attribution."
        )

    op.drop_constraint("chk_wait_obs_reported_wait_max", "wait_observations", type_="check")
    op.drop_constraint("chk_wait_obs_active_counters_max", "wait_observations", type_="check")
    op.drop_constraint("chk_wait_obs_people_ahead_max", "wait_observations", type_="check")
    op.drop_index("ix_wait_observations_submitted_by_user_id", table_name="wait_observations")
    op.drop_index("ix_wait_observations_service_user_observed", table_name="wait_observations")
    op.drop_constraint(
        "fk_wait_observations_submitted_by_user_id",
        "wait_observations",
        type_="foreignkey",
    )
    op.drop_column("wait_observations", "submitted_by_user_id")
    op.drop_index("uq_queue_sessions_active_user_service", table_name="queue_sessions")
