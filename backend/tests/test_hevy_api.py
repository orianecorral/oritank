"""POST /api/hevy/preview and /api/hevy/import (#37), with an invented export."""

import copy
import json
import uuid
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy import func, select

from oritank.catalog.models import Exercise, ExerciseAlias
from oritank.hevy import schema, writer
from oritank.workouts.models import WeighIn, Workout, WorkoutBlock, WorkoutSet
from tests.api_helpers import custom_exercise
from tests.test_catalog_db import BENCH, SQUAT

FIXTURE = Path(__file__).parent / "fixtures" / "hevy_export.json"
BODYWEIGHT = 77.5  # invented


def export() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def post(client, path: str, body, content_type="application/json"):
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    return client.post(f"/api/hevy/{path}", content=data, headers={"content-type": content_type})


def kind(db, exercise_id: str, load_kind: str) -> str:
    db.get(Exercise, uuid.UUID(exercise_id)).load_kind = load_kind
    db.commit()
    return exercise_id


@pytest.fixture
def resolutions(me, db) -> dict[str, str]:
    athlete = me.athlete
    return {
        "Test Squat": SQUAT["id"],
        "Weighted Test Pull": kind(
            db, custom_exercise(db, athlete, "Pull lest"), "weighted_bodyweight"
        ),
        "Test Row": BENCH["id"],
        "Test Plank Hold": kind(db, custom_exercise(db, athlete, "Gainage"), "timed"),
        "Band Test Pull": kind(db, custom_exercise(db, athlete, "Pull band"), "assisted"),
    }


def run_import(client, resolutions, bodyweight=BODYWEIGHT, data=None):
    body = {"export": data or export(), "resolutions": resolutions, "bodyweight_kg": bodyweight}
    return post(client, "import", body)


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


# --- preview -----------------------------------------------------------------------------------


def test_both_routes_need_a_session(client):
    assert post(client, "preview", {"export": export()}).status_code == 401
    assert post(client, "import", {"export": export()}).status_code == 401


def test_preview_reads_matches_reports_and_writes_nothing(me, db):
    aliases = count(db, ExerciseAlias)
    response = post(me, "preview", {"export": export()})
    assert response.status_code == 200
    body = response.json()
    assert (body["workouts"], body["new"], body["already_imported"]) == (2, 2, 0)
    assert (body["first_date"], body["last_date"]) == ("2026-01-05", "2026-03-30")
    assert [e["title"] for e in body["exercises"]] == [
        "Test Squat",
        "Weighted Test Pull",
        "Test Row",
        "Test Plank Hold",
        "Band Test Pull",
    ]
    pull = body["exercises"][1]
    assert pull == {
        "title": "Weighted Test Pull",
        "hevy_type": "bodyweight_weighted",
        "suggested_load_kind": "weighted_bodyweight",
        "sets": 3,
        "workouts": 1,
    }
    assert [m["name"] for m in body["matches"]] == [e["title"] for e in body["exercises"]]
    squat = body["matches"][0]
    assert squat["exact"] is None  # a close match is never applied
    assert SQUAT["id"] in [c["exercise_id"] for c in squat["candidates"]]
    codes = [(r["code"], r["workout"], r["exercise"], r["count"]) for r in body["report"]]
    assert ("routines", None, None, 1) in codes
    assert ("empty_workout", "Cardio only", None, 1) in codes
    assert ("cardio_set", "Mixed test day", "Test Run", 1) in codes
    assert body["weigh_in"] is None
    assert count(db, Workout) == 0
    assert count(db, WeighIn) == 0
    assert count(db, ExerciseAlias) == aliases


# --- import ------------------------------------------------------------------------------------


