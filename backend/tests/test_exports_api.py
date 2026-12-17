"""Exports API (#35): the Program export, the blank template and the training workbook.

Every name and number is invented. Each route is scoped to the signed-in Athlete.
"""

import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from openpyxl import load_workbook

from oritank.api.exports import safe_filename
from oritank.catalog import personal
from oritank.catalog.models import Exercise
from oritank.programs.exporter import XLSX_TYPE
from tests.api_helpers import at, custom_exercise, new_id
from tests.test_catalog_db import BENCH, PAUSE, SQUAT


def put(client, path, body):
    response = client.put(path, json={"updated_at": at(0), **body})
    assert response.status_code == 200, response.text


def sheet(data: bytes, title: str) -> list[list]:
    wb = load_workbook(io.BytesIO(data))
    return [[c.value for c in row] for row in wb[title].iter_rows()]


def reimport(client, data: bytes) -> dict:
    response = client.post(
        "/api/programs/import?filename=x.xlsx", content=data, headers={"content-type": XLSX_TYPE}
    )
    assert response.status_code == 200, response.text
    return response.json()


def own_exercise(db, athlete, name, load_kind):
    ex = Exercise(
        athlete_id=athlete.id,
        source="custom",
        name=name,
        load_kind=load_kind,
        load_step=1.0,
        muscles={},
        steps={},
    )
    db.add(ex)
    db.commit()
    return str(ex.id)


# --- auth ---------------------------------------------------------------------------------------


def test_every_export_needs_a_session(client):
    assert client.get("/api/programs/template").status_code == 401
    assert client.get(f"/api/programs/{new_id()}/export").status_code == 401
    assert client.get("/api/exports/training").status_code == 401


# --- the blank template -------------------------------------------------------------------------


def test_the_blank_template_downloads_and_imports_cleanly(me):
    response = me.get("/api/programs/template")
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX_TYPE
    assert response.headers["content-disposition"].startswith('attachment; filename="')
    assert response.headers["cache-control"] == "no-store"
    draft = reimport(me, response.content)
    assert draft["issues"] == []
    assert draft["program"]["name"] == "Mon programme"
    titles = load_workbook(io.BytesIO(response.content)).sheetnames
    assert titles == ["Programme", "Semaine 1", "Compète", "Règles"]


# --- a Program ----------------------------------------------------------------------------------


@pytest.fixture
def program(me, db):
    """A Program with two Weeks, an assisted Exercise and an Attempt Plan."""
    assisted = own_exercise(db, me.athlete, "Tractions élastique", "assisted")
    ids = {k: new_id() for k in ("program", "w1", "w2", "s1", "s2", "attempt")}
    put(
        me,
        f"/api/programs/{ids['program']}",
        {
            "name": 'Bloc "printemps"/2031\r\n',
            "note": "Note du bloc",
            "competition_name": "Open exemple",
            "competition_date": "2031-05-04",
        },
    )
    put(me, f"/api/program-weeks/{ids['w1']}", {"program_id": ids["program"], "position": 0})
    put(
        me,
        f"/api/program-weeks/{ids['w2']}",
        {"program_id": ids["program"], "position": 1, "phase": "Intensification"},
    )
    put(
        me,
        f"/api/program-sessions/{ids['s1']}",
        {"week_id": ids["w1"], "position": 0, "weekday": 0, "name": "Lourd"},
    )
    put(me, f"/api/program-sessions/{ids['s2']}", {"week_id": ids["w2"], "position": 0})
    rows = [
        (ids["s1"], SQUAT["id"], {"sets": 3, "reps_min": 5, "percent_min": 70, "rpe_min": 8}),
        (ids["s1"], BENCH["id"], {"sets": 3, "reps_min": 8, "superset_group": "A"}),
        (ids["s1"], PAUSE["id"], {"sets": 3, "reps_min": 8, "superset_group": "A"}),
        (ids["s2"], assisted, {"sets": 4, "reps_min": 5, "amrap": True, "load_kg": 15}),
        (ids["s2"], SQUAT["id"], {"sets": 10, "reps_min": 1, "emom_minutes": 10, "note": "vite"}),
    ]
    for position, (sid, exercise, extra) in enumerate(rows):
        put(
            me,
            f"/api/prescriptions/{new_id()}",
            {"session_id": sid, "position": position, "exercise_id": exercise, **extra},
        )
    put(
        me,
        f"/api/attempt-plans/{ids['attempt']}",
        {
            "program_id": ids["program"],
            "exercise_id": SQUAT["id"],
            "position": 0,
            "opener_kg": 100,
            "second_kg": 105,
            "rules": "Ouvrir prudemment",
        },
    )
    return {**ids, "assisted": assisted}


