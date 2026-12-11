"""GET /api/catalog carries each Exercise's Schema media and Common mistakes."""

import pytest

from oritank import accounts
from oritank.catalog.seeding import seed_catalog, seed_media
from tests.test_catalog_db import make_seed
from tests.test_media_db import DIP, GIF, SQUAT, VIDEO, media_seed

PASSWORD = "correct horse battery"


@pytest.fixture
def signed_in(db, client):
    accounts.create_account(db, "me@example.com", PASSWORD)
    seed_catalog(db, make_seed(SQUAT, DIP))
    seed_media(db, media_seed({"oritank:squat": [GIF, VIDEO]}))
    db.commit()
    response = client.post(
        "/api/auth/login", json={"email": "me@example.com", "password": PASSWORD}
    )
    assert response.status_code == 204


def exercise(body, name):
    return next(e for e in body["exercises"] if e["name"] == name)


def test_media_and_mistakes_are_served_in_order(client, signed_in):
    body = client.get("/api/catalog").json()
    squat = exercise(body, "Squat")
    assert squat["mistakes"] == SQUAT["mistakes"]
    assert squat["media"] == [GIF, VIDEO]
    dip = exercise(body, "chest dip")
    assert dip["media"] == [] and dip["mistakes"] == {}


def test_new_media_changes_the_etag(client, signed_in, db):
    before = client.get("/api/catalog").headers["etag"]
    seed_media(db, media_seed({"oritank:squat": [VIDEO]}, version="m2"))
    db.commit()
    response = client.get("/api/catalog", headers={"If-None-Match": before})
    assert response.status_code == 200
    assert exercise(response.json(), "Squat")["media"] == [VIDEO]