def test_import_writes_workouts_blocks_sets_and_one_weigh_in(me, db, resolutions):
    response = run_import(me, resolutions)
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["imported"], body["already_imported"], body["sets"]) == (2, 0, 13)
    assert body["weigh_in"] == {"bodyweight_kg": BODYWEIGHT, "measured_on": "2026-01-05"}
    athlete = me.athlete

    lower = db.get(Workout, writer.workout_id(athlete, "00000000-0000-4000-8000-0000000000a1"))
    assert lower.athlete_id == athlete.id
    assert lower.note.startswith("Lower test day\nInvented description\n")
    blocks = db.scalars(
        select(WorkoutBlock)
        .where(WorkoutBlock.workout_id == lower.id)
        .order_by(WorkoutBlock.position)
    ).all()
    assert [(b.kind, str(b.exercise_id)) for b in blocks] == [
        ("exercise", SQUAT["id"]),
        ("superset", resolutions["Weighted Test Pull"]),
        ("superset", BENCH["id"]),
    ]
    assert blocks[0].group_id is None and blocks[1].group_id == blocks[2].group_id is not None

    def sets(block):
        return db.scalars(
            select(WorkoutSet)
            .where(WorkoutSet.block_id == block.id)
            .order_by(WorkoutSet.position, WorkoutSet.drop_step)
        ).all()

    squat = sets(blocks[0])
    assert [(s.set_type, s.load_kg, s.reps, s.rpe, s.bodyweight_kg) for s in squat] == [
        ("warmup", 40, 5, None, None),
        ("working", 80, 5, 7, None),
        ("working", 80, 5, 8.5, None),
        ("working", 70, 8, None, None),
    ]
    assert all(s.done_at == lower.finished_at and not s.uncounted for s in squat)
    pull = sets(blocks[1])
    assert [(s.position, s.set_type, s.drop_step, s.load_kg, s.bodyweight_kg) for s in pull] == [
        (0, "drop", 0, 10, BODYWEIGHT),
        (0, "drop", 1, 5, BODYWEIGHT),
        (0, "drop", 2, 0, BODYWEIGHT),
    ]
    mixed = db.get(Workout, writer.workout_id(athlete, "00000000-0000-4000-8000-0000000000a2"))
    plank, band = db.scalars(
        select(WorkoutBlock)
        .where(WorkoutBlock.workout_id == mixed.id)
        .order_by(WorkoutBlock.position)
    ).all()
    assert [(s.duration_s, s.reps) for s in sets(plank)] == [(60, None), (45, None)]
    assert [s.bodyweight_kg for s in sets(band)] == [BODYWEIGHT, BODYWEIGHT]
    [weigh_in] = db.scalars(select(WeighIn)).all()
    assert (weigh_in.measured_on, weigh_in.athlete_id) == (date(2026, 1, 5), athlete.id)


def test_imported_workouts_are_listed_like_any_other(me, resolutions):
    run_import(me, resolutions)
    listed = me.get("/api/workouts").json()
    assert [w["started_at"][:10] for w in listed] == ["2026-03-29", "2026-01-05"]


def test_re_running_adds_nothing(me, db, resolutions):
    run_import(me, resolutions)
    before = (
        count(db, Workout),
        count(db, WorkoutBlock),
        count(db, WorkoutSet),
        count(db, WeighIn),
    )
    preview = post(me, "preview", {"export": export()}).json()
    assert (preview["new"], preview["already_imported"]) == (0, 2)
    assert preview["exercises"] == [] and preview["matches"] == []
    assert preview["weigh_in"] == {"bodyweight_kg": BODYWEIGHT, "measured_on": "2026-01-05"}
    again = run_import(me, {}, bodyweight=None).json()
    assert (again["imported"], again["already_imported"], again["sets"]) == (0, 2, 0)
    after = (count(db, Workout), count(db, WorkoutBlock), count(db, WorkoutSet), count(db, WeighIn))
    assert after == before


def test_a_deleted_imported_workout_stays_deleted(me, db, resolutions):
    run_import(me, resolutions)
    wid = writer.workout_id(me.athlete, "00000000-0000-4000-8000-0000000000a1")
    assert me.delete(f"/api/workouts/{wid}").status_code == 204
    assert run_import(me, resolutions).json()["imported"] == 0
    assert db.get(Workout, wid).deleted_at is not None


def test_a_later_run_reuses_the_weigh_in_and_moves_its_date_back(me, db, resolutions):
    data = export()
    older = copy.deepcopy(data["workouts"][0])
    older.update(id="00000000-0000-4000-8000-0000000000b1", start_time="2025-12-01T09:00:00Z")
    older["end_time"] = "2025-12-01T10:00:00Z"
    run_import(me, resolutions)
    body = run_import(me, resolutions, bodyweight=None, data={"workouts": [older]}).json()
    assert body["imported"] == 1
    assert body["weigh_in"] == {"bodyweight_kg": BODYWEIGHT, "measured_on": "2025-12-01"}
    assert count(db, WeighIn) == 1


def test_a_deleted_weigh_in_stays_deleted_and_the_bodyweight_is_asked_again(me, db, resolutions):
    data = export()
    run_import(me, resolutions, data={"workouts": data["workouts"][:1]})
    wid = writer.weigh_in_id(me.athlete)
    assert me.delete(f"/api/weigh-ins/{wid}").status_code == 204
    assert run_import(me, resolutions, bodyweight=None).status_code == 422
    body = run_import(me, resolutions, bodyweight=80).json()
    assert body["imported"] == 1 and body["weigh_in"] is None
    band = db.scalars(
        select(WorkoutSet).where(WorkoutSet.exercise_id == uuid.UUID(resolutions["Band Test Pull"]))
    ).first()
    assert band.bodyweight_kg == 80


def test_the_first_import_needs_a_bodyweight(me, db, resolutions):
    response = run_import(me, resolutions, bodyweight=None)
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "bodyweight_required"}}
    assert count(db, Workout) == 0


@pytest.mark.parametrize("bodyweight", [0, -1, 501, "80"])
def test_a_bodyweight_out_of_range_is_refused(me, resolutions, bodyweight):
    assert run_import(me, resolutions, bodyweight=bodyweight).status_code == 422


def test_every_title_needs_a_resolution(me, db, resolutions):
    del resolutions["Test Row"]
    response = run_import(me, resolutions)
    assert response.json() == {"detail": {"code": "unresolved_exercise"}}
    assert count(db, Workout) == 0


