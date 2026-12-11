"""Shared fixtures for the logging API tests: two signed-in Athletes and a small catalog."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from oritank import accounts
from oritank.catalog.models import Exercise
from oritank.catalog.seeding import seed_catalog
from tests.test_catalog_db import BENCH, PAUSE, SQUAT, make_seed

PASSWORD = "correct horse battery"
T0 = datetime(2026, 3, 2, 18, 0, tzinfo=UTC)


def at(minutes: float) -> str:
    """An ISO timestamp `minutes` after T0."""
    return (T0 + timedelta(minutes=minutes)).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def sign_in(app, db, email: str) -> TestClient:
    acc = accounts.create_account(db, email, PASSWORD)
    db.commit()
    client = TestClient(app, base_url="https://testserver")
    response = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert response.status_code == 204
    client.athlete = acc.athlete  # type: ignore[attr-defined]
    return client


@pytest.fixture
def me(app, db) -> TestClient:
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    return sign_in(app, db, "me@example.com")


@pytest.fixture
def other(app, db, me) -> TestClient:
    return sign_in(app, db, "other@example.com")


def custom_exercise(db, athlete, name="Ring row") -> str:
    ex = Exercise(
        athlete_id=athlete.id,
        source="custom",
        name=name,
        load_kind="bodyweight",
        load_step=1.0,
        muscles={},
        steps={},
    )
    db.add(ex)
    db.commit()
    return str(ex.id)
