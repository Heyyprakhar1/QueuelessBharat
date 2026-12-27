"""add phase 2f operational reporting indexes

Revision ID: f6c3d1e8a402
Revises: e5b2c9a4f301
Create Date: 2026-12-26 21:30:00.000000

Notes:
- Purely additive, reversible index migration supporting bounded operational
  reporting and platform analytics queries.
- Reuses existing indexes where already sufficient:
  * uq_queue_sessions_service_date_token (service_id, issued_date, token_code)
  * ix_queue_events_session_time (queue_session_id, event_time)
  * ix_service_sessions_service_completed (service_id, completed_at)
- Defers facility_display_tokens and audit constraint changes to Phase 2F.4.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f6c3d1e8a402"
down_revision: str | None = "e5b2c9a4f301"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Facility/service completion-activity cohort queries over UTC timestamp ranges.
    op.create_index(
        "ix_queue_sessions_service_completed_at",
        "queue_sessions",
        ["service_id", "completed_at"],
        postgresql_where=sa.text("completed_at IS NOT NULL"),
    )
    # Facility/service checked-in time-series and legacy null-issued_date checks.
    op.create_index(
        "ix_queue_sessions_service_checked_in_at",
        "queue_sessions",
        ["service_id", "checked_in_at"],
    )
    # Platform-wide admin analytics completion queries across facilities.
    op.create_index(
        "ix_queue_sessions_completed_at",
        "queue_sessions",
        ["completed_at"],
        postgresql_where=sa.text("completed_at IS NOT NULL"),
    )
    # Platform-wide admin analytics intake-cohort queries across facilities.
    op.create_index(
        "ix_queue_sessions_issued_date",
        "queue_sessions",
        ["issued_date"],
        postgresql_where=sa.text("issued_date IS NOT NULL"),
    )
    # Counter attribution, handoffs, and terminal event anomaly scans per service.
    op.create_index(
        "ix_queue_events_service_type_time",
        "queue_events",
        ["service_id", "event_type", "event_time"],
    )


def downgrade() -> None:
    op.drop_index("ix_queue_events_service_type_time", table_name="queue_events")
    op.drop_index("ix_queue_sessions_issued_date", table_name="queue_sessions")
    op.drop_index("ix_queue_sessions_completed_at", table_name="queue_sessions")
    op.drop_index("ix_queue_sessions_service_checked_in_at", table_name="queue_sessions")
    op.drop_index("ix_queue_sessions_service_completed_at", table_name="queue_sessions")
