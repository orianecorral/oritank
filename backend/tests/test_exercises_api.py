"""/api/exercises: overrides, custom Exercises, Merge into…, the matcher and Aliases."""

import uuid

import pytest
from fastapi.testclient import TestClient

from oritank import accounts
from oritank.catalog.seeding import seed_catalog
from tests.test_catalog_db import BENCH, PAUSE, SQUAT, make_seed

PASSWORD = "correct horse battery"
SQUAT_ID, PAUSE_ID, BENCH_ID = SQUAT["id"], PAUSE["id"], BENCH["id"]


def sign_in(app, db, email) -> TestClient:
    accounts.create_account(db, email, PASSWORD)
    db.commit()
    c = TestClient(app, base_url="https://testserver")
    assert c.post("/api/auth/login", json={"email": email, "password": PASSWORD}).status_code == 204
    return c


@pytest.fixture
def me(app, db) -> TestClient:
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    db.commit()
    return sign_in(app, db, "me@example.com")


@pytest.fixture
def other(app, db, me) -> TestClient:
    return sign_in(app, db, "other@example.com")


def catalog(c):
    return {e["id"]: e for e in c.get("/api/catalog").json()["exercises"]}


def new(c, **body):
    response = c.post("/api/exercises", json=body)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("post", "/api/exercises"),
        ("patch", f"/api/exercises/{SQUAT_ID}"),
        ("post", f"/api/exercises/{SQUAT_ID}/merge"),
        ("post", "/api/exercises/match"),
        ("post", "/api/exercises/aliases"),
    ],
)
def test_every_route_needs_a_session(client, method, path):
    assert getattr(client, method)(path, json={}).status_code == 401


def test_create_a_custom_exercise(me):
    body = new(me, name="Tractions australiennes")
    assert body["custom"] is True and body["name"] == "Tractions australiennes"
    assert (body["load_kind"], body["load_step"], body["tags"]) == ("external", 2.5, [])
    assert catalog(me)[body["id"]]["name"] == "Tractions australiennes"


def test_create_a_variation(me):
    body = new(me, name="Squat tempo", parent_id=SQUAT_ID, unilateral=True)
    assert body["parent_id"] == SQUAT_ID
    assert body["tags"] == ["Lower"] and body["unilateral"] is True
    assert body["inherits"] == ["load_kind", "load_step", "tags", "media"]


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": "ok", "load_kind": "magic"},
        {"name": "ok", "load_step": -2},
        {"name": "ok", "colour": "red"},
        {"name": "ok", "parent_id": "nope"},
    ],
)
def test_invalid_creations_are_422(me, body):
    assert me.post("/api/exercises", json=body).status_code == 422


def test_renaming_a_shared_exercise_affects_only_this_athlete(me, other):
    """Acceptance 1."""
    response = me.patch(f"/api/exercises/{SQUAT_ID}", json={"name": "Squat barre"})
    assert response.status_code == 200
    assert response.json()["name"] == "Squat barre"
    assert response.json()["overridden"] == ["name"]
    assert "Squat" in response.json()["aliases"]  # the shared name still searches
    assert catalog(me)[SQUAT_ID]["name"] == "Squat barre"
    theirs = catalog(other)[SQUAT_ID]
    assert theirs["name"] == "Squat" and theirs["overridden"] == []
    assert "Squat barre" not in theirs["aliases"]


def test_null_resets_an_override(me):
    me.patch(f"/api/exercises/{SQUAT_ID}", json={"load_step": 1.25, "tags": ["Legs"]})
    body = me.patch(f"/api/exercises/{SQUAT_ID}", json={"tags": None}).json()
    assert (body["load_step"], body["tags"], body["overridden"]) == (1.25, ["Lower"], ["load_step"])


def test_invalid_edits_are_422(me):
    own = new(me, name="Rowing")["id"]
    assert me.patch(f"/api/exercises/{own}", json={"name": None}).status_code == 422
    assert me.patch(f"/api/exercises/{own}", json={"load_kind": "x"}).status_code == 422
    assert me.patch(f"/api/exercises/{own}", json={"parent_id": SQUAT_ID}).status_code == 422


def test_unknown_exercises_are_404(me):
    missing = str(uuid.uuid4())
    assert me.patch(f"/api/exercises/{missing}", json={"name": "x"}).status_code == 404
    assert me.post(f"/api/exercises/{missing}/merge", json={"into_id": SQUAT_ID}).status_code == 404
    alias = {"exercise_id": missing, "alias": "x"}
    assert me.post("/api/exercises/aliases", json=alias).status_code == 404


