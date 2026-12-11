"""sync change feed: sync_xid on the pulled tables

Revision ID: 0006_sync
Revises: 0005_personal
Create Date: 2026-12-11
"""

from collections.abc import Sequence

from alembic import op

from oritank.changes import STAMP_FUNCTION, track_ddl, untrack_ddl

revision: str = "0006_sync"
down_revision: str | None = "0005_personal"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The tables in oritank.api.sync.SYNCED when this revision was written. A later table joins
# the pull in its own migration with `track_ddl(name)`.
TABLES = ("workouts", "workout_blocks", "workout_sets", "weigh_ins")


def upgrade() -> None:
    op.execute(STAMP_FUNCTION)
    for table in TABLES:
        for statement in track_ddl(table):
            op.execute(statement)


def downgrade() -> None:
    for table in TABLES:
        for statement in untrack_ddl(table):
            op.execute(statement)
    op.execute("DROP FUNCTION oritank_stamp_sync_xid()")
