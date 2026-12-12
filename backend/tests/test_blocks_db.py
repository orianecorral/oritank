from alembic import command
from sqlalchemy import create_engine, inspect

from tests.conftest import alembic_config, fresh_database


def _columns(insp, table):
    return {c["name"] for c in insp.get_columns(table)}


def test_the_superset_emom_and_drop_columns_upgrade_and_downgrade(server_uri):
    url = fresh_database(server_uri, "oritank_blocks_migration")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    eng = create_engine(url)
    try:
        insp = inspect(eng)
        assert {"group_id", "emom_minutes"} <= _columns(insp, "workout_blocks")
        assert {"drop_step", "missed"} <= _columns(insp, "workout_sets")
        command.downgrade(cfg, "0007_programs")
        insp = inspect(eng)
        assert not {"group_id", "emom_minutes"} & _columns(insp, "workout_blocks")
        assert not {"drop_step", "missed"} & _columns(insp, "workout_sets")
        command.upgrade(cfg, "head")
    finally:
        eng.dispose()