def test_a_program_exports_and_reimports_as_the_same_program(me, program):
    response = me.get(f"/api/programs/{program['program']}/export")
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX_TYPE
    draft = reimport(me, response.content)
    assert draft["issues"] == []
    assert draft["program"] == {
        "name": 'Bloc "printemps"/2031',
        "note": "Note du bloc",
        "competition_name": "Open exemple",
        "competition_date": "2031-05-04",
    }
    w1, w2 = draft["weeks"]
    assert (w1["number"], w1["phase"], w2["number"], w2["phase"]) == (1, None, 2, "Intensification")
    [s1] = w1["sessions"]
    [s2] = w2["sessions"]
    assert (s1["label"], s1["weekday"], s2["label"], s2["weekday"]) == ("Lourd", 0, None, None)
    squat, bench, pause = s1["rows"]
    assert (squat["sets"], squat["reps_min"], squat["percent_min"], squat["rpe_min"]) == (
        3,
        5,
        70,
        8,
    )
    assert [bench["superset_group"], pause["superset_group"]] == ["A", "A"]
    assisted, emom = s2["rows"]
    assert (assisted["load_kg"], assisted["amrap"], assisted["reps_min"]) == (15, True, 5)
    assert (emom["sets"], emom["emom_minutes"], emom["note"]) == (10, 10, "vite")
    [attempt] = draft["attempts"]
    assert (attempt["opener_kg"], attempt["second_kg"], attempt["rules"]) == (
        100,
        105,
        "Ouvrir prudemment",
    )
    # Every written name is the Athlete's own display name: each matches exactly, to the
    # same Exercise.
    exact = {m["name"]: m["exact"]["exercise_id"] for m in draft["matches"]}
    assert exact == {
        "Squat": SQUAT["id"],
        "barbell bench press": BENCH["id"],
        "Pause squat": PAUSE["id"],
        "Tractions élastique": program["assisted"],
    }


def test_an_assisted_load_is_written_negative(me, program):
    data = me.get(f"/api/programs/{program['program']}/export").content
    rows = sheet(data, "Semaine 2")
    assert rows[1][3] == "Tractions élastique" and rows[1][5] == -15


def test_the_filename_is_safe(me, program):
    disposition = me.get(f"/api/programs/{program['program']}/export").headers[
        "content-disposition"
    ]
    assert "\r" not in disposition and "\n" not in disposition
    assert disposition == (
        'attachment; filename="Bloc printemps 2031.xlsx"; '
        "filename*=UTF-8''Bloc%20printemps%202031.xlsx"
    )


@pytest.mark.parametrize(
    ("name", "safe"),
    [
        ("Bloc d'été", "Bloc d'été"),
        ("../../etc/passwd", "etc passwd"),
        ("\x00\x1f", "programme"),
        ("...", "programme"),
        ("x" * 300, "x" * 100),
    ],
)
def test_safe_filename(name, safe):
    assert safe_filename(name, "programme") == safe


def test_a_unicode_program_name_keeps_an_ascii_fallback(me):
    pid = new_id()
    put(me, f"/api/programs/{pid}", {"name": "Été"})
    disposition = me.get(f"/api/programs/{pid}/export").headers["content-disposition"]
    assert disposition == "attachment; filename=\"Ete.xlsx\"; filename*=UTF-8''%C3%89t%C3%A9.xlsx"


def test_a_merged_exercise_exports_as_the_kept_one(me, db, program):
    personal.merge(db, me.athlete, uuid.UUID(PAUSE["id"]), uuid.UUID(SQUAT["id"]))
    db.commit()
    data = me.get(f"/api/programs/{program['program']}/export").content
    assert [r[3] for r in sheet(data, "Semaine 1")[1:]] == [
        "Squat",
        "barbell bench press (superset A)",
        "Squat (superset A)",
    ]
    # The first Tag of the Exercise goes in its column.
    assert sheet(data, "Semaine 1")[1][2] == "Lower"


