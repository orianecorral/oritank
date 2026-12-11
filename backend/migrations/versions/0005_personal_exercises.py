"""personal exercises

Revision ID: 0005_personal
Revises: 0004_media
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005_personal"
down_revision: str | None = "0004_media"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "exercise_merges",
        sa.Column("from_exercise_id", sa.Uuid(), nullable=False),
        sa.Column("into_exercise_id", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_exercise_merges_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["from_exercise_id"],
            ["exercises.id"],
            name=op.f("fk_exercise_merges_from_exercise_id_exercises"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["into_exercise_id"],
            ["exercises.id"],
            name=op.f("fk_exercise_merges_into_exercise_id_exercises"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_exercise_merges")),
        sa.UniqueConstraint("athlete_id", "from_exercise_id", name="uq_exercise_merges_from"),
    )
    op.create_index(
        op.f("ix_exercise_merges_athlete_id"), "exercise_merges", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_exercise_merges_into_exercise_id"),
        "exercise_merges",
        ["into_exercise_id"],
        unique=False,
    )
    op.create_table(
        "exercise_overrides",
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=True),
        sa.Column("load_kind", sa.String(length=24), nullable=True),
        sa.Column("load_step", sa.Float(), nullable=True),
        sa.Column("unilateral", sa.Boolean(), nullable=True),
        sa.Column("tags", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_exercise_overrides_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["exercise_id"],
            ["exercises.id"],
            name=op.f("fk_exercise_overrides_exercise_id_exercises"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_exercise_overrides")),
        sa.UniqueConstraint("athlete_id", "exercise_id", name="uq_exercise_overrides"),
    )
    op.create_index(
        op.f("ix_exercise_overrides_athlete_id"), "exercise_overrides", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_exercise_overrides_exercise_id"),
        "exercise_overrides",
        ["exercise_id"],
        unique=False,
    )
    op.add_column(
        "exercises", sa.Column("unilateral", sa.Boolean(), server_default="false", nullable=False)
    )
    op.add_column(
        "exercises",
        sa.Column(
            "inherits", postgresql.JSONB(astext_type=sa.Text()), server_default="[]", nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_column("exercises", "inherits")
    op.drop_column("exercises", "unilateral")
    op.drop_index(op.f("ix_exercise_overrides_exercise_id"), table_name="exercise_overrides")
    op.drop_index(op.f("ix_exercise_overrides_athlete_id"), table_name="exercise_overrides")
    op.drop_table("exercise_overrides")
    op.drop_index(op.f("ix_exercise_merges_into_exercise_id"), table_name="exercise_merges")
    op.drop_index(op.f("ix_exercise_merges_athlete_id"), table_name="exercise_merges")
    op.drop_table("exercise_merges")
