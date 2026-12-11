from alembic import command
from sqlalchemy import create_engine, inspect

from tests.conftest import alembic_config, fresh_database


def test_the_workout_tables_upgrade_and_downgrade(server_uri):
    url = fresh_database(server_uri, "oritank_workouts_migration")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    eng = create_engine(url)
    try:
        tables = set(inspect(eng).get_table_names())
        assert {"workouts", "workout_blocks", "workout_sets", "weigh_ins"} <= tables
        columns = {c["name"] for c in inspect(eng).get_columns("workout_sets")}
        assert {"side", "exercise_id", "block_id", "bodyweight_kg", "done_at"} <= columns
        assert not {"reps_left", "reps_right"} & columns
        command.downgrade(cfg, "0002")
        assert "workout_sets" not in set(inspect(eng).get_table_names())
        command.upgrade(cfg, "head")
    finally:
        eng.dispose()
