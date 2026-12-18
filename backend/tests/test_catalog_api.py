import uuid

import pytest

from oritank import accounts
from oritank.catalog.models import Exercise, ExerciseAlias
from oritank.catalog.seeding import seed_catalog
from oritank.models import Athlete
from tests.test_catalog_db import BENCH, PAUSE, SQUAT, entry, make_seed

PASSWORD = "correct horse battery"


@pytest.fixture
def athlete(db, client) -> Athlete:
    acc = accounts.create_account(db, "me@example.com", PASSWORD)
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    db.commit()
    response = client.post(
        "/api/auth/login", json={"email": "me@example.com", "password": PASSWORD}
    )
    assert response.status_code == 204
    return acc.athlete


def names(body):
    return sorted(e["name"] for e in body["exercises"])


def test_the_catalog_needs_a_session(client, db):
    assert client.get("/api/catalog").status_code == 401


def test_the_catalog_lists_shared_exercises(client, athlete):
    response = client.get("/api/catalog")
    assert response.status_code == 200
    body = response.json()
    assert names(body) == ["Pause squat", "Squat", "barbell bench press"]
    assert body["attribution"]["licence"] == "MIT"
    assert body["version"] and response.headers["etag"] == f'W/"{body["version"]}"'
    assert "no-cache" in response.headers["cache-control"]
    assert "private" in response.headers["cache-control"]

    bench = next(e for e in body["exercises"] if e["name"] == "barbell bench press")
    assert bench == {
        "id": BENCH["id"],
        "name": "barbell bench press",
        "parent_id": None,
        "load_kind": "external",
        "load_step": 2.5,
        "unilateral": False,
        "body_part": "chest",
        "equipment": "barbell",
        "muscles": {"target": "pectorals", "group": "chest", "secondary": []},
        "steps": {"en": ["Press."], "fr": ["Pousse."]},
        "tags": ["Upper"],
        "aliases": ["développé couché"],
        "is_competition_lift": False,
        "custom": False,
        "overridden": [],
        "inherits": [],
        "merged_ids": [],
        "mistakes": {},
        "media": [],
    }
    pause = next(e for e in body["exercises"] if e["name"] == "Pause squat")
    assert pause["parent_id"] == SQUAT["id"]


def test_a_matching_etag_returns_304(client, athlete):
    etag = client.get("/api/catalog").headers["etag"]
    again = client.get("/api/catalog", headers={"If-None-Match": etag})
    assert again.status_code == 304
    assert again.content == b""
    assert again.headers["etag"] == etag
    listed = client.get("/api/catalog", headers={"If-None-Match": f'"other", {etag}'})
    assert listed.status_code == 304
    assert client.get("/api/catalog", headers={"If-None-Match": '"stale"'}).status_code == 200


def test_reseeding_changes_the_etag_and_hides_removed_rows(client, athlete, db):
    before = client.get("/api/catalog").headers["etag"]
    seed_catalog(db, make_seed(BENCH, SQUAT, version="v2"))  # Pause squat dropped
    db.commit()
    response = client.get("/api/catalog", headers={"If-None-Match": before})
    assert response.status_code == 200
    assert response.headers["etag"] != before
    assert names(response.json()) == ["Squat", "barbell bench press"]


def test_own_rows_are_listed_and_change_the_etag(client, athlete, db):
    before = client.get("/api/catalog").headers["etag"]
    mine = Exercise(
        athlete_id=athlete.id,
        source="custom",
        name="Ring row",
        load_kind="bodyweight",
        load_step=1.0,
        muscles={},
        steps={},
    )
    db.add(mine)
    db.flush()
    db.add(
        ExerciseAlias(
            exercise_id=uuid.UUID(BENCH["id"]), athlete_id=athlete.id, alias="dc", normalised="dc"
        )
    )
    db.commit()
    response = client.get("/api/catalog", headers={"If-None-Match": before})
    assert response.status_code == 200
    body = response.json()
    ring = next(e for e in body["exercises"] if e["name"] == "Ring row")
    assert ring["custom"] is True
    bench = next(e for e in body["exercises"] if e["name"] == "barbell bench press")
    assert bench["aliases"] == ["dc", "développé couché"]


def test_other_athletes_rows_and_aliases_stay_private(client, athlete, db):
    other = accounts.create_account(db, "other@example.com", PASSWORD).athlete
    db.flush()
    db.add(
        Exercise(
            athlete_id=other.id,
            source="custom",
            name="Secret move",
            load_kind="external",
            load_step=1.0,
            muscles={},
            steps={},
        )
    )
    db.add(
        ExerciseAlias(
            exercise_id=uuid.UUID(BENCH["id"]), athlete_id=other.id, alias="bp", normalised="bp"
        )
    )
    db.commit()
    body = client.get("/api/catalog").json()
    assert "Secret move" not in names(body)
    bench = next(e for e in body["exercises"] if e["name"] == "barbell bench press")
    assert bench["aliases"] == ["développé couché"]


def test_the_catalog_is_gzipped(client, db):
    accounts.create_account(db, "me@example.com", PASSWORD)
    many = [entry(f"e{i}", f"exercise number {i}") for i in range(40)]
    seed_catalog(db, make_seed(*many))
    db.commit()
    client.post("/api/auth/login", json={"email": "me@example.com", "password": PASSWORD})
    response = client.get("/api/catalog", headers={"Accept-Encoding": "gzip"})
    assert response.headers["content-encoding"] == "gzip"


def test_a_new_response_format_changes_the_etag(client, athlete, monkeypatch):
    from oritank.api import catalog as catalog_api

    before = client.get("/api/catalog").headers["etag"]
    monkeypatch.setattr(catalog_api, "FORMAT", "next")
    assert client.get("/api/catalog", headers={"If-None-Match": before}).status_code == 200


def test_names_follow_the_athletes_language(client, athlete, db):
    bench = {**BENCH, "name_fr": "Développé couché barre"}
    seed_catalog(db, make_seed(bench, SQUAT, PAUSE, version="fr"))
    db.commit()

    def shown():
        response = client.get("/api/catalog")
        [row] = [e for e in response.json()["exercises"] if e["id"] == BENCH["id"]]
        return row["name"], row["aliases"], response.headers["etag"]

    name, aliases, french_etag = shown()
    assert name == "Développé couché barre"
    assert aliases == ["barbell bench press", "développé couché"]  # still found in English
    client.patch("/api/athlete/settings", json={"language": "en"})
    name, aliases, english_etag = shown()
    assert name == "barbell bench press"
    assert aliases == ["Développé couché barre", "développé couché"]
    assert english_etag != french_etag

    # The Athlete's own name wins in either language.
    client.patch(f"/api/exercises/{BENCH['id']}", json={"name": "Bench"})
    assert shown()[0] == "Bench"
