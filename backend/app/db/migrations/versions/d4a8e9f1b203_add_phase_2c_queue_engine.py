"""add phase 2c queue engine (stable tokens, lifecycle, reservations, idempotency, attribution)

Revision ID: d4a8e9f1b203
Revises: a3f1c8e2d901
Create Date: 2026-12-25 18:00:00.000000

Notes:
- Strictly additive migration; preserves all historical queue, service, event, tenancy,
  directory, and authentication records and UUIDs.
- Legacy `queue_sessions` rows receive deterministic `'LEG-<8HEX>'` token codes with
  `token_is_legacy = true` and `issued_date = NULL` (never fabricates historical issuance dates).
- Historical `queue_events` rows keep NULL attribution columns (never fabricates actors).
- Aborts with an explicit error if conflicting active `service_sessions` prevent creating
  `uq_queue_sessions_active_counter` (never deletes or completes active sessions).
- Guarded downgrade refuses to destroy operational `CALLED`/`NO_SHOW` history or idempotency rows.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "d4a8e9f1b203"
down_revision: str | None = "a3f1c8e2d901"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Optional token prefix on services
    op.add_column("services", sa.Column("token_prefix", sa.String(length=16), nullable=True))

    # 2. Atomic per-service, facility-local-date daily token sequences
    op.create_table(
        "daily_token_sequences",
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("service_date", sa.Date(), nullable=False),
        sa.Column("last_sequence", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("last_sequence >= 0", name="chk_daily_token_seq_nonneg"),
        sa.ForeignKeyConstraint(["service_id"], ["services.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("service_id", "service_date"),
    )

    # 3. Additive queue_sessions columns (token identity, lifecycle timestamps, counter reservation)
    op.add_column("queue_sessions", sa.Column("token_code", sa.String(length=32), nullable=True))
    op.add_column("queue_sessions", sa.Column("token_sequence", sa.Integer(), nullable=True))
    op.add_column("queue_sessions", sa.Column("issued_date", sa.Date(), nullable=True))
    op.add_column(
        "queue_sessions",
        sa.Column(
            "token_is_legacy",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column("queue_sessions", sa.Column("active_counter_id", sa.Uuid(), nullable=True))
    op.add_column(
        "queue_sessions",
        sa.Column("called_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "queue_sessions",
        sa.Column("no_show_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_queue_sessions_active_counter_id",
        "queue_sessions",
        "counters",
        ["active_counter_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # Fail safely if legacy backfill prefix would ever collide within a service
    conn = op.get_bind()
    legacy_collisions = conn.execute(
        sa.text(
            """
            SELECT service_id,
                   'LEG-' || upper(substring(replace(id::text, '-', ''), 1, 8)) AS leg_code,
                   count(*) AS cnt
            FROM queue_sessions
            WHERE token_code IS NULL
            GROUP BY service_id, leg_code
            HAVING count(*) > 1
            LIMIT 5
            """
        )
    ).all()
    if legacy_collisions:
        details = ", ".join(f"{r[0]}/{r[1]} ({r[2]} rows)" for r in legacy_collisions)
        raise RuntimeError(
            "Migration d4a8e9f1b203 aborted: legacy token backfill collision detected: "
            f"{details}. Resolve colliding IDs before migrating."
        )

    # Deterministic legacy token backfill (issued_date remains NULL; never fabricated)
    op.execute(
        sa.text(
            """
            UPDATE queue_sessions
            SET token_code = 'LEG-' || upper(substring(replace(id::text, '-', ''), 1, 8)),
                token_is_legacy = true
            WHERE token_code IS NULL
            """
        )
    )
    op.alter_column("queue_sessions", "token_code", existing_type=sa.String(32), nullable=False)

    # Pre-check active service_sessions integrity before populating active_counter_id
    dup_open_sessions = conn.execute(
        sa.text(
            """
            SELECT queue_session_id, count(*) AS cnt
            FROM service_sessions
            WHERE completed_at IS NULL
            GROUP BY queue_session_id
            HAVING count(*) > 1
            LIMIT 5
            """
        )
    ).all()
    if dup_open_sessions:
        details = ", ".join(f"{r[0]} ({r[1]} open)" for r in dup_open_sessions)
        raise RuntimeError(
            "Migration d4a8e9f1b203 aborted: multiple open service_sessions detected for "
            f"queue_session(s): {details}. Reconcile active records before migrating."
        )

    dup_counter_occupancy = conn.execute(
        sa.text(
            """
            SELECT ss.counter_id, count(*) AS cnt
            FROM service_sessions ss
            JOIN queue_sessions qs ON qs.id = ss.queue_session_id
            WHERE ss.completed_at IS NULL
              AND ss.counter_id IS NOT NULL
              AND qs.status = 'IN_SERVICE'
            GROUP BY ss.counter_id
            HAVING count(*) > 1
            LIMIT 5
            """
        )
    ).all()
    if dup_counter_occupancy:
        details = ", ".join(f"{r[0]} ({r[1]} active)" for r in dup_counter_occupancy)
        raise RuntimeError(
            "Migration d4a8e9f1b203 aborted: multiple IN_SERVICE queue_sessions occupy "
            f"counter(s): {details}. Reconcile conflicting active sessions before migrating."
        )

    # Populate active_counter_id for non-conflicting legacy IN_SERVICE sessions
    op.execute(
        sa.text(
            """
            UPDATE queue_sessions qs
            SET active_counter_id = ss.counter_id
            FROM service_sessions ss
            WHERE ss.queue_session_id = qs.id
              AND ss.completed_at IS NULL
              AND ss.counter_id IS NOT NULL
              AND qs.status = 'IN_SERVICE'
            """
        )
    )

    op.drop_constraint("chk_queue_sessions_status", "queue_sessions", type_="check")
    op.create_check_constraint(
        "chk_queue_sessions_status",
        "queue_sessions",
        "status IN ('WAITING', 'CALLED', 'IN_SERVICE', 'COMPLETED', 'CANCELLED', 'NO_SHOW')",
    )
    op.create_check_constraint(
        "chk_queue_sessions_token_seq_positive",
        "queue_sessions",
        "token_sequence IS NULL OR token_sequence >= 1",
    )
    op.create_index("ix_queue_sessions_active_counter_id", "queue_sessions", ["active_counter_id"])
    op.create_index(
        "uq_queue_sessions_service_date_token",
        "queue_sessions",
        ["service_id", "issued_date", "token_code"],
        unique=True,
        postgresql_where=sa.text("issued_date IS NOT NULL"),
    )
    op.create_index(
        "uq_queue_sessions_legacy_token",
        "queue_sessions",
        ["service_id", "token_code"],
        unique=True,
        postgresql_where=sa.text("issued_date IS NULL"),
    )
    op.create_index(
        "uq_queue_sessions_active_counter",
        "queue_sessions",
        ["active_counter_id"],
        unique=True,
        postgresql_where=sa.text(
            "active_counter_id IS NOT NULL AND status IN ('CALLED', 'IN_SERVICE')"
        ),
    )

    # 4. Additive queue_events attribution (NULL for historical events; never fabricated)
    op.add_column("queue_events", sa.Column("actor_user_id", sa.Uuid(), nullable=True))
    op.add_column("queue_events", sa.Column("facility_id", sa.Uuid(), nullable=True))
    op.add_column("queue_events", sa.Column("service_id", sa.Uuid(), nullable=True))
    op.add_column("queue_events", sa.Column("counter_id", sa.Uuid(), nullable=True))
    op.add_column("queue_events", sa.Column("previous_status", sa.String(length=50), nullable=True))
    op.add_column("queue_events", sa.Column("new_status", sa.String(length=50), nullable=True))
    op.add_column("queue_events", sa.Column("reason_code", sa.String(length=64), nullable=True))
    op.create_foreign_key(
        "fk_queue_events_actor_user_id",
        "queue_events",
        "users",
        ["actor_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_queue_events_facility_id",
        "queue_events",
        "locations",
        ["facility_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_queue_events_service_id",
        "queue_events",
        "services",
        ["service_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_queue_events_counter_id",
        "queue_events",
        "counters",
        ["counter_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_queue_events_actor_user_id", "queue_events", ["actor_user_id"])
    op.create_index("ix_queue_events_service_time", "queue_events", ["service_id", "event_time"])
    op.drop_constraint("chk_queue_events_type", "queue_events", type_="check")
    op.create_check_constraint(
        "chk_queue_events_type",
        "queue_events",
        "event_type IN ('CHECKED_IN', 'CALLED', 'RECALLED_TO_WAITING', 'SERVICE_STARTED', "
        "'SERVICE_COMPLETED', 'CANCELLED', 'NO_SHOW')",
    )
    # Scoped uniqueness now lives on queue_idempotency_keys.scope_key; keep raw key indexed.
    op.drop_index("ix_queue_events_idempotency_key", table_name="queue_events")
    op.create_index("ix_queue_events_idempotency_key", "queue_events", ["idempotency_key"])

    # 5. Scoped, payload-fingerprinted idempotency ledger
    op.create_table(
        "queue_idempotency_keys",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("scope_key", sa.String(length=64), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=False),
        sa.Column("operation", sa.String(length=64), nullable=False),
        sa.Column("resource_id", sa.Uuid(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("request_fingerprint", sa.String(length=64), nullable=False),
        sa.Column("queue_session_id", sa.Uuid(), nullable=False),
        sa.Column(
            "response_snapshot",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["queue_session_id"], ["queue_sessions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("scope_key", name="uq_queue_idempotency_scope_key"),
    )
    op.create_index(
        "ix_queue_idempotency_keys_actor_user_id", "queue_idempotency_keys", ["actor_user_id"]
    )
    op.create_index(
        "ix_queue_idempotency_keys_queue_session_id",
        "queue_idempotency_keys",
        ["queue_session_id"],
    )
    op.create_index(
        "ix_queue_idempotency_actor_op",
        "queue_idempotency_keys",
        ["actor_user_id", "operation"],
    )


def downgrade() -> None:
    conn = op.get_bind()
    new_state_count = conn.execute(
        sa.text("SELECT count(*) FROM queue_sessions WHERE status IN ('CALLED', 'NO_SHOW')")
    ).scalar_one()
    if new_state_count:
        raise RuntimeError(
            "Downgrade from d4a8e9f1b203 refused: queue_sessions contains "
            f"{new_state_count} row(s) in CALLED/NO_SHOW state."
        )

    new_event_count = conn.execute(
        sa.text(
            "SELECT count(*) FROM queue_events "
            "WHERE event_type IN ('CALLED', 'RECALLED_TO_WAITING', 'NO_SHOW')"
        )
    ).scalar_one()
    if new_event_count:
        raise RuntimeError(
            "Downgrade from d4a8e9f1b203 refused: queue_events contains "
            f"{new_event_count} Phase 2C lifecycle event(s)."
        )

    idem_count = conn.execute(sa.text("SELECT count(*) FROM queue_idempotency_keys")).scalar_one()
    if idem_count:
        raise RuntimeError(
            "Downgrade from d4a8e9f1b203 refused: queue_idempotency_keys contains "
            f"{idem_count} persisted idempotency record(s)."
        )

    dup_raw_keys = conn.execute(
        sa.text(
            """
            SELECT idempotency_key FROM queue_events
            WHERE idempotency_key IS NOT NULL
            GROUP BY idempotency_key HAVING count(*) > 1 LIMIT 1
            """
        )
    ).first()
    if dup_raw_keys:
        raise RuntimeError(
            "Downgrade from d4a8e9f1b203 refused: duplicate raw idempotency_key values exist "
            "in queue_events."
        )

    op.drop_index("ix_queue_idempotency_actor_op", table_name="queue_idempotency_keys")
    op.drop_index("ix_queue_idempotency_keys_queue_session_id", table_name="queue_idempotency_keys")
    op.drop_index("ix_queue_idempotency_keys_actor_user_id", table_name="queue_idempotency_keys")
    op.drop_table("queue_idempotency_keys")

    op.drop_index("ix_queue_events_idempotency_key", table_name="queue_events")
    op.create_index(
        "ix_queue_events_idempotency_key", "queue_events", ["idempotency_key"], unique=True
    )
    op.drop_constraint("chk_queue_events_type", "queue_events", type_="check")
    op.create_check_constraint(
        "chk_queue_events_type",
        "queue_events",
        "event_type IN ('CHECKED_IN', 'SERVICE_STARTED', 'SERVICE_COMPLETED', 'CANCELLED')",
    )
    op.drop_index("ix_queue_events_service_time", table_name="queue_events")
    op.drop_index("ix_queue_events_actor_user_id", table_name="queue_events")
    op.drop_constraint("fk_queue_events_counter_id", "queue_events", type_="foreignkey")
    op.drop_constraint("fk_queue_events_service_id", "queue_events", type_="foreignkey")
    op.drop_constraint("fk_queue_events_facility_id", "queue_events", type_="foreignkey")
    op.drop_constraint("fk_queue_events_actor_user_id", "queue_events", type_="foreignkey")
    op.drop_column("queue_events", "reason_code")
    op.drop_column("queue_events", "new_status")
    op.drop_column("queue_events", "previous_status")
    op.drop_column("queue_events", "counter_id")
    op.drop_column("queue_events", "service_id")
    op.drop_column("queue_events", "facility_id")
    op.drop_column("queue_events", "actor_user_id")

    op.drop_index("uq_queue_sessions_active_counter", table_name="queue_sessions")
    op.drop_index("uq_queue_sessions_legacy_token", table_name="queue_sessions")
    op.drop_index("uq_queue_sessions_service_date_token", table_name="queue_sessions")
    op.drop_index("ix_queue_sessions_active_counter_id", table_name="queue_sessions")
    op.drop_constraint("chk_queue_sessions_token_seq_positive", "queue_sessions", type_="check")
    op.drop_constraint("chk_queue_sessions_status", "queue_sessions", type_="check")
    op.create_check_constraint(
        "chk_queue_sessions_status",
        "queue_sessions",
        "status IN ('WAITING', 'IN_SERVICE', 'COMPLETED', 'CANCELLED')",
    )
    op.drop_constraint("fk_queue_sessions_active_counter_id", "queue_sessions", type_="foreignkey")
    op.drop_column("queue_sessions", "no_show_at")
    op.drop_column("queue_sessions", "called_at")
    op.drop_column("queue_sessions", "active_counter_id")
    op.drop_column("queue_sessions", "token_is_legacy")
    op.drop_column("queue_sessions", "issued_date")
    op.drop_column("queue_sessions", "token_sequence")
    op.drop_column("queue_sessions", "token_code")

    op.drop_table("daily_token_sequences")
    op.drop_column("services", "token_prefix")
