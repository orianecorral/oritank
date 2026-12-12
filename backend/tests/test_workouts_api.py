"""Workouts, blocks and sets: per-row PUT upserts, cascading tombstones, nested GET."""

import uuid

import pytest

from oritank.catalog.models import Exercise
from tests.api_helpers import at, custom_exercise, new_id
from tests.test_catalog_db import BENCH, SQUAT


def workout(**extra):
    body = {"started_at": at(0), "updated_at": at(0)}
    body.update(extra)
    return body


def block(workout_id, exercise_id=SQUAT["id"], **extra):
    body = {"workout_id": workout_id, "position": 0, "exercise_id": exercise_id}
    body.update(updated_at=at(0))
    body.update(extra)
    return body


def a_set(block_id, exercise_id=SQUAT["id"], **extra):
    body = {"block_id": block_id, "exercise_id": exercise_id, "position": 0, "updated_at": at(0)}
    body.update(extra)
    return body


@pytest.fixture
def logged(me):
    """One Workout with one squat block holding a bilateral set and a left/right pair."""
    wid, bid = new_id(), new_id()
    assert me.put(f"/api/workouts/{wid}", json=workout()).status_code == 200
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid)).status_code == 200
    ids = [new_id(), new_id(), new_id()]
    rows = [
        a_set(bid, load_kg=100, reps=5, rpe=8, done_at=at(3)),
        a_set(bid, position=1, side="right", reps=6),
        a_set(bid, position=1, side="left", reps=7),
    ]
    for sid, body in zip(ids, rows, strict=True):
        assert me.put(f"/api/workout-sets/{sid}", json=body).status_code == 200
    return {"workout": wid, "block": bid, "sets": ids}


def test_the_logging_routes_need_a_session(client):
    assert client.get("/api/workouts").status_code == 401
    assert client.get(f"/api/workouts/{new_id()}").status_code == 401
    assert client.put(f"/api/workout-sets/{new_id()}", json={}).status_code == 401


def test_a_workout_reads_back_nested(me, logged):
    body = me.get(f"/api/workouts/{logged['workout']}").json()
    assert body["id"] == logged["workout"]
    assert body["finished_at"] is None and body["note"] is None
    [blk] = body["blocks"]
    assert (blk["id"], blk["kind"], blk["per_side"]) == (logged["block"], "exercise", False)
    sets = blk["sets"]
    assert [(s["position"], s["side"], s["reps"]) for s in sets] == [
        (0, None, 5),
        (1, "left", 7),
        (1, "right", 6),
    ]
    first = sets[0]
    assert (first["load_kg"], first["rpe"], first["set_type"]) == (100, 8, "working")
    assert first["done_at"].startswith("2026-03-02T18:03")
    assert first["uncounted"] is False and first["bodyweight_kg"] is None


def test_workouts_list_newest_first(me):
    old, new = new_id(), new_id()
    me.put(f"/api/workouts/{old}", json=workout(started_at=at(0)))
    me.put(f"/api/workouts/{new}", json=workout(started_at=at(60)))
    assert [w["id"] for w in me.get("/api/workouts").json()] == [new, old]
    assert [w["id"] for w in me.get("/api/workouts?limit=1").json()] == [new]
    assert me.get("/api/workouts?limit=0").status_code == 422


def test_puts_are_idempotent_and_the_latest_edit_wins(me, logged):
    wid, bid, (sid, *_) = logged["workout"], logged["block"], logged["sets"]
    finished = me.put(f"/api/workouts/{wid}", json=workout(finished_at=at(50), updated_at=at(50)))
    assert finished.json()["finished_at"].startswith("2026-03-02T18:50")
    stale = me.put(f"/api/workouts/{wid}", json=workout(note="old", updated_at=at(10)))
    assert stale.json()["note"] is None

    edit = a_set(bid, load_kg=102.5, reps=4, uncounted=True, updated_at=at(20))
    assert me.put(f"/api/workout-sets/{sid}", json=edit).json()["load_kg"] == 102.5
    older = a_set(bid, load_kg=1, updated_at=at(5))
    assert me.put(f"/api/workout-sets/{sid}", json=older).json()["load_kg"] == 102.5
    assert me.put(f"/api/workout-sets/{sid}", json=edit).json()["uncounted"] is True

    moved = block(wid, position=3, per_side=True, updated_at=at(30))
    assert me.put(f"/api/workout-blocks/{bid}", json=moved).json()["per_side"] is True


