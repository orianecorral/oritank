"""Programs: per-row PUT upserts, cascading tombstones, nested GET, one active Program.

Every value below is invented.
"""

import json

import pytest

from tests.api_helpers import at, custom_exercise, new_id
from tests.test_catalog_db import BENCH, PAUSE, SQUAT


def program(**extra):
    body = {"name": "Bloc force", "updated_at": at(0)}
    body.update(extra)
    return body


def week(program_id, **extra):
    body = {"program_id": program_id, "position": 0, "updated_at": at(0)}
    body.update(extra)
    return body


def session(week_id, **extra):
    body = {"week_id": week_id, "position": 0, "updated_at": at(0)}
    body.update(extra)
    return body


def prescription(session_id, exercise_id=SQUAT["id"], **extra):
    body = {
        "session_id": session_id,
        "position": 0,
        "exercise_id": exercise_id,
        "sets": 4,
        "reps_min": 5,
        "updated_at": at(0),
    }
    body.update(extra)
    return body


def attempt(program_id, exercise_id=SQUAT["id"], **extra):
    body = {"program_id": program_id, "exercise_id": exercise_id, "position": 0}
    body.update(updated_at=at(0))
    body.update(extra)
    return body


@pytest.fixture
def built(me):
    """One Program, one Week, one Session with one squat Prescription, one Attempt Plan row."""
    ids = {k: new_id() for k in ("program", "week", "session", "prescription", "attempt")}
    assert me.put(f"/api/programs/{ids['program']}", json=program()).status_code == 200
    assert me.put(f"/api/program-weeks/{ids['week']}", json=week(ids["program"])).status_code == 200
    assert (
        me.put(f"/api/program-sessions/{ids['session']}", json=session(ids["week"])).status_code
        == 200
    )
    body = prescription(ids["session"], percent_min=70, percent_max=75, rpe_min=7)
    assert me.put(f"/api/prescriptions/{ids['prescription']}", json=body).status_code == 200
    body = attempt(ids["program"], opener_kg=110, second_kg=117.5, rules="Ouvrir prudemment")
    assert me.put(f"/api/attempt-plans/{ids['attempt']}", json=body).status_code == 200
    return ids


def test_the_program_routes_need_a_session(client):
    assert client.get("/api/programs").status_code == 401
    assert client.get(f"/api/programs/{new_id()}").status_code == 401
    assert client.put(f"/api/prescriptions/{new_id()}", json={}).status_code == 401
    assert client.get("/api/reference-maxes").status_code == 401


def test_a_program_reads_back_nested(me, built):
    body = me.get(f"/api/programs/{built['program']}").json()
    assert (body["id"], body["name"], body["active"]) == (built["program"], "Bloc force", False)
    [wk] = body["weeks"]
    assert (wk["id"], wk["position"], wk["phase"]) == (built["week"], 0, None)
    [ses] = wk["sessions"]
    assert (ses["id"], ses["weekday"]) == (built["session"], None)
    [rx] = ses["prescriptions"]
    assert rx["exercise_id"] == SQUAT["id"]
    assert (rx["sets"], rx["reps_min"], rx["reps_max"]) == (4, 5, None)
    assert (rx["percent_min"], rx["percent_max"], rx["rpe_min"], rx["load_kg"]) == (70, 75, 7, None)
    assert (rx["amrap"], rx["per_side"], rx["emom_minutes"], rx["superset_group"]) == (
        False,
        False,
        None,
        None,
    )
    [plan] = body["attempt_plans"]
    assert (plan["opener_kg"], plan["second_kg"], plan["third_kg"]) == (110, 117.5, None)
    assert plan["rules"] == "Ouvrir prudemment"


def test_children_come_back_in_order(me, built):
    w2 = new_id()
    me.put(f"/api/program-weeks/{w2}", json=week(built["program"], position=1, phase="peak"))
    s2 = new_id()
    me.put(f"/api/program-sessions/{s2}", json=session(built["week"], position=1, weekday=3))
    p2 = new_id()
    me.put(f"/api/prescriptions/{p2}", json=prescription(built["session"], BENCH["id"], position=1))
    body = me.get(f"/api/programs/{built['program']}").json()
    assert [w["id"] for w in body["weeks"]] == [built["week"], w2]
    assert body["weeks"][1]["phase"] == "peak"
    assert [s["id"] for s in body["weeks"][0]["sessions"]] == [built["session"], s2]
    assert body["weeks"][0]["sessions"][1]["weekday"] == 3
    rxs = body["weeks"][0]["sessions"][0]["prescriptions"]
    assert [p["id"] for p in rxs] == [built["prescription"], p2]


