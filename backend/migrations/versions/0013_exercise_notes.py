"""notes: on a block, on a set, and Cues pinned to an Exercise

Revision ID: 0013_exercise_notes
Revises: 0012_french_names
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0013_exercise_notes"
down_revision: str | None = "0012_french_names"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Added columns are nullable or have a default, so the code already running keeps working
    # between this migration and the deploy that uses it.
    op.add_column("workout_blocks", sa.Column("note", sa.Text(), nullable=True))
    op.add_column(
        "workout_blocks", sa.Column("tags", sa.JSON(), server_default="[]", nullable=False)
    )
    op.add_column("workout_sets", sa.Column("note", sa.Text(), nullable=True))
    op.create_table(
        "exercise_notes",
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_exercise_notes_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["exercise_id"], ["exercises.id"], name=op.f("fk_exercise_notes_exercise_id_exercises")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_exercise_notes")),
    )
    op.create_index(
        op.f("ix_exercise_notes_athlete_id"), "exercise_notes", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_exercise_notes_exercise_id"), "exercise_notes", ["exercise_id"], unique=False
    )
    for statement in track_ddl("exercise_notes"):
        op.execute(statement)


def downgrade() -> None:
    for statement in untrack_ddl("exercise_notes"):
        op.execute(statement)
    op.drop_table("exercise_notes")
    op.drop_column("workout_sets", "note")
    op.drop_column("workout_blocks", "tags")
    op.drop_column("workout_blocks", "note")
