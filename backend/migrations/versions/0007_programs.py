"""programs: weeks, sessions, prescriptions, reference maxes, attempt plans

Revision ID: 0007_programs
Revises: 0006_sync
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0007_programs"
down_revision: str | None = "0006_sync"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The Program tables pulled through GET /api/sync/changes (oritank.api.sync.SYNCED).
TABLES = (
    "programs",
    "program_weeks",
    "program_sessions",
    "prescriptions",
    "reference_maxes",
    "attempt_plans",
)


def upgrade() -> None:
    op.create_table(
        "programs",
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("competition_name", sa.String(length=120), nullable=True),
        sa.Column("competition_date", sa.Date(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_programs_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_programs")),
    )
    op.create_index(op.f("ix_programs_athlete_id"), "programs", ["athlete_id"], unique=False)
    op.create_table(
        "attempt_plans",
        sa.Column("program_id", sa.Uuid(), nullable=False),
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("opener_kg", sa.Float(), nullable=True),
        sa.Column("second_kg", sa.Float(), nullable=True),
        sa.Column("third_kg", sa.Float(), nullable=True),
        sa.Column("rules", sa.Text(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_attempt_plans_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["exercise_id"], ["exercises.id"], name=op.f("fk_attempt_plans_exercise_id_exercises")
        ),
        sa.ForeignKeyConstraint(
            ["program_id"],
            ["programs.id"],
            name=op.f("fk_attempt_plans_program_id_programs"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_attempt_plans")),
    )
    op.create_index(
        op.f("ix_attempt_plans_athlete_id"), "attempt_plans", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_attempt_plans_exercise_id"), "attempt_plans", ["exercise_id"], unique=False
    )
    op.create_index(
        op.f("ix_attempt_plans_program_id"), "attempt_plans", ["program_id"], unique=False
    )
    op.create_table(
        "program_weeks",
        sa.Column("program_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("phase", sa.String(length=40), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_program_weeks_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["program_id"],
            ["programs.id"],
            name=op.f("fk_program_weeks_program_id_programs"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_program_weeks")),
    )
    op.create_index(
        op.f("ix_program_weeks_athlete_id"), "program_weeks", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_program_weeks_program_id"), "program_weeks", ["program_id"], unique=False
    )
    op.create_table(
        "reference_maxes",
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("max_kg", sa.Float(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_reference_maxes_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["exercise_id"], ["exercises.id"], name=op.f("fk_reference_maxes_exercise_id_exercises")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_reference_maxes")),
    )
    op.create_index(
        op.f("ix_reference_maxes_athlete_id"), "reference_maxes", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_reference_maxes_exercise_id"), "reference_maxes", ["exercise_id"], unique=False
    )
    op.create_index(
        "uq_reference_maxes_live",
        "reference_maxes",
        ["athlete_id", "exercise_id"],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_table(
        "program_sessions",
        sa.Column("week_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("weekday", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=80), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_program_sessions_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["week_id"],
            ["program_weeks.id"],
            name=op.f("fk_program_sessions_week_id_program_weeks"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_program_sessions")),
    )
    op.create_index(
        op.f("ix_program_sessions_athlete_id"), "program_sessions", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_program_sessions_week_id"), "program_sessions", ["week_id"], unique=False
    )
    op.create_table(
        "prescriptions",
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("sets", sa.Integer(), nullable=False),
        sa.Column("reps_min", sa.Integer(), nullable=True),
        sa.Column("reps_max", sa.Integer(), nullable=True),
        sa.Column("amrap", sa.Boolean(), nullable=False),
        sa.Column("per_side", sa.Boolean(), nullable=False),
        sa.Column("percent_min", sa.Float(), nullable=True),
        sa.Column("percent_max", sa.Float(), nullable=True),
        sa.Column("rpe_min", sa.Float(), nullable=True),
        sa.Column("rpe_max", sa.Float(), nullable=True),
        sa.Column("load_kg", sa.Float(), nullable=True),
        sa.Column("emom_minutes", sa.Integer(), nullable=True),
        sa.Column("superset_group", sa.String(length=8), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_prescriptions_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["exercise_id"], ["exercises.id"], name=op.f("fk_prescriptions_exercise_id_exercises")
        ),
        sa.ForeignKeyConstraint(
            ["session_id"],
            ["program_sessions.id"],
            name=op.f("fk_prescriptions_session_id_program_sessions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_prescriptions")),
    )
    op.create_index(
        op.f("ix_prescriptions_athlete_id"), "prescriptions", ["athlete_id"], unique=False
    )
    op.create_index(
        op.f("ix_prescriptions_exercise_id"), "prescriptions", ["exercise_id"], unique=False
    )
    op.create_index(
        op.f("ix_prescriptions_session_id"), "prescriptions", ["session_id"], unique=False
    )
    op.add_column("workout_blocks", sa.Column("prescription_id", sa.Uuid(), nullable=True))
    op.create_index(
        op.f("ix_workout_blocks_prescription_id"),
        "workout_blocks",
        ["prescription_id"],
        unique=False,
    )
    op.create_foreign_key(
        op.f("fk_workout_blocks_prescription_id_prescriptions"),
        "workout_blocks",
        "prescriptions",
        ["prescription_id"],
        ["id"],
    )
    op.add_column("workouts", sa.Column("session_id", sa.Uuid(), nullable=True))
    op.create_index(op.f("ix_workouts_session_id"), "workouts", ["session_id"], unique=False)
    op.create_foreign_key(
        op.f("fk_workouts_session_id_program_sessions"),
        "workouts",
        "program_sessions",
        ["session_id"],
        ["id"],
    )

    # Every Program table joins the sync pull (#31).
    for table in TABLES:
        for statement in track_ddl(table):
            op.execute(statement)


def downgrade() -> None:
    for table in TABLES:
        for statement in untrack_ddl(table):
            op.execute(statement)
    op.drop_constraint(
        op.f("fk_workouts_session_id_program_sessions"), "workouts", type_="foreignkey"
    )
    op.drop_index(op.f("ix_workouts_session_id"), table_name="workouts")
    op.drop_column("workouts", "session_id")
    op.drop_constraint(
        op.f("fk_workout_blocks_prescription_id_prescriptions"),
        "workout_blocks",
        type_="foreignkey",
    )
    op.drop_index(op.f("ix_workout_blocks_prescription_id"), table_name="workout_blocks")
    op.drop_column("workout_blocks", "prescription_id")
    op.drop_index(op.f("ix_prescriptions_session_id"), table_name="prescriptions")
    op.drop_index(op.f("ix_prescriptions_exercise_id"), table_name="prescriptions")
    op.drop_index(op.f("ix_prescriptions_athlete_id"), table_name="prescriptions")
    op.drop_table("prescriptions")
    op.drop_index(op.f("ix_program_sessions_week_id"), table_name="program_sessions")
    op.drop_index(op.f("ix_program_sessions_athlete_id"), table_name="program_sessions")
    op.drop_table("program_sessions")
    op.drop_index(
        "uq_reference_maxes_live",
        table_name="reference_maxes",
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.drop_index(op.f("ix_reference_maxes_exercise_id"), table_name="reference_maxes")
    op.drop_index(op.f("ix_reference_maxes_athlete_id"), table_name="reference_maxes")
    op.drop_table("reference_maxes")
    op.drop_index(op.f("ix_program_weeks_program_id"), table_name="program_weeks")
    op.drop_index(op.f("ix_program_weeks_athlete_id"), table_name="program_weeks")
    op.drop_table("program_weeks")
    op.drop_index(op.f("ix_attempt_plans_program_id"), table_name="attempt_plans")
    op.drop_index(op.f("ix_attempt_plans_exercise_id"), table_name="attempt_plans")
    op.drop_index(op.f("ix_attempt_plans_athlete_id"), table_name="attempt_plans")
    op.drop_table("attempt_plans")
    op.drop_index(op.f("ix_programs_athlete_id"), table_name="programs")
    op.drop_table("programs")
