"""what the phone measured on the video of a set, rep by rep

Revision ID: 0019_rep_reviews
Revises: 0018_periods
Create Date: 2027-01-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0019_rep_reviews"
down_revision: str | None = "0018_periods"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "rep_reviews",
        sa.Column("set_id", sa.Uuid(), nullable=False),
        sa.Column("movement", sa.String(length=16), nullable=False),
        sa.Column("reps", JSONB(), server_default="[]", nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_rep_reviews_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["set_id"], ["workout_sets.id"], name=op.f("fk_rep_reviews_set_id_workout_sets")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rep_reviews")),
    )
    op.create_index(op.f("ix_rep_reviews_athlete_id"), "rep_reviews", ["athlete_id"])
    op.create_index(op.f("ix_rep_reviews_set_id"), "rep_reviews", ["set_id"])
    for statement in track_ddl("rep_reviews"):
        op.execute(statement)


def downgrade() -> None:
    for statement in untrack_ddl("rep_reviews"):
        op.execute(statement)
    op.drop_table("rep_reviews")
