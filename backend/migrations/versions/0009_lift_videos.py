"""lift videos: uploaded originals and the clips attached to sets

Revision ID: 0009_lift_videos
Revises: 0008_blocks_drops
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from oritank.changes import track_ddl, untrack_ddl

revision: str = "0009_lift_videos"
down_revision: str | None = "0008_blocks_drops"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Pulled through GET /api/sync/changes (oritank.api.sync.SYNCED), appended after the Programs.
TABLES = ("video_files", "lift_videos")


def _sync_columns(table: str) -> list:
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
        "video_files",
        sa.Column("content_type", sa.String(length=64), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("duration_s", sa.Float(), nullable=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("object_deleted_at", sa.DateTime(timezone=True), nullable=True),
        *_sync_columns("video_files"),
    )
    op.create_index(op.f("ix_video_files_athlete_id"), "video_files", ["athlete_id"])
    op.create_table(
        "lift_videos",
        sa.Column("file_id", sa.Uuid(), nullable=False),
        sa.Column("set_id", sa.Uuid(), nullable=False),
        sa.Column("trim_start_s", sa.Float(), nullable=False),
        sa.Column("trim_end_s", sa.Float(), nullable=False),
        sa.Column("angle", sa.String(length=8), nullable=False),
        sa.Column(
            "rep_calls",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default="[]",
            nullable=False,
        ),
        *_sync_columns("lift_videos"),
        sa.ForeignKeyConstraint(
            ["file_id"], ["video_files.id"], name=op.f("fk_lift_videos_file_id_video_files")
        ),
        sa.ForeignKeyConstraint(
            ["set_id"], ["workout_sets.id"], name=op.f("fk_lift_videos_set_id_workout_sets")
        ),
    )
    op.create_index(op.f("ix_lift_videos_athlete_id"), "lift_videos", ["athlete_id"])
    op.create_index(op.f("ix_lift_videos_file_id"), "lift_videos", ["file_id"])
    op.create_index(op.f("ix_lift_videos_set_id"), "lift_videos", ["set_id"])

    for table in TABLES:
        for statement in track_ddl(table):
            op.execute(statement)


def downgrade() -> None:
    for table in TABLES:
        for statement in untrack_ddl(table):
            op.execute(statement)
    op.drop_table("lift_videos")
    op.drop_table("video_files")
