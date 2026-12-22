"""Notes on a block and a set, tags, and the Cues pinned to an Exercise."""

import io

import pytest
from openpyxl import load_workbook

from tests.api_helpers import at, new_id
from tests.test_catalog_db import SQUAT
from tests.test_workouts_api import a_set, block, workout


@pytest.fixture
def wid(me):
    wid = new_id()
    body = workout(note="Bonne séance")
    assert me.put(f"/api/workouts/{wid}", json=body).status_code == 200
    return wid


@pytest.fixture
def bid(me, wid):
    bid = new_id()
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid)).status_code == 200
    return bid


def cue(text="Rack 14", **extra):
    return {"exercise_id": SQUAT["id"], "text": text, "updated_at": at(0), **extra}


def test_a_block_and_a_set_keep_their_notes(me, wid, bid):
    body = block(wid, note="Genoux dehors", tags=["pain", "technique"], updated_at=at(5))
    r = me.put(f"/api/workout-blocks/{bid}", json=body)
    assert (r.json()["note"], r.json()["tags"]) == ("Genoux dehors", ["pain", "technique"])
    sid = new_id()
    r = me.put(f"/api/workout-sets/{sid}", json=a_set(bid, note="Trop vite"))
    assert r.json()["note"] == "Trop vite"
    detail = me.get(f"/api/workouts/{wid}").json()["blocks"][0]
    assert (detail["note"], detail["sets"][0]["note"]) == ("Genoux dehors", "Trop vite")


def test_an_app_from_before_notes_never_erases_them(me, wid, bid):
    me.put(f"/api/workout-blocks/{bid}", json=block(wid, note="A", tags=["hard"], updated_at=at(5)))
    sid = new_id()
    me.put(f"/api/workout-sets/{sid}", json=a_set(bid, note="B", updated_at=at(5)))
    r = me.put(f"/api/workout-blocks/{bid}", json=block(wid, per_side=True, updated_at=at(9)))
    assert (r.json()["per_side"], r.json()["note"], r.json()["tags"]) == (True, "A", ["hard"])
    r = me.put(f"/api/workout-sets/{sid}", json=a_set(bid, reps=3, updated_at=at(9)))
    assert (r.json()["reps"], r.json()["note"]) == (3, "B")
    # Sent empty on purpose, a note is cleared.
    r = me.put(f"/api/workout-blocks/{bid}", json=block(wid, note=None, tags=[], updated_at=at(12)))
    assert (r.json()["note"], r.json()["tags"]) == (None, [])


def test_notes_and_tags_are_bounded(me, wid):
    for extra in ({"note": "x" * 2001}, {"tags": ["x" * 25]}, {"tags": ["a"] * 13}):
        r = me.put(f"/api/workout-blocks/{new_id()}", json=block(wid, **extra))
        assert r.status_code == 422


def test_cues_are_several_per_exercise_and_private(me, other):
    first, second = new_id(), new_id()
    assert me.put(f"/api/exercise-notes/{first}", json=cue()).status_code == 200
    assert me.put(f"/api/exercise-notes/{second}", json=cue("Prise large")).status_code == 200
    r = other.put(f"/api/exercise-notes/{first}", json=cue("x", updated_at=at(9)))
    assert r.status_code == 404
    assert other.delete(f"/api/exercise-notes/{first}").status_code == 404
    assert other.get("/api/sync/changes").json()["changes"]["exercise_notes"] == []
    assert me.delete(f"/api/exercise-notes/{first}").status_code == 204
    rows = me.get("/api/sync/changes").json()["changes"]["exercise_notes"]
    assert [r["text"] for r in rows] == ["Prise large"]
    assert me.put(f"/api/exercise-notes/{new_id()}", json=cue("")).status_code == 422


def test_the_export_lists_every_note(me, wid, bid):
    me.put(
        f"/api/workout-blocks/{bid}", json=block(wid, note="=1+1", tags=["pain"], updated_at=at(5))
    )
    for position, side, note in ((0, "left", None), (0, "right", "Tremble"), (1, None, "Lourd")):
        body = a_set(bid, position=position, side=side, note=note)
        assert me.put(f"/api/workout-sets/{new_id()}", json=body).is_success
    me.put(f"/api/exercise-notes/{new_id()}", json=cue())
    wb = load_workbook(io.BytesIO(me.get("/api/exports/training").content))
    rows = [[c.value for c in row] for row in wb["Notes"].iter_rows(min_row=2)]
    assert [r[1:5] for r in rows] == [
        [None, "séance", None, "Bonne séance"],
        ["Squat", "exercice", "douleur", "=1+1"],
        ["Squat", "série 1 (droite)", None, "Tremble"],
        ["Squat", "série 2", None, "Lourd"],
        ["Squat", "repère épinglé", None, "Rack 14"],
    ]
    assert wb["Notes"]["E3"].data_type == "s"
