from alembic import command
from sqlalchemy import create_engine, inspect, text

from tests.conftest import alembic_config, fresh_database


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_migrations_upgrade_and_downgrade_from_empty(server_uri):
    url = fresh_database(server_uri, "oritank_migrations")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    eng = create_engine(url)
    try:
        tables = set(inspect(eng).get_table_names())
        assert {"accounts", "athletes", "auth_sessions", "login_failures"} <= tables
        assert {"exercise_overrides", "exercise_merges"} <= tables
        assert {"exercises", "exercise_media"} <= tables
        columns = {c["name"] for c in inspect(eng).get_columns("exercises")}
        assert "mistakes" in columns
        assert "sync_xid" in {c["name"] for c in inspect(eng).get_columns("workout_sets")}
        command.downgrade(cfg, "0005_personal")
        assert "sync_xid" not in {c["name"] for c in inspect(eng).get_columns("workout_sets")}
        command.downgrade(cfg, "0002")
        assert "exercise_media" not in set(inspect(eng).get_table_names())
        assert "mistakes" not in {c["name"] for c in inspect(eng).get_columns("exercises")}
        command.downgrade(cfg, "base")
        assert set(inspect(eng).get_table_names()) <= {"alembic_version"}
        command.upgrade(cfg, "head")
    finally:
        eng.dispose()


def test_migrations_match_models(server_uri):
    """The models and the migrations describe the same schema."""
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    from oritank.db import Base

    url = fresh_database(server_uri, "oritank_drift")
    command.upgrade(alembic_config(url), "head")
    eng = create_engine(url)
    try:
        with eng.connect() as conn:
            diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
        assert diff == []
    finally:
        eng.dispose()


def test_database_is_reachable(db):
    assert db.execute(text("select 1")).scalar_one() == 1


def test_routes_live_under_api_only(client):
    assert client.get("/health").status_code == 404
    assert client.get("/api/openapi.json").status_code == 200
