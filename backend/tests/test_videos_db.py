from alembic import command
from sqlalchemy import create_engine, inspect

from tests.conftest import alembic_config, fresh_database

VIDEO_TABLES = {"video_files", "lift_videos"}


def test_the_video_tables_upgrade_and_downgrade(server_uri):
    url = fresh_database(server_uri, "oritank_videos_migration")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    eng = create_engine(url)
    try:
        insp = inspect(eng)
        assert VIDEO_TABLES <= set(insp.get_table_names())
        files = {c["name"] for c in insp.get_columns("video_files")}
        assert {"content_type", "size_bytes", "uploaded_at", "sync_xid", "athlete_id"} <= files
        clips = {c["name"] for c in insp.get_columns("lift_videos")}
        assert {"file_id", "set_id", "trim_start_s", "trim_end_s", "angle", "rep_calls"} <= clips
        command.downgrade(cfg, "0007_programs")
        assert not VIDEO_TABLES & set(inspect(eng).get_table_names())
        command.upgrade(cfg, "head")
    finally:
        eng.dispose()
