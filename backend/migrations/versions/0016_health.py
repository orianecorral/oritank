"""what the watch measured: days, and the heart rate during Workouts

Revision ID: 0016_health
Revises: 0015_guests_invitations
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0016_health"
down_revision: str | None = "0015_guests_invitations"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MEASURES = (
    "sleep_s",
    "deep_s",
    "light_s",
    "rem_s",
    "awake_s",
    "sleep_score",
    "resting_bpm",
    "body_battery",
)


def _synced(table: str) -> list[sa.schema.SchemaItem]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f(f"fk_{table}_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
    ]


def upgrade() -> None:
    op.create_table(
        "health_days",
        sa.Column("day", sa.Date(), nullable=False),
        *(sa.Column(name, sa.Integer(), nullable=True) for name in MEASURES),
        *_synced("health_days"),
    )
    op.create_table(
        "workout_hearts",
        sa.Column("workout_id", sa.Uuid(), nullable=False),
        sa.Column("avg_bpm", sa.Integer(), nullable=True),
        sa.Column("max_bpm", sa.Integer(), nullable=True),
        sa.Column("samples", sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workout_id"],
            ["workouts.id"],
            name=op.f("fk_workout_hearts_workout_id_workouts"),
            ondelete="CASCADE",
        ),
        *_synced("workout_hearts"),
    )
    op.create_index(op.f("ix_workout_hearts_workout_id"), "workout_hearts", ["workout_id"])
    for table in ("health_days", "workout_hearts"):
        op.create_index(op.f(f"ix_{table}_athlete_id"), table, ["athlete_id"])
        for statement in track_ddl(table):
            op.execute(statement)


def downgrade() -> None:
    for table in ("workout_hearts", "health_days"):
        for statement in untrack_ddl(table):
            op.execute(statement)
        op.drop_table(table)
