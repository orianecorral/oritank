"""competitions: a Workout held at a meet, and Attempts judged Good Lift or No Lift

Revision ID: 0010_competitions
Revises: 0009_lift_videos
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010_competitions"
down_revision: str | None = "0009_lift_videos"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Every column is nullable: a Workout without a ruleset is a training Workout, and sets
    # logged before #39 are not Attempts. Both tables are already in the sync pull.
    op.add_column("workouts", sa.Column("ruleset", sa.String(length=16), nullable=True))
    op.add_column("workouts", sa.Column("competition_name", sa.String(length=120), nullable=True))
    op.add_column("workouts", sa.Column("competition_date", sa.Date(), nullable=True))
    op.add_column("workouts", sa.Column("weigh_in_kg", sa.Float(), nullable=True))
    op.add_column("workouts", sa.Column("program_id", sa.Uuid(), nullable=True))
    op.create_index(op.f("ix_workouts_program_id"), "workouts", ["program_id"], unique=False)
    op.create_foreign_key(
        op.f("fk_workouts_program_id_programs"), "workouts", "programs", ["program_id"], ["id"]
    )
    op.add_column("workout_sets", sa.Column("attempt_result", sa.String(length=8), nullable=True))


def downgrade() -> None:
    op.drop_column("workout_sets", "attempt_result")
    op.drop_constraint(op.f("fk_workouts_program_id_programs"), "workouts", type_="foreignkey")
    op.drop_index(op.f("ix_workouts_program_id"), table_name="workouts")
    op.drop_column("workouts", "program_id")
    op.drop_column("workouts", "weigh_in_kg")
    op.drop_column("workouts", "competition_date")
    op.drop_column("workouts", "competition_name")
    op.drop_column("workouts", "ruleset")
