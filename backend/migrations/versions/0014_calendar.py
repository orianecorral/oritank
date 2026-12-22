"""calendar: the day a Session is planned on, and days off or other activities

Revision ID: 0014_calendar
Revises: 0013_exercise_notes
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0014_calendar"
down_revision: str | None = "0013_exercise_notes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable, so the code already running keeps working until the deploy that uses it.
    op.add_column("program_sessions", sa.Column("planned_on", sa.Date(), nullable=True))
    op.create_table(
        "day_entries",
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("title", sa.String(length=80), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_day_entries_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_day_entries")),
    )
    op.create_index(op.f("ix_day_entries_athlete_id"), "day_entries", ["athlete_id"], unique=False)
    for statement in track_ddl("day_entries"):
        op.execute(statement)


def downgrade() -> None:
    for statement in untrack_ddl("day_entries"):
        op.execute(statement)
    op.drop_table("day_entries")
    op.drop_column("program_sessions", "planned_on")