def test_programs_list(me, built):
    other_program = new_id()
    me.put(f"/api/programs/{other_program}", json=program(name="Prépa compète", updated_at=at(5)))
    names = [p["name"] for p in me.get("/api/programs").json()]
    assert sorted(names) == ["Bloc force", "Prépa compète"]


def test_the_latest_edit_wins(me, built):
    url = f"/api/programs/{built['program']}"
    assert me.put(url, json=program(name="Nouveau", updated_at=at(10))).json()["name"] == "Nouveau"
    stale = me.put(url, json=program(name="Ancien", updated_at=at(5)))
    assert stale.status_code == 200 and stale.json()["name"] == "Nouveau"


def test_one_active_program(me, built):
    second = new_id()
    me.put(f"/api/programs/{built['program']}", json=program(active=True, updated_at=at(1)))
    me.put(f"/api/programs/{second}", json=program(name="B", active=True, updated_at=at(2)))
    active = {p["id"]: p["active"] for p in me.get("/api/programs").json()}
    assert active == {built["program"]: False, second: True}


def test_a_competition_target(me):
    pid = new_id()
    body = program(competition_name="Open régional", competition_date="2027-05-01")
    out = me.put(f"/api/programs/{pid}", json=body).json()
    assert (out["competition_name"], out["competition_date"]) == ("Open régional", "2027-05-01")


def test_deleting_a_program_cascades(me, built):
    assert me.delete(f"/api/programs/{built['program']}").status_code == 204
    assert me.get(f"/api/programs/{built['program']}").status_code == 404
    assert me.get("/api/programs").json() == []
    # Children are tombstoned too: a PUT to any of them is a 404, so the delete sticks.
    stale = {"updated_at": at(99)}
    assert (
        me.put(
            f"/api/prescriptions/{built['prescription']}",
            json=prescription(built["session"], **stale),
        ).status_code
        == 404
    )
    assert (
        me.put(
            f"/api/program-sessions/{built['session']}", json=session(built["week"], **stale)
        ).status_code
        == 404
    )
    assert (
        me.put(
            f"/api/program-weeks/{built['week']}", json=week(built["program"], **stale)
        ).status_code
        == 404
    )
    assert (
        me.put(
            f"/api/attempt-plans/{built['attempt']}", json=attempt(built["program"], **stale)
        ).status_code
        == 404
    )
    assert me.delete(f"/api/programs/{built['program']}").status_code == 204


def test_deleting_a_week_or_session_cascades(me, built):
    assert me.delete(f"/api/program-sessions/{built['session']}").status_code == 204
    body = me.get(f"/api/programs/{built['program']}").json()
    assert body["weeks"][0]["sessions"] == []
    assert me.delete(f"/api/program-weeks/{built['week']}").status_code == 204
    assert me.get(f"/api/programs/{built['program']}").json()["weeks"] == []


def test_deleting_a_week_tombstones_its_prescriptions(me, built):
    assert me.delete(f"/api/program-weeks/{built['week']}").status_code == 204
    body = prescription(built["session"], updated_at=at(99))
    assert me.put(f"/api/prescriptions/{built['prescription']}", json=body).status_code == 404


def test_deleting_a_prescription_and_an_attempt_plan(me, built):
    assert me.delete(f"/api/prescriptions/{built['prescription']}").status_code == 204
    assert me.delete(f"/api/attempt-plans/{built['attempt']}").status_code == 204
    body = me.get(f"/api/programs/{built['program']}").json()
    assert body["weeks"][0]["sessions"][0]["prescriptions"] == []
    assert body["attempt_plans"] == []


@pytest.mark.parametrize(
    "extra",
    [
        {"sets": 0},
        {"sets": 100},
        {"reps_min": -1},
        {"reps_min": 8, "reps_max": 6},
        {"percent_min": 0},
        {"percent_min": 80, "percent_max": 70},
        {"percent_min": 151},
        {"rpe_min": 7.3},
        {"rpe_min": 5},
        {"rpe_min": 9, "rpe_max": 8},
        {"load_kg": -1},
        {"load_kg": 1001},
        {"emom_minutes": 0},
        {"emom_minutes": 121},
        {"superset_group": "ABCDEFGHI"},
        {"note": "x" * 2001},
        {"surprise": 1},
    ],
)
def test_prescription_validation(me, built, extra):
    body = prescription(built["session"], **extra)
    response = me.put(f"/api/prescriptions/{new_id()}", json=body)
    assert response.status_code == 422


