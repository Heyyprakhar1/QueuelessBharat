"""add phase 2f.4 facility_display_tokens and audit entity type

Revision ID: a7d4e2f9c503
Revises: f6c3d1e8a402
Create Date: 2026-12-27 09:40:00.000000

Notes:
- Strictly additive, reversible migration introducing dedicated hashed public
  display credentials (`qbd_` prefix, SHA-256 hash stored, never plaintext).
- Extends `chk_directory_audit_entity_type` with `'display_token'`.
- Guarded downgrade refuses to destroy persisted display credentials or
  `'display_token'` audit records.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "a7d4e2f9c503"
down_revision: str | None = "f6c3d1e8a402"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "facility_display_tokens",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("location_id", sa.Uuid(), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("mode", sa.String(length=16), nullable=False),
        sa.Column(
            "allowed_service_ids",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("rotated_from_token_id", sa.Uuid(), nullable=True),
        sa.Column("revoked_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_reason", sa.String(length=255), nullable=True),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("mode IN ('live', 'preview')", name="chk_fdt_mode"),
        sa.CheckConstraint("char_length(btrim(label)) >= 1", name="chk_fdt_label_nonempty"),
        sa.CheckConstraint("char_length(token_hash) = 64", name="chk_fdt_token_hash_len"),
        sa.CheckConstraint("expires_at > created_at", name="chk_fdt_expiry_after_created"),
        sa.CheckConstraint(
            "expires_at <= created_at + interval '30 days'",
            name="chk_fdt_expiry_max_30d",
        ),
        sa.ForeignKeyConstraint(["location_id"], ["locations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["rotated_from_token_id"], ["facility_display_tokens.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["revoked_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash", name="uq_facility_display_tokens_hash"),
    )
    op.create_index(
        "ix_facility_display_tokens_location_active",
        "facility_display_tokens",
        ["location_id", "revoked_at", "expires_at"],
    )
    op.create_index(
        "ix_facility_display_tokens_expires_at",
        "facility_display_tokens",
        ["expires_at"],
    )

    op.drop_constraint("chk_directory_audit_entity_type", "directory_audit_logs", type_="check")
    op.create_check_constraint(
        "chk_directory_audit_entity_type",
        "directory_audit_logs",
        "entity_type IN ('facility', 'service', 'facility_membership', 'counter_assignment', "
        "'counter', 'partnership_application', 'partnership_status', 'operational_settings', "
        "'display_token')",
    )


def downgrade() -> None:
    conn = op.get_bind()
    tok_count = conn.execute(sa.text("SELECT count(*) FROM facility_display_tokens")).scalar_one()
    if tok_count:
        raise RuntimeError(
            "Downgrade from a7d4e2f9c503 refused: facility_display_tokens contains "
            f"{tok_count} record(s)."
        )
    audit_count = conn.execute(
        sa.text("SELECT count(*) FROM directory_audit_logs WHERE entity_type = 'display_token'")
    ).scalar_one()
    if audit_count:
        raise RuntimeError(
            "Downgrade from a7d4e2f9c503 refused: directory_audit_logs contains "
            f"{audit_count} display_token audit record(s)."
        )

    op.drop_constraint("chk_directory_audit_entity_type", "directory_audit_logs", type_="check")
    op.create_check_constraint(
        "chk_directory_audit_entity_type",
        "directory_audit_logs",
        "entity_type IN ('facility', 'service', 'facility_membership', 'counter_assignment', "
        "'counter', 'partnership_application', 'partnership_status', 'operational_settings')",
    )
    op.drop_index("ix_facility_display_tokens_expires_at", table_name="facility_display_tokens")
    op.drop_index(
        "ix_facility_display_tokens_location_active", table_name="facility_display_tokens"
    )
    op.drop_table("facility_display_tokens")
