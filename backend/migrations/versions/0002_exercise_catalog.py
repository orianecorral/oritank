"""exercise catalog

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-10 16:26:52.103599
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "catalog_meta",
        sa.Column("key", sa.String(length=40), nullable=False),
        sa.Column("value", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_catalog_meta")),
    )
    op.create_table(
        "exercises",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("athlete_id", sa.Uuid(), nullable=True),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("source_ref", sa.String(length=64), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("parent_id", sa.Uuid(), nullable=True),
        sa.Column("load_kind", sa.String(length=24), nullable=False),
        sa.Column("load_step", sa.Float(), nullable=False),
        sa.Column("body_part", sa.String(length=40), nullable=True),
        sa.Column("equipment", sa.String(length=40), nullable=True),
        sa.Column("muscles", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("steps", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("is_competition_lift", sa.Boolean(), nullable=False),
        sa.Column("hidden", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_exercises_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["parent_id"], ["exercises.id"], name=op.f("fk_exercises_parent_id_exercises")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_exercises")),
    )
    op.create_index(op.f("ix_exercises_athlete_id"), "exercises", ["athlete_id"], unique=False)
    op.create_index(op.f("ix_exercises_parent_id"), "exercises", ["parent_id"], unique=False)
    op.create_table(
        "exercise_aliases",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("athlete_id", sa.Uuid(), nullable=True),
        sa.Column("alias", sa.String(length=200), nullable=False),
        sa.Column("normalised", sa.String(length=200), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_exercise_aliases_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["exercise_id"],
            ["exercises.id"],
            name=op.f("fk_exercise_aliases_exercise_id_exercises"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_exercise_aliases")),
        sa.UniqueConstraint(
            "athlete_id",
            "normalised",
            name="uq_exercise_aliases_scope",
            postgresql_nulls_not_distinct=True,
        ),
    )
    op.create_index(
        op.f("ix_exercise_aliases_exercise_id"), "exercise_aliases", ["exercise_id"], unique=False
    )
    op.create_index(
        "ix_exercise_aliases_normalised", "exercise_aliases", ["normalised"], unique=False
    )
    op.create_table(
        "exercise_tags",
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("tag", sa.String(length=40), nullable=False),
        sa.ForeignKeyConstraint(
            ["exercise_id"],
            ["exercises.id"],
            name=op.f("fk_exercise_tags_exercise_id_exercises"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("exercise_id", "tag", name=op.f("pk_exercise_tags")),
    )


def downgrade() -> None:
    op.drop_table("exercise_tags")
    op.drop_index("ix_exercise_aliases_normalised", table_name="exercise_aliases")
    op.drop_index(op.f("ix_exercise_aliases_exercise_id"), table_name="exercise_aliases")
    op.drop_table("exercise_aliases")
    op.drop_index(op.f("ix_exercises_parent_id"), table_name="exercises")
    op.drop_index(op.f("ix_exercises_athlete_id"), table_name="exercises")
    op.drop_table("exercises")
    op.drop_table("catalog_meta")