def test_another_athletes_exercise_is_404_everywhere(me, other):
    """Cross-athlete: custom Exercises, overrides, merges and Aliases stay private."""
    theirs = new(other, name="Leur exercice")["id"]
    other.patch(f"/api/exercises/{SQUAT_ID}", json={"name": "Leur squat"})
    other.post(f"/api/exercises/{PAUSE_ID}/merge", json={"into_id": SQUAT_ID})
    other.post("/api/exercises/aliases", json={"exercise_id": BENCH_ID, "alias": "dc"})

    assert me.patch(f"/api/exercises/{theirs}", json={"name": "Mine"}).status_code == 404
    assert me.post(f"/api/exercises/{theirs}/merge", json={"into_id": SQUAT_ID}).status_code == 404
    assert me.post(f"/api/exercises/{SQUAT_ID}/merge", json={"into_id": theirs}).status_code == 404
    assert me.post("/api/exercises", json={"name": "x", "parent_id": theirs}).status_code == 404
    alias = {"exercise_id": theirs, "alias": "x"}
    assert me.post("/api/exercises/aliases", json=alias).status_code == 404

    mine = catalog(me)
    assert theirs not in mine
    assert mine[SQUAT_ID]["name"] == "Squat"
    assert PAUSE_ID in mine  # their merge is theirs
    assert mine[BENCH_ID]["aliases"] == ["développé couché"]
    [result] = me.post("/api/exercises/match", json={"names": ["leur exercice"]}).json()["results"]
    assert result["exact"] is None
    assert all(c["exercise_id"] != theirs for c in result["candidates"])
    # and nothing of mine changed theirs
    assert catalog(other)[theirs]["name"] == "Leur exercice"


def test_merge_into(me):
    own = new(me, name="Squat barre basse")["id"]
    response = me.post(f"/api/exercises/{own}/merge", json={"into_id": SQUAT_ID})
    assert response.status_code == 200
    assert response.json()["id"] == SQUAT_ID
    assert "Squat barre basse" in response.json()["aliases"]
    mine = catalog(me)
    assert own not in mine
    # the phone's "last time" hint follows merges through the kept Exercise's merged_ids
    assert mine[SQUAT_ID]["merged_ids"] == [own]
    assert mine[BENCH_ID]["merged_ids"] == []
    assert me.post(f"/api/exercises/{own}/merge", json={"into_id": BENCH_ID}).status_code == 404
    selfie = me.post(f"/api/exercises/{BENCH_ID}/merge", json={"into_id": BENCH_ID})
    assert selfie.status_code == 422


def test_match(me):
    me.post("/api/exercises/aliases", json={"exercise_id": BENCH_ID, "alias": "DC"})
    response = me.post(
        "/api/exercises/match", json={"names": ["Squats (pause 2s)", "dc", "Pause squatt"]}
    )
    assert response.status_code == 200
    exact, alias, close = response.json()["results"]
    assert exact == {
        "name": "Squats (pause 2s)",
        "exact": {"exercise_id": SQUAT_ID, "name": "Squat", "score": 1.0},
        "candidates": [],
    }
    assert alias["exact"]["exercise_id"] == BENCH_ID
    assert close["exact"] is None
    assert close["candidates"][0]["exercise_id"] == PAUSE_ID
    assert close["candidates"][0]["score"] < 1


def test_match_sees_renames_custom_exercises_and_merges(me):
    me.patch(f"/api/exercises/{BENCH_ID}", json={"name": "Développé couché barre"})
    own = new(me, name="Muscle-up strict")["id"]
    me.post(f"/api/exercises/{PAUSE_ID}/merge", json={"into_id": SQUAT_ID})
    names = ["developpe couche barre", "barbell bench press", "muscle ups strict", "pause squat"]
    results = me.post("/api/exercises/match", json={"names": names}).json()["results"]
    assert [r["exact"]["exercise_id"] for r in results] == [BENCH_ID, BENCH_ID, own, SQUAT_ID]


def test_too_many_names_are_refused(me):
    names = ["x"] * 501
    assert me.post("/api/exercises/match", json={"names": names}).status_code == 422


def test_confirming_a_spelling_makes_the_next_match_exact(me):
    names = {"names": ["Squatt pause"]}
    [before] = me.post("/api/exercises/match", json=names).json()["results"]
    assert before["exact"] is None
    response = me.post(
        "/api/exercises/aliases", json={"exercise_id": PAUSE_ID, "alias": "Squatt pause"}
    )
    assert response.status_code == 201
    assert response.json() == {"exercise_id": PAUSE_ID, "alias": "Squatt pause"}
    [after] = me.post("/api/exercises/match", json=names).json()["results"]
    assert after["exact"]["exercise_id"] == PAUSE_ID
    bad = me.post("/api/exercises/aliases", json={"exercise_id": PAUSE_ID, "alias": "  "})
    assert bad.status_code == 422


@pytest.mark.parametrize(
    "change",
    [
        lambda c: c.patch(f"/api/exercises/{SQUAT_ID}", json={"load_step": 5}),
        lambda c: c.post(f"/api/exercises/{PAUSE_ID}/merge", json={"into_id": SQUAT_ID}),
        lambda c: c.post("/api/exercises/aliases", json={"exercise_id": SQUAT_ID, "alias": "sq"}),
    ],
)
def test_personal_changes_change_the_catalog_etag(me, other, change):
    mine, theirs = me.get("/api/catalog").headers["etag"], other.get("/api/catalog").headers["etag"]
    assert change(me).status_code in (200, 201)
    assert me.get("/api/catalog", headers={"If-None-Match": mine}).status_code == 200
    assert other.get("/api/catalog", headers={"If-None-Match": theirs}).status_code == 304


def test_re_pointing_an_alias_changes_the_etag(me):
    me.post("/api/exercises/aliases", json={"exercise_id": SQUAT_ID, "alias": "sq"})
    etag = me.get("/api/catalog").headers["etag"]
    me.post("/api/exercises/aliases", json={"exercise_id": BENCH_ID, "alias": "sq"})
    assert me.get("/api/catalog", headers={"If-None-Match": etag}).status_code == 200
