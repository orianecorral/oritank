from alembic import command
from sqlalchemy import create_engine, inspect

from tests.conftest import alembic_config, fresh_database

PROGRAM_TABLES = {
    "programs",
    "program_weeks",
    "program_sessions",
    "prescriptions",
    "reference_maxes",
    "attempt_plans",
}


def test_the_program_tables_upgrade_and_downgrade(server_uri):
    url = fresh_database(server_uri, "oritank_programs_migration")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    eng = create_engine(url)
    try:
        insp = inspect(eng)
        assert PROGRAM_TABLES <= set(insp.get_table_names())
        columns = {c["name"] for c in insp.get_columns("prescriptions")}
        assert {
            "percent_min",
            "rpe_max",
            "load_kg",
            "emom_minutes",
            "superset_group",
            "per_side",
            "amrap",
        } <= columns
        assert "session_id" in {c["name"] for c in insp.get_columns("workouts")}
        assert "prescription_id" in {c["name"] for c in insp.get_columns("workout_blocks")}
        command.downgrade(cfg, "0006_sync")
        insp = inspect(eng)
        assert not PROGRAM_TABLES & set(insp.get_table_names())
        assert "session_id" not in {c["name"] for c in insp.get_columns("workouts")}
        command.upgrade(cfg, "head")
    finally:
        eng.dispose()
