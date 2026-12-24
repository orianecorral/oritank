"""the Athlete's periods, for those who choose to note them

Revision ID: 0018_periods
Revises: 0017_steps
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0018_periods"
down_revision: str | None = "0017_steps"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "periods",
        sa.Column("start_on", sa.Date(), nullable=True),
        sa.Column("end_on", sa.Date(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("athlete_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["athlete_id"],
            ["athletes.id"],
            name=op.f("fk_periods_athlete_id_athletes"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_periods")),
    )
    op.create_index(op.f("ix_periods_athlete_id"), "periods", ["athlete_id"])
    for statement in track_ddl("periods"):
        op.execute(statement)


def downgrade() -> None:
    for statement in untrack_ddl("periods"):
        op.execute(statement)
    op.drop_table("periods")