def test_an_infinite_load_is_refused(me, built):
    body = json.dumps(prescription(built["session"], load_kg=1)).replace(
        '"load_kg": 1', '"load_kg": 1e999'
    )
    response = me.put(
        f"/api/prescriptions/{new_id()}",
        content=body,
        headers={"content-type": "application/json"},
    )
    assert response.status_code == 422


def test_a_full_prescription(me, built):
    body = prescription(
        built["session"],
        sets=3,
        reps_min=None,
        amrap=True,
        per_side=True,
        rpe_min=8,
        rpe_max=9,
        load_kg=12.5,
        emom_minutes=7,
        superset_group="A",
        note="(1 rep avant échec)",
    )
    out = me.put(f"/api/prescriptions/{new_id()}", json=body).json()
    assert (out["amrap"], out["per_side"], out["emom_minutes"], out["superset_group"]) == (
        True,
        True,
        7,
        "A",
    )
    assert (out["rpe_min"], out["rpe_max"], out["load_kg"]) == (8, 9, 12.5)


@pytest.mark.parametrize(
    ("route", "extra"),
    [
        ("program-weeks", {"position": -1}),
        ("program-weeks", {"phase": "x" * 41}),
        ("program-sessions", {"weekday": 7}),
        ("program-sessions", {"name": "x" * 81}),
    ],
)
def test_week_and_session_validation(me, built, route, extra):
    body = week(built["program"]) if route == "program-weeks" else session(built["week"])
    body.update(extra)
    assert me.put(f"/api/{route}/{new_id()}", json=body).status_code == 422


@pytest.mark.parametrize(
    "extra", [{"name": ""}, {"name": "x" * 121}, {"competition_name": "x" * 121}]
)
def test_program_validation(me, extra):
    assert me.put(f"/api/programs/{new_id()}", json=program(**extra)).status_code == 422


def test_attempt_plan_validation(me, built):
    body = attempt(built["program"], opener_kg=-5)
    assert me.put(f"/api/attempt-plans/{new_id()}", json=body).status_code == 422


def test_a_merged_exercise_is_stored_as_the_kept_one(me, built):
    merged = me.post(f"/api/exercises/{PAUSE['id']}/merge", json={"into_id": SQUAT["id"]})
    assert merged.status_code == 200
    out = me.put(
        f"/api/prescriptions/{new_id()}", json=prescription(built["session"], PAUSE["id"])
    ).json()
    assert out["exercise_id"] == SQUAT["id"]
    out = me.put(f"/api/attempt-plans/{new_id()}", json=attempt(built["program"], PAUSE["id"]))
    assert out.json()["exercise_id"] == SQUAT["id"]


def test_unknown_parents_and_exercises_are_404(me, built):
    assert me.put(f"/api/program-weeks/{new_id()}", json=week(new_id())).status_code == 404
    assert me.put(f"/api/program-sessions/{new_id()}", json=session(new_id())).status_code == 404
    assert me.put(f"/api/prescriptions/{new_id()}", json=prescription(new_id())).status_code == 404
    body = prescription(built["session"], new_id())
    assert me.put(f"/api/prescriptions/{new_id()}", json=body).status_code == 404
    assert me.put(f"/api/attempt-plans/{new_id()}", json=attempt(new_id())).status_code == 404
    body = attempt(built["program"], new_id())
    assert me.put(f"/api/attempt-plans/{new_id()}", json=body).status_code == 404


# --- cross-athlete -------------------------------------------------------------------------


ROUTES = {
    "program": "programs",
    "week": "program-weeks",
    "session": "program-sessions",
    "prescription": "prescriptions",
    "attempt": "attempt-plans",
}


@pytest.mark.parametrize("key", list(ROUTES))
def test_another_athletes_rows_are_404(me, other, built, key):
    url = f"/api/{ROUTES[key]}/{built[key]}"
    bodies = {
        "program": program(updated_at=at(50)),
        "week": week(built["program"], updated_at=at(50)),
        "session": session(built["week"], updated_at=at(50)),
        "prescription": prescription(built["session"], updated_at=at(50)),
        "attempt": attempt(built["program"], updated_at=at(50)),
    }
    assert other.put(url, json=bodies[key]).status_code == 404
    assert other.delete(url).status_code == 404
    if key == "program":
        assert other.get(url).status_code == 404
        assert other.get("/api/programs").json() == []
    # Still mine, unchanged.
    assert me.get(f"/api/programs/{built['program']}").json()["name"] == "Bloc force"