def test_another_athletes_program_is_a_404(me, other, program):
    assert other.get(f"/api/programs/{program['program']}/export").status_code == 404
    assert me.get(f"/api/programs/{new_id()}/export").status_code == 404
    assert me.get("/api/programs/not-an-id/export").status_code == 422


def test_a_deleted_program_is_a_404(me, program):
    assert me.delete(f"/api/programs/{program['program']}").status_code == 204
    assert me.get(f"/api/programs/{program['program']}/export").status_code == 404


def test_deleted_rows_are_not_exported(me, program):
    # A tombstoned Session drops out with its Prescriptions.
    assert me.delete(f"/api/program-sessions/{program['s2']}").status_code == 204
    data = me.get(f"/api/programs/{program['program']}/export").content
    assert sheet(data, "Semaine 2")[1:] == [[2, None, None, None, None, None, None]]


# --- the training workbook ----------------------------------------------------------------------

T = datetime(2026, 3, 2, 23, 30, tzinfo=UTC)  # 00:30 the next day in Paris


def when(minutes: float) -> str:
    return (T + timedelta(minutes=minutes)).isoformat()


def log(client, exercise_id, sets, *, started=0, position=0, deleted=False):
    wid, bid = new_id(), new_id()
    put(client, f"/api/workouts/{wid}", {"started_at": when(started)})
    put(
        client,
        f"/api/workout-blocks/{bid}",
        {"workout_id": wid, "position": position, "exercise_id": exercise_id},
    )
    ids = []
    for body in sets:
        sid = new_id()
        put(
            client,
            f"/api/workout-sets/{sid}",
            {
                "block_id": bid,
                "exercise_id": exercise_id,
                "position": 0,
                "done_at": when(started + 1),
                **body,
            },
        )
        ids.append(sid)
    if deleted:
        assert client.delete(f"/api/workouts/{wid}").status_code == 204
    return {"workout": wid, "block": bid, "sets": ids}


def video(client, set_id, *, deleted=False):
    fid = new_id()
    put(client, f"/api/video-files/{fid}", {"content_type": "video/mp4", "size_bytes": 32})
    cid = new_id()
    put(
        client,
        f"/api/lift-videos/{cid}",
        {"file_id": fid, "set_id": set_id, "trim_start_s": 0, "trim_end_s": 5},
    )
    if deleted:
        assert client.delete(f"/api/lift-videos/{cid}").status_code == 204


JOURNAL = [
    "Date",
    "Exercice",
    "Série",
    "Côté",
    "kg",
    "Reps",
    "Durée (s)",
    "RPE",
    "Type",
    "Non comptée",
    "Vidéo",
]


def test_the_journal_lists_ticked_sets_in_logbook_order(me, other):
    later = log(
        me,
        SQUAT["id"],
        [
            {"position": 1, "load_kg": 102.5, "reps": 3, "rpe": 9},
            {"position": 0, "load_kg": 60, "reps": 5, "set_type": "warmup"},
            {"position": 2, "load_kg": 90, "reps": 8, "set_type": "drop", "drop_step": 1},
            {"position": 2, "load_kg": 100, "reps": 6, "set_type": "drop", "uncounted": True},
            {"position": 3, "reps": 5, "done_at": None},  # not ticked
            {"position": 4, "reps": 5, "missed": True, "done_at": None},
        ],
        started=24 * 60,
    )
    log(
        me,
        BENCH["id"],
        [
            {"position": 0, "side": "right", "load_kg": 20, "reps": 8},
            {"position": 0, "side": "left", "load_kg": 20, "reps": 9},
            {"position": 1, "reps": 12, "set_type": "amrap", "duration_s": 40},
        ],
    )
    log(me, SQUAT["id"], [{"load_kg": 200, "reps": 1}], deleted=True)
    log(other, SQUAT["id"], [{"load_kg": 300, "reps": 1}])
    video(me, later["sets"][0])
    video(me, later["sets"][1], deleted=True)

    response = me.get("/api/exports/training")
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX_TYPE
    assert response.headers["content-disposition"].startswith(
        'attachment; filename="oritank-journal-'
    )
    rows = sheet(response.content, "Journal")
    assert rows[0] == JOURNAL
    day1, day2 = datetime(2026, 3, 3), datetime(2026, 3, 4)
    bench = "barbell bench press"
    assert rows[1:] == [
        [day1, bench, 1, "gauche", 20, 9, None, None, "travail", None, "non"],
        [day1, bench, 1, "droite", 20, 8, None, None, "travail", None, "non"],
        [day1, bench, 2, None, None, 12, 40, None, "AMRAP", None, "non"],
        [day2, "Squat", 1, None, 60, 5, None, None, "échauffement", None, "non"],
        [day2, "Squat", 2, None, 102.5, 3, None, 9, "travail", None, "oui"],
        [day2, "Squat", 3, None, 100, 6, None, None, "dégressive", "oui", "non"],
        [day2, "Squat", 3, None, 90, 8, None, None, "dégressive", None, "non"],
    ]


