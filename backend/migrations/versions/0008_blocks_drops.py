"""supersets and EMOMs (block groups), drop set steps, missed EMOM minutes

Revision ID: 0008_blocks_drops
Revises: 0007_programs
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008_blocks_drops"
down_revision: str | None = "0007_programs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("workout_blocks", sa.Column("group_id", sa.Uuid(), nullable=True))
    op.add_column("workout_blocks", sa.Column("emom_minutes", sa.Integer(), nullable=True))
    op.create_index(
        op.f("ix_workout_blocks_group_id"), "workout_blocks", ["group_id"], unique=False
    )
    # Rows logged before #30 are plain sets: step 0, not missed.
    op.add_column(
        "workout_sets",
        sa.Column("drop_step", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "workout_sets",
        sa.Column("missed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("workout_sets", "missed")
    op.drop_column("workout_sets", "drop_step")
    op.drop_index(op.f("ix_workout_blocks_group_id"), table_name="workout_blocks")
    op.drop_column("workout_blocks", "emom_minutes")
    op.drop_column("workout_blocks", "group_id")
