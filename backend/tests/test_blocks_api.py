"""Supersets, EMOMs and Drop Sets through the logging API (#30)."""

import pytest

from tests.api_helpers import at, new_id
from tests.test_catalog_db import BENCH, SQUAT
from tests.test_workouts_api import a_set, block, workout


@pytest.fixture
def wid(me):
    wid = new_id()
    assert me.put(f"/api/workouts/{wid}", json=workout()).status_code == 200
    return wid


def test_a_superset_is_a_group_of_exercise_blocks(me, wid):
    group, a, b = new_id(), new_id(), new_id()
    assert me.put(f"/api/workout-blocks/{a}", json=block(wid, kind="superset", group_id=group))
    r = me.put(
        f"/api/workout-blocks/{b}",
        json=block(wid, BENCH["id"], position=1, kind="superset", group_id=group),
    )
    assert r.status_code == 200
    assert (r.json()["kind"], r.json()["group_id"], r.json()["emom_minutes"]) == (
        "superset",
        group,
        None,
    )
    me.put(f"/api/workout-sets/{new_id()}", json=a_set(b, BENCH["id"], reps=8, done_at=at(2)))
    blocks = me.get(f"/api/workouts/{wid}").json()["blocks"]
    assert [(x["kind"], x["group_id"]) for x in blocks] == [("superset", group)] * 2
    assert blocks[1]["sets"][0]["exercise_id"] == BENCH["id"]


def test_an_emom_block_carries_its_length(me, wid):
    bid = new_id()
    body = block(wid, kind="emom", group_id=new_id(), emom_minutes=10)
    r = me.put(f"/api/workout-blocks/{bid}", json=body)
    assert r.status_code == 200 and r.json()["emom_minutes"] == 10


@pytest.mark.parametrize(
    "extra",
    [
        {"kind": "superset"},  # no group
        {"kind": "emom", "group_id": "GROUP"},  # no length
        {"kind": "emom", "emom_minutes": 10},  # no group
        {"kind": "emom", "group_id": "GROUP", "emom_minutes": 0},
        {"kind": "emom", "group_id": "GROUP", "emom_minutes": 121},
        {"kind": "superset", "group_id": "GROUP", "emom_minutes": 5},  # length on a Superset
        {"kind": "exercise", "group_id": "GROUP"},  # a lone block has no group
        {"kind": "exercise", "emom_minutes": 5},
        {"kind": "circuit", "group_id": "GROUP"},
    ],
)
def test_block_kinds_are_validated(me, wid, extra):
    if extra.get("group_id") == "GROUP":
        extra = {**extra, "group_id": new_id()}
    r = me.put(f"/api/workout-blocks/{new_id()}", json=block(wid, **extra))
    assert r.status_code == 422


@pytest.fixture
def bid(me, wid):
    bid = new_id()
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid)).status_code == 200
    return bid


def test_a_drop_set_is_one_row_per_step(me, wid, bid):
    steps = [(0, 105, 5), (1, 80, 6), (2, 60, 8)]
    for step, load, reps in steps:
        body = a_set(bid, set_type="drop", drop_step=step, load_kg=load, reps=reps, done_at=at(4))
        assert me.put(f"/api/workout-sets/{new_id()}", json=body).status_code == 200
    sets = me.get(f"/api/workouts/{wid}").json()["blocks"][0]["sets"]
    assert [(s["drop_step"], s["load_kg"]) for s in sets] == [(0, 105), (1, 80), (2, 60)]
    assert {s["set_type"] for s in sets} == {"drop"}


def test_a_plain_set_is_step_zero_and_not_missed(me, bid):
    r = me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid))
    assert (r.json()["drop_step"], r.json()["missed"]) == (0, False)


def test_an_emom_minute_can_be_missed(me, wid):
    eid = new_id()
    body = block(wid, kind="emom", group_id=new_id(), emom_minutes=4)
    me.put(f"/api/workout-blocks/{eid}", json=body)
    r = me.put(f"/api/workout-sets/{new_id()}", json=a_set(eid, missed=True))
    assert r.status_code == 200 and r.json()["missed"] is True


@pytest.mark.parametrize(
    "extra",
    [
        {"drop_step": 1},  # a step on a set that is not a Drop Set
        {"set_type": "drop", "drop_step": -1},
        {"set_type": "drop", "drop_step": 20},
        {"missed": True, "done_at": at(1)},  # missed and done at once
    ],
)
def test_drop_steps_and_missed_are_validated(me, bid, extra):
    r = me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid, **extra))
    assert r.status_code == 422


def test_a_grouped_blocks_sets_are_still_its_exercise(me, wid):
    bid = new_id()
    me.put(f"/api/workout-blocks/{bid}", json=block(wid, kind="superset", group_id=new_id()))
    r = me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid, BENCH["id"]))
    assert r.status_code == 422
    assert me.put(f"/api/workout-sets/{new_id()}", json=a_set(bid, SQUAT["id"])).status_code == 200


def test_another_athletes_grouped_block_is_a_404(me, other, wid):
    bid = new_id()
    emom = block(wid, kind="emom", group_id=new_id(), emom_minutes=6)
    assert me.put(f"/api/workout-blocks/{bid}", json=emom).status_code == 200
    minute = a_set(bid, missed=True)
    assert other.put(f"/api/workout-sets/{new_id()}", json=minute).status_code == 404
    body = block(wid, kind="emom", group_id=new_id(), emom_minutes=6, updated_at=at(9))
    assert other.put(f"/api/workout-blocks/{bid}", json=body).status_code == 404
