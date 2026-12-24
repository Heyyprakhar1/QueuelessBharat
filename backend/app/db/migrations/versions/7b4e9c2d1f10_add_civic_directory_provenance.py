"""add_civic_directory_provenance

Revision ID: 7b4e9c2d1f10
Revises: 2c8a4f1b9d30
Create Date: 2026-12-24 17:05:00.000000

Adds city-independent civic directory metadata, data provenance, verification,
partnership, publication visibility, and immutable admin audit logs.

Existing-data classification:
All pre-existing rows in `locations` and `services` are explicitly backfilled as:
- data_provenance = 'simulated'
- verification_status = 'unverified'
- partnership_status = 'unpartnered' (locations)
- publication_status = 'draft'
- ownership_type = 'unknown' (locations)
- availability_status = 'unknown' (services)
- is_archived = false
So seeded demonstration records are never promoted to verified real-world listings.
"""

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "7b4e9c2d1f10"
down_revision: str | None = "2c8a4f1b9d30"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _slugify(value: str, fallback: str = "item") -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", (value or "").lower()).strip("-")
    return cleaned or fallback


def upgrade() -> None:
    # 1. Add nullable/defaulted columns to locations
    op.add_column("locations", sa.Column("slug", sa.String(length=280), nullable=True))
    op.add_column("locations", sa.Column("city_code", sa.String(length=100), nullable=True))
    op.add_column("locations", sa.Column("state_code", sa.String(length=100), nullable=True))
    op.add_column(
        "locations",
        sa.Column(
            "ownership_type",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unknown'"),
        ),
    )
    op.add_column(
        "locations",
        sa.Column(
            "verification_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unverified'"),
        ),
    )
    op.add_column(
        "locations",
        sa.Column(
            "partnership_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unpartnered'"),
        ),
    )
    op.add_column(
        "locations",
        sa.Column(
            "publication_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'draft'"),
        ),
    )
    op.add_column(
        "locations",
        sa.Column(
            "data_provenance",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unverified'"),
        ),
    )
    op.add_column("locations", sa.Column("source_title", sa.String(length=255), nullable=True))
    op.add_column("locations", sa.Column("source_url", sa.String(length=500), nullable=True))
    op.add_column(
        "locations",
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("locations", sa.Column("verified_by_user_id", sa.Uuid(), nullable=True))
    op.add_column("locations", sa.Column("website_url", sa.String(length=500), nullable=True))
    op.add_column("locations", sa.Column("contact_phone", sa.String(length=40), nullable=True))
    op.add_column("locations", sa.Column("contact_email", sa.String(length=255), nullable=True))
    op.add_column(
        "locations",
        sa.Column(
            "is_archived",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    # 2. Add columns to services
    op.add_column(
        "services",
        sa.Column(
            "publication_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'draft'"),
        ),
    )
    op.add_column(
        "services",
        sa.Column(
            "data_provenance",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unverified'"),
        ),
    )
    op.add_column(
        "services",
        sa.Column(
            "verification_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unverified'"),
        ),
    )
    op.add_column(
        "services",
        sa.Column(
            "availability_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'unknown'"),
        ),
    )
    op.add_column("services", sa.Column("source_title", sa.String(length=255), nullable=True))
    op.add_column("services", sa.Column("source_url", sa.String(length=500), nullable=True))
    op.add_column(
        "services",
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("services", sa.Column("verified_by_user_id", sa.Uuid(), nullable=True))
    op.add_column(
        "services",
        sa.Column(
            "is_archived",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    # 3. Backfill pre-existing rows safely as simulated/unverified/unpartnered/draft
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, name, city, state FROM locations")).fetchall()
    used_slugs: set[str] = set()
    for row in rows:
        loc_id = row[0]
        city_code = _slugify(row[2], fallback="city")[:100]
        state_code = _slugify(row[3], fallback="state")[:100]
        base_slug = _slugify(f"{row[2]}-{row[1]}", fallback="facility")[:240]
        candidate = base_slug
        if candidate in used_slugs:
            candidate = f"{base_slug}-{str(loc_id).replace('-', '')[:8]}"
        used_slugs.add(candidate)
        bind.execute(
            sa.text(
                "UPDATE locations SET slug = :slug, city_code = :city_code, "
                "state_code = :state_code, data_provenance = 'simulated', "
                "verification_status = 'unverified', partnership_status = 'unpartnered', "
                "publication_status = 'draft', ownership_type = 'unknown', is_archived = false "
                "WHERE id = :id"
            ),
            {
                "slug": candidate,
                "city_code": city_code,
                "state_code": state_code,
                "id": loc_id,
            },
        )

    bind.execute(
        sa.text(
            "UPDATE services SET data_provenance = 'simulated', "
            "verification_status = 'unverified', publication_status = 'draft', "
            "availability_status = 'unknown', is_archived = false"
        )
    )

    # 4. Enforce NOT NULL on backfilled identifier columns
    op.alter_column("locations", "slug", existing_type=sa.String(length=280), nullable=False)
    op.alter_column("locations", "city_code", existing_type=sa.String(length=100), nullable=False)
    op.alter_column("locations", "state_code", existing_type=sa.String(length=100), nullable=False)

    # 5. Foreign keys, unique constraints, check constraints, and indexes on locations
    op.create_foreign_key(
        "fk_locations_verified_by_user_id",
        "locations",
        "users",
        ["verified_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_unique_constraint("uq_locations_slug", "locations", ["slug"])
    op.create_check_constraint(
        "chk_locations_ownership_type",
        "locations",
        "ownership_type IN ('government', 'private', 'ppp', 'unknown')",
    )
    op.create_check_constraint(
        "chk_locations_verification_status",
        "locations",
        "verification_status IN ('unverified', 'in_review', 'verified', 'needs_reverification', 'rejected')",
    )
    op.create_check_constraint(
        "chk_locations_partnership_status",
        "locations",
        "partnership_status IN ('unpartnered', 'partner_requested', 'onboarding', 'active_partner', 'suspended')",
    )
    op.create_check_constraint(
        "chk_locations_publication_status",
        "locations",
        "publication_status IN ('draft', 'published', 'archived')",
    )
    op.create_check_constraint(
        "chk_locations_data_provenance",
        "locations",
        "data_provenance IN ('simulated', 'verified_source', 'manually_maintained', 'unverified')",
    )
    op.create_check_constraint(
        "chk_locations_verified_has_timestamp",
        "locations",
        "verification_status != 'verified' OR last_verified_at IS NOT NULL",
    )
    op.create_check_constraint(
        "chk_locations_simulated_not_verified",
        "locations",
        "data_provenance != 'simulated' OR verification_status != 'verified'",
    )
    op.create_check_constraint(
        "chk_locations_simulated_not_partner",
        "locations",
        "data_provenance != 'simulated' OR partnership_status != 'active_partner'",
    )
    op.create_check_constraint(
        "chk_locations_published_not_archived",
        "locations",
        "publication_status != 'published' OR NOT is_archived",
    )

    op.create_index("ix_locations_city_code", "locations", ["city_code"], unique=False)
    op.create_index("ix_locations_state_code", "locations", ["state_code"], unique=False)
    op.create_index(
        "ix_locations_city_state",
        "locations",
        ["city_code", "state_code"],
        unique=False,
    )
    op.create_index(
        "ix_locations_dir_public",
        "locations",
        ["publication_status", "data_provenance", "city_code", "category"],
        unique=False,
    )
    op.create_index(
        "ix_locations_dir_filters",
        "locations",
        ["ownership_type", "verification_status", "partnership_status"],
        unique=False,
    )

    # 6. Foreign keys, check constraints, and indexes on services
    op.create_foreign_key(
        "fk_services_verified_by_user_id",
        "services",
        "users",
        ["verified_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_check_constraint(
        "chk_services_publication_status",
        "services",
        "publication_status IN ('draft', 'published', 'archived')",
    )
    op.create_check_constraint(
        "chk_services_data_provenance",
        "services",
        "data_provenance IN ('simulated', 'verified_source', 'manually_maintained', 'unverified')",
    )
    op.create_check_constraint(
        "chk_services_verification_status",
        "services",
        "verification_status IN ('unverified', 'in_review', 'verified', 'needs_reverification', 'rejected')",
    )
    op.create_check_constraint(
        "chk_services_availability_status",
        "services",
        "availability_status IN ('available', 'temporarily_unavailable', 'discontinued', 'unknown')",
    )
    op.create_check_constraint(
        "chk_services_verified_has_timestamp",
        "services",
        "verification_status != 'verified' OR last_verified_at IS NOT NULL",
    )
    op.create_check_constraint(
        "chk_services_simulated_not_verified",
        "services",
        "data_provenance != 'simulated' OR verification_status != 'verified'",
    )
    op.create_check_constraint(
        "chk_services_published_not_archived",
        "services",
        "publication_status != 'published' OR NOT is_archived",
    )
    op.create_index(
        "ix_services_dir_public",
        "services",
        ["location_id", "publication_status", "data_provenance"],
        unique=False,
    )

    # 7. Create immutable directory_audit_logs table
    json_type = sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql")
    op.create_table(
        "directory_audit_logs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),
        sa.Column("entity_type", sa.String(length=32), nullable=False),
        sa.Column("entity_id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("changes", json_type, nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "entity_type IN ('facility', 'service')",
            name="chk_directory_audit_entity_type",
        ),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_directory_audit_logs_actor_user_id"),
        "directory_audit_logs",
        ["actor_user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_directory_audit_logs_entity_id"),
        "directory_audit_logs",
        ["entity_id"],
        unique=False,
    )
    op.create_index(
        "ix_directory_audit_entity_time",
        "directory_audit_logs",
        ["entity_type", "entity_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_directory_audit_entity_time", table_name="directory_audit_logs")
    op.drop_index(op.f("ix_directory_audit_logs_entity_id"), table_name="directory_audit_logs")
    op.drop_index(
        op.f("ix_directory_audit_logs_actor_user_id"),
        table_name="directory_audit_logs",
    )
    op.drop_table("directory_audit_logs")

    op.drop_index("ix_services_dir_public", table_name="services")
    op.drop_constraint("chk_services_published_not_archived", "services", type_="check")
    op.drop_constraint("chk_services_simulated_not_verified", "services", type_="check")
    op.drop_constraint("chk_services_verified_has_timestamp", "services", type_="check")
    op.drop_constraint("chk_services_availability_status", "services", type_="check")
    op.drop_constraint("chk_services_verification_status", "services", type_="check")
    op.drop_constraint("chk_services_data_provenance", "services", type_="check")
    op.drop_constraint("chk_services_publication_status", "services", type_="check")
    op.drop_constraint("fk_services_verified_by_user_id", "services", type_="foreignkey")
    for col in (
        "is_archived",
        "verified_by_user_id",
        "last_verified_at",
        "source_url",
        "source_title",
        "availability_status",
        "verification_status",
        "data_provenance",
        "publication_status",
    ):
        op.drop_column("services", col)

    op.drop_index("ix_locations_dir_filters", table_name="locations")
    op.drop_index("ix_locations_dir_public", table_name="locations")
    op.drop_index("ix_locations_city_state", table_name="locations")
    op.drop_index("ix_locations_state_code", table_name="locations")
    op.drop_index("ix_locations_city_code", table_name="locations")
    op.drop_constraint("chk_locations_published_not_archived", "locations", type_="check")
    op.drop_constraint("chk_locations_simulated_not_partner", "locations", type_="check")
    op.drop_constraint("chk_locations_simulated_not_verified", "locations", type_="check")
    op.drop_constraint("chk_locations_verified_has_timestamp", "locations", type_="check")
    op.drop_constraint("chk_locations_data_provenance", "locations", type_="check")
    op.drop_constraint("chk_locations_publication_status", "locations", type_="check")
    op.drop_constraint("chk_locations_partnership_status", "locations", type_="check")
    op.drop_constraint("chk_locations_verification_status", "locations", type_="check")
    op.drop_constraint("chk_locations_ownership_type", "locations", type_="check")
    op.drop_constraint("uq_locations_slug", "locations", type_="unique")
    op.drop_constraint("fk_locations_verified_by_user_id", "locations", type_="foreignkey")
    for col in (
        "is_archived",
        "contact_email",
        "contact_phone",
        "website_url",
        "verified_by_user_id",
        "last_verified_at",
        "source_url",
        "source_title",
        "data_provenance",
        "publication_status",
        "partnership_status",
        "verification_status",
        "ownership_type",
        "state_code",
        "city_code",
        "slug",
    ):
        op.drop_column("locations", col)
