"""POST /api/programs/import (#34): a draft and the matcher's results, nothing written."""

from sqlalchemy import delete, func, select

from oritank.catalog.models import ExerciseAlias
from oritank.catalog.seeding import load_packaged_seed, seed_catalog
from oritank.programs import importer
from oritank.programs.models import Prescription, Program
from tests.import_fixtures import WEEK_HEADER, layout_b_workbook, template_workbook, workbook
from tests.test_catalog_db import SQUAT, entry, make_seed

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def post(client, data: bytes, filename="bloc.xlsx", content_type=XLSX):
    return client.post(
        "/api/programs/import",
        params={"filename": filename},
        content=data,
        headers={"content-type": content_type},
    )


def test_import_needs_a_session(client):
    assert post(client, template_workbook()).status_code == 401


def test_import_returns_the_draft_and_matches_and_writes_nothing(me, db):
    programs_before = db.scalar(select(func.count()).select_from(Program))
    aliases_before = db.scalar(select(func.count()).select_from(ExerciseAlias))
    response = post(me, template_workbook())
    assert response.status_code == 200
    body = response.json()
    assert body["program"] == {
        "name": "Bloc test",
        "note": "Date de début: 2027-01-04\nFédération: Fédé test",
        "competition_name": "Open de test",
        "competition_date": "2027-03-06",
    }
    assert [w["number"] for w in body["weeks"]] == [1, 2]
    first = body["weeks"][0]["sessions"][0]["rows"][0]
    assert first["exercise"] == "Back Squat"
    assert first["percent_min"] == 70
    assert body["issues"] == []
    names = [m["name"] for m in body["matches"]]
    assert names[:3] == ["Back Squat", "Dips lestés", "Rowing"]
    assert len(names) == len(set(names))
    # The tiny test catalog knows "Squat": "Back Squat" is only a close match, never exact.
    squat = body["matches"][0]
    assert squat["exact"] is None
    assert SQUAT["id"] in [c["exercise_id"] for c in squat["candidates"]]
    assert db.scalar(select(func.count()).select_from(Program)) == programs_before
    assert db.scalar(select(func.count()).select_from(Prescription)) == 0
    assert db.scalar(select(func.count()).select_from(ExerciseAlias)) == aliases_before


def test_an_exact_alias_comes_back_exact(me):
    data = workbook(("Semaine 1", [WEEK_HEADER, [1, "Jour 1", "Lower", "squat (opener)", "1 x 1"]]))
    [match] = post(me, data).json()["matches"]
    assert match["exact"]["exercise_id"] == SQUAT["id"]


def test_issues_carry_where_and_what(me):
    body = post(me, layout_b_workbook()).json()
    assert body["issues"] == [
        {
            "code": "orphan_superset",
            "sheet": "Week 3",
            "row": 4,
            "column": None,
            "text": "Lat Pulldown",
        }
    ]
    assert [a["exercise"] for a in body["attempts"]] == ["Muscle-up lesté", "Dips Lestes"]


def test_a_refused_file_is_a_422_with_a_code(me):
    response = post(me, b"not a zip")
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "not_xlsx"}}


def test_an_upload_over_the_cap_is_a_413(me, monkeypatch):
    monkeypatch.setattr(importer, "MAX_UPLOAD_BYTES", 1000)
    response = post(me, template_workbook())
    assert response.status_code == 413
    assert response.json() == {"detail": {"code": "too_large"}}


def test_another_content_type_is_a_415(me):
    response = post(me, template_workbook(), content_type="application/json")
    assert response.status_code == 415


def test_octet_stream_is_accepted(me):
    assert post(me, template_workbook(), content_type="application/octet-stream").status_code == 200


