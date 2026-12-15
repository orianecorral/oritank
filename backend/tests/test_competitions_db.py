from alembic import command
from sqlalchemy import create_engine, inspect

from tests.conftest import alembic_config, fresh_database

WORKOUT_COLUMNS = {"ruleset", "competition_name", "competition_date", "weigh_in_kg", "program_id"}


def _columns(insp, table):
    return {c["name"] for c in insp.get_columns(table)}


def test_the_competition_columns_upgrade_and_downgrade(server_uri):
    url = fresh_database(server_uri, "oritank_competitions_migration")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    eng = create_engine(url)
    try:
        insp = inspect(eng)
        assert WORKOUT_COLUMNS <= _columns(insp, "workouts")
        assert "attempt_result" in _columns(insp, "workout_sets")
        command.downgrade(cfg, "0009_lift_videos")
        insp = inspect(eng)
        assert not WORKOUT_COLUMNS & _columns(insp, "workouts")
        assert "attempt_result" not in _columns(insp, "workout_sets")
        command.upgrade(cfg, "head")
    finally:
        eng.dispose()
