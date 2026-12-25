"""add facility tenancy foundation (facility_memberships, counter_assignments)

Revision ID: a3f1c8e2d901
Revises: 7b4e9c2d1f10
Create Date: 2026-12-25 14:40:00.000000

Notes:
- Strictly additive migration; preserves all existing directory, auth, queue,
  and audit records.
- Does NOT alter `users.role`, `users.assigned_service_id`, or `locations.partnership_status`.
- Does NOT automatically grant facility memberships or activate partnerships.
- Downgrade drops `counter_assignments` and `facility_memberships` (losing membership
  and counter-assignment history) and narrows `chk_directory_audit_entity_type`
  only if no rows use the new entity types (preserves audit immutability).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3f1c8e2d901"
down_revision: str | None = "7b4e9c2d1f10"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "facility_memberships",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("location_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("facility_role", sa.String(length=32), nullable=False),
        sa.Column("assigned_service_id", sa.Uuid(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("granted_by_user_id", sa.Uuid(), nullable=True),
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
            "facility_role IN ('FACILITY_MANAGER', 'OPERATOR')",
            name="chk_fm_facility_role",
        ),
        sa.CheckConstraint(
            "facility_role != 'OPERATOR' OR assigned_service_id IS NOT NULL",
            name="chk_fm_operator_has_service",
        ),
        sa.CheckConstraint(
            "is_active OR revoked_at IS NOT NULL",
            name="chk_fm_inactive_has_revoked_at",
        ),
        sa.ForeignKeyConstraint(["location_id"], ["locations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["assigned_service_id"], ["services.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["revoked_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["granted_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("location_id", "user_id", name="uq_facility_memberships_location_user"),
        sa.UniqueConstraint("id", "user_id", name="uq_facility_memberships_id_user"),
    )
    op.create_index("ix_facility_memberships_location_id", "facility_memberships", ["location_id"])
    op.create_index("ix_facility_memberships_user_id", "facility_memberships", ["user_id"])
    op.create_index(
        "ix_facility_memberships_assigned_service_id",
        "facility_memberships",
        ["assigned_service_id"],
    )
    op.create_index(
        "ix_facility_memberships_user_active",
        "facility_memberships",
        ["user_id", "is_active"],
    )

    op.create_table(
        "counter_assignments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("counter_id", sa.Uuid(), nullable=False),
        sa.Column("facility_membership_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("assigned_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("released_by_user_id", sa.Uuid(), nullable=True),
        sa.Column(
            "assigned_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("released_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["counter_id"], ["counters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["facility_membership_id"], ["facility_memberships.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["facility_membership_id", "user_id"],
            ["facility_memberships.id", "facility_memberships.user_id"],
            ondelete="CASCADE",
            name="fk_counter_assignments_membership_user",
        ),
        sa.ForeignKeyConstraint(["assigned_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["released_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_counter_assignments_counter_id", "counter_assignments", ["counter_id"])
    op.create_index(
        "ix_counter_assignments_facility_membership_id",
        "counter_assignments",
        ["facility_membership_id"],
    )
    op.create_index("ix_counter_assignments_user_id", "counter_assignments", ["user_id"])
    op.create_index(
        "uq_counter_assignments_active_counter",
        "counter_assignments",
        ["counter_id"],
        unique=True,
        postgresql_where=sa.text("released_at IS NULL"),
    )
    op.create_index(
        "uq_counter_assignments_active_membership",
        "counter_assignments",
        ["facility_membership_id"],
        unique=True,
        postgresql_where=sa.text("released_at IS NULL"),
    )
    op.create_index(
        "uq_counter_assignments_active_user",
        "counter_assignments",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("released_at IS NULL"),
    )

    # Expand immutable audit entity_type check constraint additively.
    op.drop_constraint("chk_directory_audit_entity_type", "directory_audit_logs", type_="check")
    op.create_check_constraint(
        "chk_directory_audit_entity_type",
        "directory_audit_logs",
        "entity_type IN ('facility', 'service', 'facility_membership', "
        "'counter_assignment', 'counter')",
    )


def downgrade() -> None:
    # Fails safely if tenancy audit rows exist, rather than deleting immutable audit history.
    op.drop_constraint("chk_directory_audit_entity_type", "directory_audit_logs", type_="check")
    op.create_check_constraint(
        "chk_directory_audit_entity_type",
        "directory_audit_logs",
        "entity_type IN ('facility', 'service')",
    )

    op.drop_index("uq_counter_assignments_active_user", table_name="counter_assignments")
    op.drop_index("uq_counter_assignments_active_membership", table_name="counter_assignments")
    op.drop_index("uq_counter_assignments_active_counter", table_name="counter_assignments")
    op.drop_index("ix_counter_assignments_user_id", table_name="counter_assignments")
    op.drop_index("ix_counter_assignments_facility_membership_id", table_name="counter_assignments")
    op.drop_index("ix_counter_assignments_counter_id", table_name="counter_assignments")
    op.drop_table("counter_assignments")

    op.drop_index("ix_facility_memberships_user_active", table_name="facility_memberships")
    op.drop_index("ix_facility_memberships_assigned_service_id", table_name="facility_memberships")
    op.drop_index("ix_facility_memberships_user_id", table_name="facility_memberships")
    op.drop_index("ix_facility_memberships_location_id", table_name="facility_memberships")
    op.drop_table("facility_memberships")
