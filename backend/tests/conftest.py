"""Test database setup.

Uses TEST_DATABASE_URL when set (CI). Otherwise starts an embedded Postgres with pgserver,
so tests need neither Docker nor a local install.
"""

import os
from collections.abc import Iterator

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from oritank.api.videos import get_storage
from oritank.db import get_db
from oritank.main import create_app
from oritank.videos.storage import LocalStorage

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _sqlalchemy_url(uri: str) -> str:
    return uri.replace("postgresql://", "postgresql+psycopg://", 1)


@pytest.fixture(scope="session")
def server_uri(tmp_path_factory) -> Iterator[str]:
    """A libpq URI to a Postgres server's maintenance database."""
    env = os.environ.get("TEST_DATABASE_URL")
    if env:
        yield env
        return
    import pgserver

    srv = pgserver.get_server(str(tmp_path_factory.mktemp("pgdata")), cleanup_mode="stop")
    yield srv.get_uri()


def fresh_database(server_uri: str, name: str) -> str:
    """Drop and recreate database `name`; return its SQLAlchemy URL."""
    with psycopg.connect(server_uri, autocommit=True) as conn:
        conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        conn.execute(f'CREATE DATABASE "{name}"')
    base, _, _ = server_uri.rpartition("/")
    return _sqlalchemy_url(f"{base}/{name}")


def alembic_config(url: str) -> Config:
    cfg = Config(os.path.join(BACKEND_DIR, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(BACKEND_DIR, "migrations"))
    cfg.set_main_option("sqlalchemy.url", url)
    return cfg


@pytest.fixture(scope="session")
def engine(server_uri) -> Iterator[Engine]:
    url = fresh_database(server_uri, "oritank_test")
    command.upgrade(alembic_config(url), "head")
    eng = create_engine(url)
    yield eng
    eng.dispose()


@pytest.fixture
def db(engine) -> Iterator[Session]:
    """A session whose work is rolled back after each test, commits included."""
    with engine.connect() as conn:
        trans = conn.begin()
        session = Session(bind=conn, join_transaction_mode="create_savepoint")
        try:
            yield session
        finally:
            session.close()
            trans.rollback()


@pytest.fixture
def video_store(tmp_path) -> LocalStorage:
    """Lift Video storage on a temporary folder (the local signed-URL store)."""
    return LocalStorage(tmp_path / "videos", b"test-signing-key", 3600, 600)


@pytest.fixture
def app(db, video_store):
    application = create_app()
    application.dependency_overrides[get_db] = lambda: db
    application.dependency_overrides[get_storage] = lambda: video_store
    return application


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app, base_url="https://testserver")


from tests.api_helpers import me, other  # noqa: E402, F401  (logging API fixtures)