def test_deleting_a_set_sticks(me, logged):
    wid, sid = logged["workout"], logged["sets"][0]
    assert me.delete(f"/api/workout-sets/{sid}").status_code == 204
    assert me.delete(f"/api/workout-sets/{sid}").status_code == 204
    again = me.put(f"/api/workout-sets/{sid}", json=a_set(logged["block"], updated_at=at(99)))
    assert again.status_code == 404
    [blk] = me.get(f"/api/workouts/{wid}").json()["blocks"]
    assert len(blk["sets"]) == 2


def test_deleting_a_block_tombstones_its_sets(me, logged):
    wid, bid = logged["workout"], logged["block"]
    assert me.delete(f"/api/workout-blocks/{bid}").status_code == 204
    assert me.get(f"/api/workouts/{wid}").json()["blocks"] == []
    for sid in logged["sets"]:
        assert (
            me.put(f"/api/workout-sets/{sid}", json=a_set(bid, updated_at=at(99))).status_code
            == 404
        )
    assert me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid)).status_code == 404
    assert me.delete(f"/api/workout-blocks/{bid}").status_code == 204


def test_deleting_a_workout_tombstones_blocks_and_sets(me, logged):
    wid, bid = logged["workout"], logged["block"]
    assert me.delete(f"/api/workouts/{wid}").status_code == 204
    assert me.get("/api/workouts").json() == []
    assert me.get(f"/api/workouts/{wid}").status_code == 404
    assert me.put(f"/api/workouts/{wid}", json=workout(updated_at=at(99))).status_code == 404
    assert (
        me.put(f"/api/workout-blocks/{bid}", json=block(wid, updated_at=at(99))).status_code == 404
    )
    assert me.put(f"/api/workout-blocks/{new_id()}", json=block(wid)).status_code == 404
    sid = logged["sets"][1]
    assert me.put(f"/api/workout-sets/{sid}", json=a_set(bid, updated_at=at(99))).status_code == 404
    assert me.delete(f"/api/workouts/{wid}").status_code == 204
    assert me.delete(f"/api/workouts/{new_id()}").status_code == 404


def test_a_set_must_match_its_blocks_exercise(me, logged):
    body = a_set(logged["block"], exercise_id=BENCH["id"])
    response = me.put(f"/api/workout-sets/{new_id()}", json=body)
    assert response.status_code == 422


def test_invisible_exercises_are_a_404(me, other, db, logged):
    wid = logged["workout"]
    theirs = custom_exercise(db, other.athlete, "Their move")
    assert me.put(f"/api/workout-blocks/{new_id()}", json=block(wid, theirs)).status_code == 404
    assert me.put(f"/api/workout-blocks/{new_id()}", json=block(wid, new_id())).status_code == 404
    body = a_set(logged["block"], exercise_id=theirs)
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).status_code == 404


def test_own_custom_exercises_can_be_logged(me, db):
    mine = custom_exercise(db, me.athlete)
    wid, bid = new_id(), new_id()
    me.put(f"/api/workouts/{wid}", json=workout())
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid, mine)).status_code == 200
    assert me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid, mine, reps=8)).status_code == 200


@pytest.mark.parametrize(
    "bad",
    [
        {"rpe": 5.5},
        {"rpe": 10.5},
        {"rpe": 8.25},
        {"set_type": "cluster"},  # "drop" is a set type since #30
        {"side": "both"},
        {"reps": -1},
        {"reps": 1000},
        {"load_kg": -2.5},
        {"load_kg": 1000.5},
        {"duration_s": -1},
        {"bodyweight_kg": 0},
        {"position": -1},
        {"done_at": "2026-03-02T18:00:00"},
        {"surprise": True},
    ],
)
def test_sets_are_validated(me, logged, bad):
    body = a_set(logged["block"], **bad)
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).status_code == 422


@pytest.mark.parametrize("rpe", [6, 6.5, 7.5, 10])
def test_rpe_takes_half_steps_from_6_to_10(me, logged, rpe):
    body = a_set(logged["block"], rpe=rpe)
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).json()["rpe"] == rpe


@pytest.mark.parametrize(
    "bad",
    [
        {"finished_at": at(-5)},
        {"note": "x" * 2001},
        {"started_at": "yesterday"},
    ],
)
def test_workouts_are_validated(me, bad):
    assert me.put(f"/api/workouts/{new_id()}", json=workout(**bad)).status_code == 422


def test_blocks_are_validated(me, logged):
    wid = logged["workout"]
    for bad in ({"kind": "superset"}, {"position": 10_000}):
        assert me.put(f"/api/workout-blocks/{new_id()}", json=block(wid, **bad)).status_code == 422


