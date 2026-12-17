"""Competitions (#39): a Workout with a ruleset, and its Attempts judged Good Lift or No Lift.

Every value below is invented.
"""

import pytest

from tests.api_helpers import at, new_id
from tests.test_catalog_db import SQUAT
from tests.test_programs_api import program
from tests.test_workouts_api import a_set, block, workout


def competition(**extra):
    body = workout(
        ruleset="fnsl",
        competition_name="Open de test",
        competition_date="2026-05-09",
        weigh_in_kg=81.5,
    )
    body.update(extra)
    return body


def attempt(block_id, **extra):
    return a_set(block_id, **{"set_type": "attempt", "reps": 1, "load_kg": 150, **extra})


@pytest.fixture
def meet(me):
    wid, bid = new_id(), new_id()
    assert me.put(f"/api/workouts/{wid}", json=competition()).status_code == 200
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid)).status_code == 200
    return {"workout": wid, "block": bid}


def test_a_competition_reads_back(me, meet):
    body = me.get(f"/api/workouts/{meet['workout']}").json()
    assert body["ruleset"] == "fnsl"
    assert body["competition_name"] == "Open de test"
    assert body["competition_date"] == "2026-05-09"
    assert body["weigh_in_kg"] == 81.5
    assert body["program_id"] is None
    [listed] = me.get("/api/workouts").json()
    assert listed["ruleset"] == "fnsl"


def test_a_training_workout_has_no_competition_fields(me):
    wid = new_id()
    body = me.put(f"/api/workouts/{wid}", json=workout()).json()
    assert body["ruleset"] is None and body["competition_name"] is None
    assert body["competition_date"] is None and body["weigh_in_kg"] is None


@pytest.mark.parametrize(
    "extra",
    [
        {"ruleset": "ipf"},  # not a known federation
        {"competition_name": None},  # the four go together
        {"competition_date": None},
        {"weigh_in_kg": None},
        {"weigh_in_kg": 0},
        {"weigh_in_kg": 501},
        {"competition_name": "x" * 121},
        {"competition_name": "   "},
    ],
)
def test_competition_validation(me, extra):
    assert me.put(f"/api/workouts/{new_id()}", json=competition(**extra)).status_code == 422


@pytest.mark.parametrize(
    "extra",
    [{"competition_name": "Open"}, {"weigh_in_kg": 80}, {"competition_date": "2026-05-09"}],
)
def test_competition_fields_need_a_ruleset(me, extra):
    assert me.put(f"/api/workouts/{new_id()}", json=workout(**extra)).status_code == 422


def test_a_competition_links_the_athletes_own_program(me, other):
    mine, theirs = new_id(), new_id()
    assert me.put(f"/api/programs/{mine}", json=program()).status_code == 200
    assert other.put(f"/api/programs/{theirs}", json=program()).status_code == 200
    wid = new_id()
    response = me.put(f"/api/workouts/{wid}", json=competition(program_id=mine))
    assert response.status_code == 200 and response.json()["program_id"] == mine
    # Another Athlete's Program, or none at all, is a 404, never a link.
    for target in (theirs, new_id()):
        body = competition(program_id=target)
        assert me.put(f"/api/workouts/{new_id()}", json=body).status_code == 404
    # A Program deleted on another device still accepts the queued Competition.
    assert me.delete(f"/api/programs/{mine}").status_code == 204
    later = competition(program_id=mine, updated_at=at(1))
    assert me.put(f"/api/workouts/{wid}", json=later).status_code == 200


def test_a_training_workout_links_no_program(me):
    pid = new_id()
    assert me.put(f"/api/programs/{pid}", json=program()).status_code == 200
    assert me.put(f"/api/workouts/{new_id()}", json=workout(program_id=pid)).status_code == 422


def test_attempts_are_judged(me, meet):
    ids = [new_id() for _ in range(3)]
    results = ["good", "no", None]
    for position, (sid, result) in enumerate(zip(ids, results, strict=True)):
        body = attempt(meet["block"], position=position, attempt_result=result, done_at=at(5))
        body["bodyweight_kg"] = 81.5
        assert me.put(f"/api/workout-sets/{sid}", json=body).status_code == 200
    [blk] = me.get(f"/api/workouts/{meet['workout']}").json()["blocks"]
    assert [(s["set_type"], s["position"], s["attempt_result"]) for s in blk["sets"]] == [
        ("attempt", 0, "good"),
        ("attempt", 1, "no"),
        ("attempt", 2, None),
    ]


def test_a_judgement_changes_with_the_latest_edit(me, meet):
    sid = new_id()
    assert me.put(f"/api/workout-sets/{sid}", json=attempt(meet["block"])).status_code == 200
    later = attempt(meet["block"], attempt_result="no", updated_at=at(2))
    assert me.put(f"/api/workout-sets/{sid}", json=later).json()["attempt_result"] == "no"
    older = attempt(meet["block"], attempt_result="good", updated_at=at(1))
    assert me.put(f"/api/workout-sets/{sid}", json=older).json()["attempt_result"] == "no"


@pytest.mark.parametrize(
    "extra",
    [
        {"position": 3},  # 1st, 2nd or 3rd only
        {"side": "left"},  # an Attempt is never one side of a pair
        {"reps": 2},  # an Attempt is one rep
        {"missed": True},  # nor an EMOM minute
        {"drop_step": 1},  # nor a Drop Set step
        {"attempt_result": "maybe"},
    ],
)
def test_attempt_validation(me, meet, extra):
    body = attempt(meet["block"], **extra)
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).status_code == 422


def test_only_an_attempt_is_judged(me, meet):
    body = a_set(meet["block"], attempt_result="good", load_kg=100, reps=1)
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).status_code == 422


def test_attempts_belong_to_a_competition(me):
    wid, bid = new_id(), new_id()
    assert me.put(f"/api/workouts/{wid}", json=workout()).status_code == 200
    assert me.put(f"/api/workout-blocks/{bid}", json=block(wid)).status_code == 200
    assert me.put(f"/api/workout-sets/{new_id()}", json=attempt(bid)).status_code == 422


def test_attempts_sit_in_a_lone_exercise_block(me, meet):
    bid = new_id()
    grouped = block(meet["workout"], kind="superset", group_id=new_id(), position=1)
    assert me.put(f"/api/workout-blocks/{bid}", json=grouped).status_code == 200
    assert me.put(f"/api/workout-sets/{new_id()}", json=attempt(bid)).status_code == 422


def test_training_sets_still_log_in_a_competition(me, meet):
    # A warm-up in the warm-up room may be logged next to the Attempts.
    body = a_set(meet["block"], set_type="warmup", load_kg=60, reps=3)
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).status_code == 200


def test_another_athletes_competition_is_a_404(me, other, meet):
    wid = meet["workout"]
    assert other.get(f"/api/workouts/{wid}").status_code == 404
    assert other.put(f"/api/workouts/{wid}", json=competition(updated_at=at(9))).status_code == 404
    sneaky = attempt(meet["block"])
    assert other.put(f"/api/workout-sets/{new_id()}", json=sneaky).status_code == 404
    assert other.delete(f"/api/workouts/{wid}").status_code == 404
    assert me.get(f"/api/workouts/{wid}").json()["competition_name"] == "Open de test"


def test_attempts_of_a_squat_store_the_kept_exercise(me, meet):
    body = attempt(meet["block"], exercise_id=SQUAT["id"])
    assert me.put(f"/api/workout-sets/{new_id()}", json=body).json()["exercise_id"] == SQUAT["id"]