def test_records_come_from_the_engine(me, db):
    log(
        me,
        SQUAT["id"],
        [
            {"position": 0, "load_kg": 100, "reps": 5},
            {"position": 1, "load_kg": 110, "reps": 1, "uncounted": True},
            {"position": 2, "load_kg": 105, "reps": 1, "rpe": 9},
            {"position": 3, "load_kg": 150, "reps": 1, "set_type": "warmup"},
        ],
    )
    # Pause squat is merged into Squat: its sets count for Squat.
    log(me, PAUSE["id"], [{"load_kg": 107.5, "reps": 2}], started=60)
    personal.merge(db, me.athlete, uuid.UUID(PAUSE["id"]), uuid.UUID(SQUAT["id"]))
    db.commit()
    put(me, f"/api/reference-maxes/{new_id()}", {"exercise_id": BENCH["id"], "max_kg": 80})

    rows = sheet(me.get("/api/exports/training").content, "Records")
    assert rows[0][:6] == [
        "Exercice",
        "Max de référence",
        "e1RM",
        "Date e1RM",
        "PR compétition",
        "1 rep",
    ]
    assert rows[0][-1] == "10 reps"
    assert len(rows[0]) == 15
    bench, squat = rows[1:]
    assert bench == ["barbell bench press", 80, *([None] * 13)]
    # Epley on 100 x 5 = 116.7, above 107.5 x 2 (114.7) and 105 @ 9 (110.0).
    assert squat[:5] == ["Squat", None, 116.7, datetime(2026, 3, 3), None]
    assert squat[5:8] == [105, 107.5, None]
    assert squat[9] == 100


def test_a_set_without_a_bodyweight_takes_the_nearest_weigh_in(me, db):
    weighted = own_exercise(db, me.athlete, "Dips lestés", "weighted_bodyweight")
    bodyweight = own_exercise(db, me.athlete, "Pompes", "bodyweight")
    log(me, weighted, [{"load_kg": 20, "reps": 1}])
    log(me, bodyweight, [{"reps": 20}])
    rows = sheet(me.get("/api/exports/training").content, "Records")
    assert rows[1:] == []  # no Weigh-in: the e1RM is unknown, the set is left out
    for day, kg in [("2026-02-20", 70), ("2026-03-05", 80), ("2026-03-10", 90)]:
        put(me, f"/api/weigh-ins/{new_id()}", {"measured_on": day, "bodyweight_kg": kg})
    rows = sheet(me.get("/api/exports/training").content, "Records")
    # 2026-03-03 is nearest 2026-03-05 (80 kg): 80 + 20 on a single, shown as 20 added.
    [dips] = rows[1:]
    assert dips[:6] == ["Dips lestés", None, 20, datetime(2026, 3, 3), None, 20]


def test_the_workbook_follows_the_athletes_language(me, db):
    me.athlete.language = "en"
    db.commit()
    log(me, SQUAT["id"], [{"load_kg": 60, "reps": 5, "set_type": "warmup", "side": "left"}])
    data = me.get("/api/exports/training").content
    journal = sheet(data, "Journal")
    assert journal[0][1] == "Exercise"
    assert journal[1][3:] == ["left", 60, 5, None, None, "warm-up", None, "no"]
    assert sheet(data, "Records")[0][:2] == ["Exercise", "Reference Max"]


def test_another_athletes_training_is_not_exported(me, other):
    log(other, SQUAT["id"], [{"load_kg": 300, "reps": 1}])
    put(other, f"/api/reference-maxes/{new_id()}", {"exercise_id": SQUAT["id"], "max_kg": 300})
    data = me.get("/api/exports/training").content
    assert sheet(data, "Journal")[1:] == []
    assert sheet(data, "Records")[1:] == []
    assert len(sheet(other.get("/api/exports/training").content, "Journal")) == 2