def test_another_athletes_rows_are_404_everywhere(me, other, logged):
    wid, bid, sid = logged["workout"], logged["block"], logged["sets"][0]
    later = at(99)
    # Reading or overwriting their rows.
    assert other.get(f"/api/workouts/{wid}").status_code == 404
    assert other.get("/api/workouts").json() == []
    assert other.put(f"/api/workouts/{wid}", json=workout(updated_at=later)).status_code == 404
    assert (
        other.put(f"/api/workout-blocks/{bid}", json=block(wid, updated_at=later)).status_code
        == 404
    )
    assert (
        other.put(f"/api/workout-sets/{sid}", json=a_set(bid, updated_at=later)).status_code == 404
    )
    # Hanging new rows under their parents.
    assert other.put(f"/api/workout-blocks/{new_id()}", json=block(wid)).status_code == 404
    assert other.put(f"/api/workout-sets/{new_id()}", json=a_set(bid)).status_code == 404
    # Deleting their rows.
    assert other.delete(f"/api/workout-sets/{sid}").status_code == 404
    assert other.delete(f"/api/workout-blocks/{bid}").status_code == 404
    assert other.delete(f"/api/workouts/{wid}").status_code == 404
    # Nothing of theirs changed.
    [blk] = me.get(f"/api/workouts/{wid}").json()["blocks"]
    assert len(blk["sets"]) == 3 and blk["sets"][0]["load_kg"] == 100
    # Their own block under my workout id never mixes in either: ownership of every parent.
    own = new_id()
    other.put(f"/api/workouts/{own}", json=workout())
    their_block = new_id()
    other.put(f"/api/workout-blocks/{their_block}", json=block(own))
    assert me.put(f"/api/workout-sets/{new_id()}", json=a_set(their_block)).status_code == 404


def test_a_hidden_catalog_exercise_cannot_be_logged(me, db, logged):
    db.get(Exercise, uuid.UUID(BENCH["id"])).hidden = True
    db.commit()
    body = block(logged["workout"], BENCH["id"])
    assert me.put(f"/api/workout-blocks/{new_id()}", json=body).status_code == 404


def test_ids_never_cross_tables_or_athletes_on_create(me, other, logged):
    """Creating a row with an id another Athlete already uses is a 404, not a takeover."""
    sid = logged["sets"][0]
    theirs = new_id()
    other.put(f"/api/workouts/{theirs}", json=workout())
    their_block = new_id()
    assert other.put(f"/api/workout-blocks/{their_block}", json=block(theirs)).status_code == 200
    assert other.put(f"/api/workout-sets/{sid}", json=a_set(their_block)).status_code == 404


# --- #27's merge redirect: writes store the kept Exercise --------------------------------


def make_duplicate(me) -> str:
    """An own Exercise the Athlete will merge into the shared Squat."""
    created = me.post("/api/exercises", json={"name": "Squat barre basse"})
    assert created.status_code == 201
    return created.json()["id"]


def merge_into_squat(me, duplicate: str) -> None:
    merged = me.post(f"/api/exercises/{duplicate}/merge", json={"into_id": SQUAT["id"]})
    assert merged.status_code == 200


def test_blocks_and_sets_logged_after_a_merge_store_the_kept_exercise(me):
    dup = make_duplicate(me)
    merge_into_squat(me, dup)
    wid, bid, sid = new_id(), new_id(), new_id()
    me.put(f"/api/workouts/{wid}", json=workout())
    blk = me.put(f"/api/workout-blocks/{bid}", json=block(wid, exercise_id=dup))
    assert blk.status_code == 200 and blk.json()["exercise_id"] == SQUAT["id"]
    one = me.put(f"/api/workout-sets/{sid}", json=a_set(bid, exercise_id=dup, reps=5))
    assert one.status_code == 200 and one.json()["exercise_id"] == SQUAT["id"]


def test_a_set_queued_offline_under_the_old_id_joins_its_pre_merge_block(me):
    dup = make_duplicate(me)
    wid, bid = new_id(), new_id()
    me.put(f"/api/workouts/{wid}", json=workout())
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid, exercise_id=dup)).status_code == 200
    merge_into_squat(me, dup)
    late = me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid, exercise_id=dup, reps=3))
    assert late.status_code == 200 and late.json()["exercise_id"] == SQUAT["id"]
    # a set naming a different Exercise than its block is still refused
    wrong = me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid, exercise_id=BENCH["id"]))
    assert wrong.status_code == 422