def test_another_athletes_parents_are_404(me, other, built):
    assert (
        other.put(f"/api/program-weeks/{new_id()}", json=week(built["program"])).status_code == 404
    )
    assert (
        other.put(f"/api/program-sessions/{new_id()}", json=session(built["week"])).status_code
        == 404
    )
    body = prescription(built["session"])
    assert other.put(f"/api/prescriptions/{new_id()}", json=body).status_code == 404
    assert (
        other.put(f"/api/attempt-plans/{new_id()}", json=attempt(built["program"])).status_code
        == 404
    )


def test_another_athletes_custom_exercise_is_404(me, other, built, db):
    theirs = custom_exercise(db, other.athlete)
    body = prescription(built["session"], theirs)
    assert me.put(f"/api/prescriptions/{new_id()}", json=body).status_code == 404
    mine = custom_exercise(db, me.athlete, "Tirage anneaux")
    body = prescription(built["session"], mine)
    assert me.put(f"/api/prescriptions/{new_id()}", json=body).status_code == 200


def test_activating_does_not_touch_another_athletes_program(me, other, built):
    me.put(f"/api/programs/{built['program']}", json=program(active=True, updated_at=at(1)))
    other.put(f"/api/programs/{new_id()}", json=program(active=True, updated_at=at(2)))
    assert me.get(f"/api/programs/{built['program']}").json()["active"] is True


def test_an_older_activation_does_not_deactivate_a_newer_one(me, built):
    newer = new_id()
    me.put(f"/api/programs/{newer}", json=program(name="B", active=True, updated_at=at(5)))
    me.put(f"/api/programs/{built['program']}", json=program(active=True, updated_at=at(3)))
    active = {p["id"]: p["active"] for p in me.get("/api/programs").json()}
    assert active[newer] is True


def test_a_reps_range_needs_its_minimum(me, built):
    for extra in ({"reps_min": None, "reps_max": 5}, {"percent_max": 70}, {"rpe_max": 8}):
        body = prescription(built["session"], **extra)
        assert me.put(f"/api/prescriptions/{new_id()}", json=body).status_code == 422


# --- Reference Maxes -------------------------------------------------------------------------


def ref_max(exercise_id=SQUAT["id"], **extra):
    body = {"exercise_id": exercise_id, "max_kg": 140, "updated_at": at(0)}
    body.update(extra)
    return body


def test_a_reference_max_round_trip(me):
    rid = new_id()
    out = me.put(f"/api/reference-maxes/{rid}", json=ref_max()).json()
    assert (out["id"], out["max_kg"]) == (rid, 140)
    me.put(f"/api/reference-maxes/{rid}", json=ref_max(max_kg=145, updated_at=at(1)))
    [row] = me.get("/api/reference-maxes").json()
    assert (row["id"], row["exercise_id"], row["max_kg"]) == (rid, SQUAT["id"], 145)
    assert me.delete(f"/api/reference-maxes/{rid}").status_code == 204
    assert me.get("/api/reference-maxes").json() == []


def test_one_reference_max_per_exercise_latest_edit_wins(me):
    first, second, third = new_id(), new_id(), new_id()
    me.put(f"/api/reference-maxes/{first}", json=ref_max(updated_at=at(5)))
    # A newer row for the same Exercise (another phone) replaces the first one.
    out = me.put(f"/api/reference-maxes/{second}", json=ref_max(max_kg=150, updated_at=at(6)))
    assert out.json()["id"] == second
    # An older one is ignored and the stored row comes back.
    stale = me.put(f"/api/reference-maxes/{third}", json=ref_max(max_kg=90, updated_at=at(1)))
    assert (stale.status_code, stale.json()["id"], stale.json()["max_kg"]) == (200, second, 150)
    rows = me.get("/api/reference-maxes").json()
    assert [(r["id"], r["max_kg"]) for r in rows] == [(second, 150)]


