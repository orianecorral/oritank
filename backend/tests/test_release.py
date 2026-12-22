"""`oritank migrate`, what each deployment runs."""

import pytest
from alembic import command
from sqlalchemy import create_engine, text

from oritank import cli, release
from tests.conftest import BACKEND_DIR, alembic_config, fresh_database

MIGRATION = """
from alembic import op
revision = "9999_test"
down_revision = {down!r}
branch_labels = depends_on = None
def upgrade():
    op.execute({sql!r})
"""


@pytest.fixture
def database(server_uri):
    url = fresh_database(server_uri, "oritank_release")
    engine = create_engine(url)
    yield engine, alembic_config(url)
    engine.dispose()


def head(cfg) -> str:
    from alembic.script import ScriptDirectory

    return ScriptDirectory.from_config(cfg).get_current_head()


def with_migration(cfg, folder, sql: str):
    """The same config plus one more migration on top."""
    (folder / "test.py").write_text(MIGRATION.format(down=head(cfg), sql=sql))
    versions = f"{BACKEND_DIR}/migrations/versions"
    cfg.set_main_option("path_separator", "newline")
    cfg.set_main_option("version_locations", f"{versions}\n{folder}")
    return cfg


def add_failure(engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO login_failures (id, email, at) "
                "VALUES (gen_random_uuid(), 'me@example.com', now())"
            )
        )


def test_migrates_an_empty_database_then_has_nothing_to_do(database):
    engine, cfg = database
    assert release.migrate(engine, cfg) == (None, head(cfg))
    add_failure(engine)
    assert release.migrate(engine, cfg) == (head(cfg), head(cfg))
    with engine.connect() as conn:
        assert release.row_counts(conn)["login_failures"] == 1


@pytest.mark.parametrize("sql", ["DELETE FROM login_failures", "DROP TABLE login_failures"])
def test_a_migration_that_loses_rows_changes_nothing_unless_asked(database, tmp_path, sql):
    engine, cfg = database
    release.migrate(engine, cfg)
    before = head(cfg)
    add_failure(engine)
    with_migration(cfg, tmp_path, sql)
    with pytest.raises(release.RowsLost, match="login_failures 1 -> 0"):
        release.migrate(engine, cfg)
    with engine.connect() as conn:
        assert release.row_counts(conn)["login_failures"] == 1
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == before
    assert release.migrate(engine, cfg, allow_loss=True) == (before, "9999_test")


def test_a_failing_migration_changes_nothing(database, tmp_path):
    engine, cfg = database
    command.upgrade(cfg, "0013_exercise_notes")
    with_migration(cfg, tmp_path, "SELECT 1 / 0")
    with pytest.raises(Exception, match="division by zero"):
        release.migrate(engine, cfg)
    with engine.connect() as conn:
        version = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
    assert version == "0013_exercise_notes"


def test_the_command_migrates_and_loads_the_catalog_once(database, monkeypatch, capsys):
    engine, _ = database
    monkeypatch.chdir(BACKEND_DIR)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    assert cli.main(["migrate"], engine=engine) == 0
    assert "(was empty)" in (first := capsys.readouterr().out) and "Catalog refreshed" in first
    monkeypatch.setenv("VERCEL_ENV", "production")
    assert cli.main(["migrate"], engine=engine) == 0
    assert "Catalog up to date" in capsys.readouterr().out


def test_a_preview_build_never_touches_the_database(monkeypatch, capsys):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    assert cli.main(["migrate"], engine=object()) == 0
    assert "left alone" in capsys.readouterr().out


def test_it_says_where_to_run_it(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    with pytest.raises(FileNotFoundError, match="backend/"):
        release.default_config()


def test_the_deployment_runs_it():
    import json
    from pathlib import Path

    vercel = json.loads((Path(BACKEND_DIR).parent / "vercel.json").read_text("utf-8"))
    assert (
        vercel["services"]["backend"]["buildCommand"]
        == "PYTHONPATH=src python -m oritank.cli migrate"
    )
