"""add phase 2d partner onboarding and operational management foundation

Revision ID: e5b2c9a4f301
Revises: d4a8e9f1b203
Create Date: 2026-12-25 19:25:00.000000

Notes:
- Strictly additive migration preserving all existing directory, auth, tenancy,
  queue, event, and audit records.
- Never activates any partnership or mutates existing real/simulated provenance.
- Guarded downgrade refuses to destroy partnership applications, paused counters/services,
  session handoff events, or Phase 2D audit records.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "e5b2c9a4f301"
down_revision: str | None = "d4a8e9f1b203"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Minimal operational settings on locations (timezone already exists)
    op.add_column("locations", sa.Column("advisory_no_show_minutes", sa.Integer(), nullable=True))
    op.add_column(
        "locations",
        sa.Column(
            "operating_hours",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
    )
    op.add_column(
        "locations",
        sa.Column("operational_support_contact", sa.String(length=255), nullable=True),
    )
    op.create_check_constraint(
        "chk_locations_advisory_no_show_minutes",
        "locations",
        "advisory_no_show_minutes IS NULL "
        "OR (advisory_no_show_minutes >= 1 AND advisory_no_show_minutes <= 120)",
    )

    # 2. Counter status: add 'paused'
    op.drop_constraint("chk_counters_status", "counters", type_="check")
    op.create_check_constraint(
        "chk_counters_status",
        "counters",
        "status IN ('active', 'paused', 'inactive', 'maintenance')",
    )

    # 3. Service availability_status: add 'paused'
    op.drop_constraint("chk_services_availability_status", "services", type_="check")
    op.create_check_constraint(
        "chk_services_availability_status",
        "services",
        "availability_status IN "
        "('available', 'paused', 'temporarily_unavailable', 'discontinued', 'unknown')",
    )

    # 4. QueueEvent type: add 'SESSION_HANDED_OFF'
    op.drop_constraint("chk_queue_events_type", "queue_events", type_="check")
    op.create_check_constraint(
        "chk_queue_events_type",
        "queue_events",
        "event_type IN ('CHECKED_IN', 'CALLED', 'RECALLED_TO_WAITING', 'SERVICE_STARTED', "
        "'SERVICE_COMPLETED', 'CANCELLED', 'NO_SHOW', 'SESSION_HANDED_OFF')",
    )

    # 5. Audit entity types: add partnership and operational settings
    op.drop_constraint("chk_directory_audit_entity_type", "directory_audit_logs", type_="check")
    op.create_check_constraint(
        "chk_directory_audit_entity_type",
        "directory_audit_logs",
        "entity_type IN ('facility', 'service', 'facility_membership', 'counter_assignment', "
        "'counter', 'partnership_application', 'partnership_status', 'operational_settings')",
    )

    # 6. Bounded idempotency retention index
    op.create_index("ix_queue_idempotency_created_at", "queue_idempotency_keys", ["created_at"])

    # 7. Minimal administrator-assisted partnership applications table (no sensitive docs)
    op.create_table(
        "partnership_applications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("location_id", sa.Uuid(), nullable=False),
        sa.Column("official_facility_name", sa.String(length=255), nullable=False),
        sa.Column("representative_name", sa.String(length=160), nullable=False),
        sa.Column("work_email", sa.String(length=255), nullable=False),
        sa.Column("official_contact_phone", sa.String(length=40), nullable=True),
        sa.Column("evidence_reference", sa.String(length=500), nullable=True),
        sa.Column(
            "representative_verified",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("representative_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("representative_verified_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="submitted"),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('submitted', 'in_review', 'approved', 'rejected', 'withdrawn')",
            name="chk_partnership_applications_status",
        ),
        sa.CheckConstraint(
            "NOT representative_verified OR representative_verified_at IS NOT NULL",
            name="chk_partnership_app_verified_timestamp",
        ),
        sa.ForeignKeyConstraint(["location_id"], ["locations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["representative_verified_by_user_id"], ["users.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_partnership_applications_location_id", "partnership_applications", ["location_id"]
    )
    op.create_index(
        "ix_partnership_applications_location_status",
        "partnership_applications",
        ["location_id", "status"],
    )


def downgrade() -> None:
    conn = op.get_bind()
    app_count = conn.execute(sa.text("SELECT count(*) FROM partnership_applications")).scalar_one()
    if app_count:
        raise RuntimeError(
            "Downgrade from e5b2c9a4f301 refused: partnership_applications contains "
            f"{app_count} record(s)."
        )
    paused_cnt = conn.execute(
        sa.text("SELECT count(*) FROM counters WHERE status = 'paused'")
    ).scalar_one()
    if paused_cnt:
        raise RuntimeError(
            f"Downgrade from e5b2c9a4f301 refused: {paused_cnt} counter(s) in paused status."
        )
    paused_svc = conn.execute(
        sa.text("SELECT count(*) FROM services WHERE availability_status = 'paused'")
    ).scalar_one()
    if paused_svc:
        raise RuntimeError(
            f"Downgrade from e5b2c9a4f301 refused: {paused_svc} service(s) in paused availability."
        )
    handoff_ev = conn.execute(
        sa.text("SELECT count(*) FROM queue_events WHERE event_type = 'SESSION_HANDED_OFF'")
    ).scalar_one()
    if handoff_ev:
        raise RuntimeError(
            f"Downgrade from e5b2c9a4f301 refused: {handoff_ev} SESSION_HANDED_OFF event(s)."
        )
    new_audit = conn.execute(
        sa.text(
            "SELECT count(*) FROM directory_audit_logs "
            "WHERE entity_type IN ('partnership_application', 'partnership_status', "
            "'operational_settings')"
        )
    ).scalar_one()
    if new_audit:
        raise RuntimeError(
            f"Downgrade from e5b2c9a4f301 refused: {new_audit} Phase 2D audit row(s)."
        )

    op.drop_index(
        "ix_partnership_applications_location_status", table_name="partnership_applications"
    )
    op.drop_index("ix_partnership_applications_location_id", table_name="partnership_applications")
    op.drop_table("partnership_applications")
    op.drop_index("ix_queue_idempotency_created_at", table_name="queue_idempotency_keys")

    op.drop_constraint("chk_directory_audit_entity_type", "directory_audit_logs", type_="check")
    op.create_check_constraint(
        "chk_directory_audit_entity_type",
        "directory_audit_logs",
        "entity_type IN ('facility', 'service', 'facility_membership', "
        "'counter_assignment', 'counter')",
    )
    op.drop_constraint("chk_queue_events_type", "queue_events", type_="check")
    op.create_check_constraint(
        "chk_queue_events_type",
        "queue_events",
        "event_type IN ('CHECKED_IN', 'CALLED', 'RECALLED_TO_WAITING', 'SERVICE_STARTED', "
        "'SERVICE_COMPLETED', 'CANCELLED', 'NO_SHOW')",
    )
    op.drop_constraint("chk_services_availability_status", "services", type_="check")
    op.create_check_constraint(
        "chk_services_availability_status",
        "services",
        "availability_status IN "
        "('available', 'temporarily_unavailable', 'discontinued', 'unknown')",
    )
    op.drop_constraint("chk_counters_status", "counters", type_="check")
    op.create_check_constraint(
        "chk_counters_status",
        "counters",
        "status IN ('active', 'inactive', 'maintenance')",
    )
    op.drop_constraint("chk_locations_advisory_no_show_minutes", "locations", type_="check")
    op.drop_column("locations", "operational_support_contact")
    op.drop_column("locations", "operating_hours")
    op.drop_column("locations", "advisory_no_show_minutes")