def test_the_file_name_is_optional_and_bounded(me):
    data = workbook(("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "Squat", "3 x 5"]]))
    response = me.post("/api/programs/import", content=data, headers={"content-type": XLSX})
    assert response.json()["program"]["name"] == "Programme"
    assert post(me, data, filename="x" * 300).status_code == 422


def test_another_athletes_alias_never_matches(me, other):
    """The matcher only sees the signed-in Athlete's own Aliases and Exercises."""
    confirmed = other.post(
        "/api/exercises/aliases", json={"exercise_id": SQUAT["id"], "alias": "flexion test"}
    )
    assert confirmed.status_code == 201
    data = workbook(("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "flexion test", "3 x 5"]]))
    [mine] = post(me, data).json()["matches"]
    assert mine["exact"] is None
    [theirs] = post(other, data).json()["matches"]
    assert theirs["exact"]["exercise_id"] == SQUAT["id"]


CHIN = entry("chin", "chin-up", load_kind="bodyweight")
WEIGHTED_CHIN = entry("wchin", "Weighted chin-up", load_kind="weighted_bodyweight")
PUSH = entry("push", "push-up", load_kind="bodyweight")


def matched(client, name, load):
    data = workbook(("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, name, "3 x 5", load]]))
    body = client.post("/api/programs/import", content=data, headers={"content-type": XLSX}).json()
    return body["matches"][0], body["weeks"][0]["sessions"][0]["rows"][0]["load_kg"]


def test_a_loaded_bodyweight_name_is_the_weighted_lift_unless_confirmed(me, db):
    seed_catalog(db, make_seed(SQUAT, CHIN, WEIGHTED_CHIN, PUSH, version="loads"))
    match, load = matched(me, "CHIN-UP", 12)
    assert load == 12
    assert match["exact"]["exercise_id"] == WEIGHTED_CHIN["id"]
    me.post("/api/exercises/aliases", json={"exercise_id": CHIN["id"], "alias": "CHIN-UP"})
    match, _ = matched(me, "CHIN-UP", 12)
    assert match["exact"]["exercise_id"] == CHIN["id"]


def test_the_packaged_catalog_reads_french_coach_names(me, db):
    """Common French spellings match at once, and come back under their French names."""
    db.execute(delete(ExerciseAlias))  # the tiny test catalog's, which the real one reuses
    seed_catalog(db, load_packaged_seed())
    names = {
        "DIPS": "Dips lestés",
        "BENCH PRESS 2CT": "Développé couché pause",
        "TIRAGE HORIZONTAL UNILATERAL": "Tirage horizontal unilatéral poulie",
        "CURL MARTEAU": "Curl marteau haltères",
        "LEG EXTENSION": "Leg extension machine",
        "SINGLE LEG RDL HALTÈRES": "Soulevé de terre une jambe haltères",
        "DEVELOPPE MILITAIRE BARRE": "Développé militaire barre",
        "TIRAGE VERTICAL": "Tirage vertical poulie",
        "MUSCLE-UP DEADSTOP": "Muscle-up départ arrêté",
        "RDL BARRE": "Soulevé de terre roumain barre",
        "EXTENSIONS LOMBAIRES": "Extension lombaire",
        "HOLLOW": "Gainage hollow",
        "Gainage": "Gainage",
        "barbell romanian deadlift": "Soulevé de terre roumain barre",
    }
    results = me.post("/api/exercises/match", json={"names": list(names)}).json()["results"]
    assert {r["name"]: r["exact"] and r["exact"]["name"] for r in results} == names

    # With a load, a bodyweight lift becomes its own weighted version, not a near namesake.
    for written, shown in {
        "EXTENSIONS LOMBAIRES": "Extension lombaire lestée",
        "CHIN-UP": "Chin-up lesté",
        "Tractions pronation": "Traction lestée",
    }.items():
        match, _ = matched(me, written, 12)
        assert match["exact"]["name"] == shown


def test_a_bodyweight_name_stays_exact_without_a_load_or_a_weighted_lift(me, db):
    seed_catalog(db, make_seed(SQUAT, CHIN, WEIGHTED_CHIN, PUSH, version="loads"))
    match, load = matched(me, "Chin-up", None)
    assert (load, match["exact"]["exercise_id"]) == (None, CHIN["id"])
    match, load = matched(me, "Push-up", 12)
    assert (load, match["exact"]["exercise_id"]) == (12, PUSH["id"])
