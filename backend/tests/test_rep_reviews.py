"""Rep reviews: measured on the phone, synced, private, gone with their set. Invented numbers."""

import uuid

import pytest

from oritank.videos.models import RepReview
from tests.api_helpers import at, new_id
from tests.test_catalog_db import SQUAT

REP = {
    "at_s": 2.0,
    "lasts_s": 2.4,
    "up_s": 1.1,
    "down_s": 0.8,
    "range": 1,
    "hip_deg": None,
    "line_deg": 170,
}


def body(set_id, **extra):
    return {"set_id": set_id, "movement": "dip", "reps": [REP], "updated_at": at(0), **extra}


def rows(client):
    return client.get("/api/sync/changes").json()["changes"]["rep_reviews"]


@pytest.fixture
def a_set(me):
    wid, bid, sid = new_id(), new_id(), new_id()
    workout = {"started_at": at(0), "updated_at": at(0)}
    assert me.put(f"/api/workouts/{wid}", json=workout).is_success
    row = {"exercise_id": SQUAT["id"], "position": 0, "updated_at": at(0)}
    assert me.put(f"/api/workout-blocks/{bid}", json={"workout_id": wid, **row}).is_success
    assert me.put(f"/api/workout-sets/{sid}", json={"block_id": bid, **row}).is_success
    return {"workouts": wid, "workout_blocks": bid, "workout_sets": sid}


def test_a_review_is_synced_replaced_and_private(me, other, a_set):
    sid, rid = a_set["workout_sets"], new_id()
    url = f"/api/rep-reviews/{rid}"
    assert me.put(url, json=body(sid)).json()["reps"] == [REP]
    two = [REP, {**REP, "at_s": 5, "range": 0.9}]
    assert me.put(url, json=body(sid, reps=two, updated_at=at(1))).is_success
    [row] = rows(me)
    assert [r["range"] for r in row["reps"]] == [1, 0.9]
    assert rows(other) == []
    assert other.put(url, json=body(sid, updated_at=at(9))).status_code == 404
    assert other.put(f"/api/rep-reviews/{new_id()}", json=body(sid)).status_code == 404
    assert other.delete(url).status_code == 404
    assert me.delete(url).status_code == 204
    assert rows(me) == []


@pytest.mark.parametrize("table", ["workouts", "workout_blocks", "workout_sets"])
def test_it_goes_with_its_set(me, db, a_set, table):
    rid = new_id()
    assert me.put(f"/api/rep-reviews/{rid}", json=body(a_set["workout_sets"])).is_success
    assert me.delete(f"/api/{table.replace('_', '-')}/{a_set[table]}").status_code == 204
    db.expire_all()
    assert db.get(RepReview, uuid.UUID(rid)).deleted_at is not None
    assert rows(me) == []


@pytest.mark.parametrize(
    "extra",
    [
        {"movement": "bench"},
        {"reps": []},
        {"reps": [{**REP, "range": 1.2}]},
        {"reps": [{**REP, "hip_deg": 181}]},
        {"reps": [{**REP, "verdict": "good"}]},
    ],
)
def test_reviews_are_checked(me, a_set, extra):
    url = f"/api/rep-reviews/{new_id()}"
    assert me.put(url, json=body(a_set["workout_sets"], **extra)).status_code == 422