def test_a_reference_max_follows_a_merge(me):
    squat, pause = new_id(), new_id()
    me.put(f"/api/reference-maxes/{squat}", json=ref_max(updated_at=at(1)))
    me.put(f"/api/reference-maxes/{pause}", json=ref_max(PAUSE["id"], max_kg=120, updated_at=at(2)))
    assert len(me.get("/api/reference-maxes").json()) == 2
    merged = me.post(f"/api/exercises/{PAUSE['id']}/merge", json={"into_id": SQUAT["id"]})
    assert merged.status_code == 200
    # The newest of the two counts for the kept Exercise.
    [row] = me.get("/api/reference-maxes").json()
    assert (row["id"], row["exercise_id"], row["max_kg"]) == (pause, SQUAT["id"], 120)
    # A later write under the merged-away id is stored as the kept Exercise and replaces both.
    late = new_id()
    out = me.put(f"/api/reference-maxes/{late}", json=ref_max(PAUSE["id"], updated_at=at(3)))
    assert out.json()["exercise_id"] == SQUAT["id"]
    assert [r["id"] for r in me.get("/api/reference-maxes").json()] == [late]


@pytest.mark.parametrize("extra", [{"max_kg": -1}, {"max_kg": 1001}, {"surprise": True}])
def test_reference_max_validation(me, extra):
    assert me.put(f"/api/reference-maxes/{new_id()}", json=ref_max(**extra)).status_code == 422


def test_a_reference_max_needs_a_visible_exercise(me, other, db):
    assert me.put(f"/api/reference-maxes/{new_id()}", json=ref_max(new_id())).status_code == 404
    theirs = custom_exercise(db, other.athlete)
    assert me.put(f"/api/reference-maxes/{new_id()}", json=ref_max(theirs)).status_code == 404


def test_another_athletes_reference_max_is_404(me, other):
    rid = new_id()
    me.put(f"/api/reference-maxes/{rid}", json=ref_max())
    assert (
        other.put(f"/api/reference-maxes/{rid}", json=ref_max(updated_at=at(9))).status_code == 404
    )
    assert other.delete(f"/api/reference-maxes/{rid}").status_code == 404
    assert other.get("/api/reference-maxes").json() == []
    # Their own Reference Max for the same Exercise is theirs alone.
    assert other.put(f"/api/reference-maxes/{new_id()}", json=ref_max(max_kg=60)).status_code == 200
    assert me.get("/api/reference-maxes").json()[0]["max_kg"] == 140


# --- Workouts that follow a Session ---------------------------------------------------------


def test_a_workout_follows_a_session_and_a_block_its_prescription(me, built):
    wid, bid = new_id(), new_id()
    body = {"started_at": at(0), "updated_at": at(0), "session_id": built["session"]}
    assert me.put(f"/api/workouts/{wid}", json=body).json()["session_id"] == built["session"]
    blk = {
        "workout_id": wid,
        "position": 0,
        "exercise_id": SQUAT["id"],
        "prescription_id": built["prescription"],
        "updated_at": at(0),
    }
    assert (
        me.put(f"/api/workout-blocks/{bid}", json=blk).json()["prescription_id"]
        == (built["prescription"])
    )
    detail = me.get(f"/api/workouts/{wid}").json()
    assert detail["session_id"] == built["session"]
    assert detail["blocks"][0]["prescription_id"] == built["prescription"]


def test_a_workout_cannot_follow_another_athletes_session(me, other, built):
    body = {"started_at": at(0), "updated_at": at(0), "session_id": built["session"]}
    assert other.put(f"/api/workouts/{new_id()}", json=body).status_code == 404
    assert (
        me.put(f"/api/workouts/{new_id()}", json={**body, "session_id": new_id()}).status_code
        == 404
    )
    wid = new_id()
    other.put(f"/api/workouts/{wid}", json={"started_at": at(0), "updated_at": at(0)})
    blk = {
        "workout_id": wid,
        "position": 0,
        "exercise_id": SQUAT["id"],
        "prescription_id": built["prescription"],
        "updated_at": at(0),
    }
    assert other.put(f"/api/workout-blocks/{new_id()}", json=blk).status_code == 404


def test_a_workout_queued_before_its_session_was_deleted_still_syncs(me, built):
    me.delete(f"/api/programs/{built['program']}")
    wid = new_id()
    body = {"started_at": at(0), "updated_at": at(0), "session_id": built["session"]}
    assert me.put(f"/api/workouts/{wid}", json=body).status_code == 200
    blk = {
        "workout_id": wid,
        "position": 0,
        "exercise_id": SQUAT["id"],
        "prescription_id": built["prescription"],
        "updated_at": at(0),
    }
    assert me.put(f"/api/workout-blocks/{new_id()}", json=blk).status_code == 200