def test_an_unknown_timezone_falls_back_to_utc(me, db):
    me.athlete.timezone = "Nowhere/Else"
    db.commit()
    log(me, SQUAT["id"], [{"load_kg": 60, "reps": 5}])
    assert sheet(me.get("/api/exports/training").content, "Journal")[1][0] == datetime(2026, 3, 2)


def test_text_from_the_athlete_is_never_a_formula(me, db):
    own_exercise(db, me.athlete, "=1+1", "external")
    ex = db.query(Exercise).filter_by(name="=1+1").one()
    log(me, str(ex.id), [{"load_kg": 60, "reps": 5}])
    wb = load_workbook(io.BytesIO(me.get("/api/exports/training").content))
    cell = wb["Journal"]["B2"]
    assert (cell.value, cell.data_type, cell.quotePrefix) == ("=1+1", "s", True)
    cell = wb["Records"]["A2"]
    assert (cell.value, cell.data_type, cell.quotePrefix) == ("=1+1", "s", True)


def test_custom_exercise_helper_still_works(me, db):
    # The shared helper makes a bodyweight Exercise: logged with no Weigh-in it has no record.
    mine = custom_exercise(db, me.athlete)
    log(me, mine, [{"reps": 10}])
    assert sheet(me.get("/api/exports/training").content, "Journal")[1][1] == "Ring row"


def test_an_exercise_gone_from_the_catalog_keeps_its_stored_name(me, db, program):
    """A deleted own Exercise still names its Prescriptions, sets and Reference Max."""
    gone = own_exercise(db, me.athlete, "Ancien mouvement", "external")
    pid = new_id()
    put(
        me,
        f"/api/prescriptions/{pid}",
        {"session_id": program["s2"], "position": 9, "exercise_id": gone, "sets": 2},
    )
    log(me, gone, [{"load_kg": 40, "reps": 3}])
    put(me, f"/api/reference-maxes/{new_id()}", {"exercise_id": gone, "max_kg": 50})
    db.get(Exercise, uuid.UUID(gone)).deleted_at = datetime(2026, 3, 9, tzinfo=UTC)
    db.commit()
    data = me.get(f"/api/programs/{program['program']}/export").content
    assert sheet(data, "Semaine 2")[-1][2:5] == [None, "Ancien mouvement", "2 séries"]
    data = me.get("/api/exports/training").content
    assert sheet(data, "Journal")[1][1] == "Ancien mouvement"
    assert sheet(data, "Records")[1][:3] == ["Ancien mouvement", 50, 40 * (1 + 3 / 30)]


def test_competition_attempts_are_in_the_journal_and_the_records(me):
    """A Competition (#39) is dated by its own day; Good Lifts make the Competition PR."""
    wid, bid = new_id(), new_id()
    put(
        me,
        f"/api/workouts/{wid}",
        {
            "started_at": when(0),
            "ruleset": "fnsl",
            "competition_name": "Open exemple",
            "competition_date": "2026-05-09",
            "weigh_in_kg": 81.5,
        },
    )
    put(
        me,
        f"/api/workout-blocks/{bid}",
        {"workout_id": wid, "position": 0, "exercise_id": SQUAT["id"]},
    )
    for position, (kg, result) in enumerate([(140, "good"), (150, "no"), (145, None)]):
        put(
            me,
            f"/api/workout-sets/{new_id()}",
            {
                "block_id": bid,
                "exercise_id": SQUAT["id"],
                "position": position,
                "set_type": "attempt",
                "reps": 1,
                "load_kg": kg,
                "attempt_result": result,
                "done_at": when(position + 1),
            },
        )
    data = me.get("/api/exports/training").content
    day = datetime(2026, 5, 9)
    assert [r[0:3] + r[4:5] + r[8:9] for r in sheet(data, "Journal")[1:]] == [
        [day, "Squat", 1, 140, "tentative · validée"],
        [day, "Squat", 2, 150, "tentative · refusée"],
        [day, "Squat", 3, 145, "tentative"],
    ]
    [squat] = sheet(data, "Records")[1:]
    # The Good Lift is the Competition PR and the e1RM, never a training rep max.
    assert squat[:6] == ["Squat", None, 140, day, 140, None]