def test_a_merged_exercise_resolves_to_the_kept_one(me, db, resolutions):
    gone = custom_exercise(db, me.athlete, "Old row")
    assert me.post(f"/api/exercises/{gone}/merge", json={"into_id": BENCH["id"]}).status_code == 200
    resolutions["Test Row"] = gone
    run_import(me, resolutions)
    rows = db.scalars(select(WorkoutSet).where(WorkoutSet.exercise_id == uuid.UUID(gone))).all()
    assert rows == []


# --- ownership ---------------------------------------------------------------------------------


def test_another_athletes_exercise_is_a_404(me, other, db, resolutions):
    theirs = custom_exercise(db, other.athlete, "Their row")
    resolutions["Test Row"] = theirs
    assert run_import(me, resolutions).status_code == 404
    assert count(db, Workout) == 0


def test_each_athlete_imports_into_their_own_rows(me, other, db, resolutions):
    run_import(me, resolutions)
    preview = post(other, "preview", {"export": export()}).json()
    assert (preview["new"], preview["weigh_in"]) == (2, None)
    shared = {t: resolutions[t] for t in ("Test Squat", "Test Row")}
    mine = {t: custom_exercise(db, other.athlete, t) for t in resolutions if t not in shared}
    body = run_import(other, shared | mine, bodyweight=60).json()
    assert body["imported"] == 2
    owners = db.scalars(select(Workout.athlete_id).distinct()).all()
    assert set(owners) == {me.athlete.id, other.athlete.id}
    assert len(me.get("/api/workouts").json()) == 2
    assert {w.bodyweight_kg for w in db.scalars(select(WeighIn))} == {BODYWEIGHT, 60}


# --- refusals ----------------------------------------------------------------------------------


def test_only_json_is_read(me):
    response = post(me, "preview", b"{}", content_type="text/plain")
    assert response.status_code == 415
    assert response.json() == {"detail": {"code": "not_json"}}


def test_a_body_over_the_cap_is_refused_while_streaming(me, monkeypatch):
    from oritank.api import hevy_import

    monkeypatch.setattr(hevy_import, "MAX_UPLOAD_BYTES", 100)
    response = post(me, "preview", {"export": export()})
    assert response.status_code == 413
    assert response.json() == {"detail": {"code": "too_large"}}


@pytest.mark.parametrize(
    "data",
    [b"not json", b"\xff\xfe", b"[" * 100_000, b"[]", b'{"export": []}', b'{"other": 1}'],
)
def test_unreadable_bodies_are_422(me, data):
    response = post(me, "preview", data)
    assert response.status_code == 422
    assert response.json()["detail"]["code"] in {
        "not_json",
        "invalid_export",
        "invalid_body",
        "no_workouts",
    }


def test_an_invalid_export_says_where_never_what(me):
    data = export()
    data["workouts"][0]["exercises"][0]["sets"][0]["reps"] = "secret text"
    response = post(me, "preview", {"export": data})
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "invalid_export"
    assert detail["errors"][0]["loc"][:2] == ["workouts", 0]
    assert "secret" not in response.text


def test_unknown_envelope_keys_and_bad_resolutions_are_refused(me, resolutions):
    body = {"export": export(), "resolutions": resolutions, "bodyweight_kg": 70, "extra": 1}
    assert post(me, "import", body).json()["detail"]["code"] == "invalid_body"
    body = {"export": export(), "resolutions": {"Test Row": "not a uuid"}, "bodyweight_kg": 70}
    assert post(me, "import", body).json()["detail"]["code"] == "invalid_body"


def test_schema_limits_are_documented_numbers():
    assert schema.MAX_WORKOUTS == 5000 and schema.MAX_SETS == 200


def test_an_unknown_timezone_falls_back_to_paris(me, db):
    me.athlete.timezone = "Nowhere/Zone"
    db.commit()
    assert post(me, "preview", {"export": export()}).json()["last_date"] == "2026-03-30"


def test_a_concurrent_import_is_a_409(me, db, resolutions, monkeypatch):
    from sqlalchemy.exc import IntegrityError

    def clash(*_args, **_kwargs):
        raise IntegrityError("insert", {}, Exception("duplicate key"))

    monkeypatch.setattr(writer, "write", clash)
    response = run_import(me, resolutions)
    assert response.status_code == 409
    assert response.json() == {"detail": {"code": "busy"}}


def test_too_many_distinct_exercises_are_refused(me, monkeypatch):
    from oritank.api import hevy_import

    monkeypatch.setattr(hevy_import, "MAX_TITLES", 4)
    response = post(me, "preview", {"export": export()})
    assert response.json() == {"detail": {"code": "too_many_exercises"}}


@pytest.mark.parametrize("number", [b"NaN", b"Infinity", b"1e999"])
def test_non_finite_numbers_are_refused(me, number):
    data = json.dumps({"export": export()}).replace('"weight_kg": 40', '"weight_kg": NUMBER')
    response = post(me, "preview", data.replace("NUMBER", number.decode()).encode())
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_export"
