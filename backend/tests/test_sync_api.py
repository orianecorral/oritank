"""The pull side of sync: ``GET /api/sync/changes`` and the ``sync_xid`` stamp behind it.

These tests need real commits: the cursor is built from Postgres transaction ids, and the
usual ``db`` fixture runs a whole test inside one rolled-back transaction. So they run on
their own database, where every request commits, and empty it after each test.
"""

import re
import uuid
from collections.abc import Iterator
from datetime import date, timedelta

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session

from oritank.api.sync import SYNCED
from oritank.catalog.seeding import seed_catalog
from oritank.changes import track_ddl, untrack_ddl
from oritank.db import get_db
from oritank.health.models import HealthDay, WorkoutHeart
from oritank.main import create_app
from tests.api_helpers import at, new_id, sign_in
from tests.conftest import alembic_config, fresh_database
from tests.test_catalog_db import BENCH, PAUSE, SQUAT, make_seed

TABLES = [t.name for t in SYNCED]


@pytest.fixture(scope="session")
def live_engine(server_uri) -> Iterator[Engine]:
    url = fresh_database(server_uri, "oritank_sync_test")
    command.upgrade(alembic_config(url), "head")
    eng = create_engine(url)
    yield eng
    eng.dispose()


@pytest.fixture
def live_db(live_engine) -> Iterator[Session]:
    with Session(live_engine) as session:
        seed_catalog(session, make_seed(BENCH, SQUAT, PAUSE))
        session.commit()
        yield session
    with live_engine.begin() as conn:
        conn.execute(text("TRUNCATE accounts, exercises, exercise_aliases CASCADE"))


@pytest.fixture
def live_app(live_engine, live_db):
    app = create_app()

    def per_request() -> Iterator[Session]:
        with Session(live_engine) as session:
            yield session

    app.dependency_overrides[get_db] = per_request
    return app


@pytest.fixture
def me(live_app, live_db, live_engine) -> TestClient:
    client = sign_in(live_app, live_db, "me@example.com")
    client.engine = live_engine  # type: ignore[attr-defined]
    return client


@pytest.fixture
def other(live_app, live_db, live_engine, me) -> TestClient:
    client = sign_in(live_app, live_db, "other@example.com")
    client.engine = live_engine  # type: ignore[attr-defined]
    return client


def pull(client: TestClient, cursor: str | None = None, limit: int | None = None) -> dict:
    params: dict = {}
    if cursor is not None:
        params["cursor"] = cursor
    if limit is not None:
        params["limit"] = limit
    response = client.get("/api/sync/changes", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def ids(page: dict, table: str) -> set[str]:
    return {row["id"] for row in page["changes"][table]}


def plan_one(client: TestClient, exercise_id: str) -> dict[str, str]:
    """A Program with one Week, Session and Prescription, an Attempt Plan row, and the
    Exercise's Reference Max (a new row each call, as from a new phone)."""
    pid, week, ses, rx, ref, att = (new_id() for _ in range(6))
    put = client.put
    assert put(f"/api/programs/{pid}", json={"name": "Bloc", "updated_at": at(0)}).is_success
    body = {"program_id": pid, "position": 0, "updated_at": at(0)}
    assert put(f"/api/program-weeks/{week}", json=body).is_success
    assert put(
        f"/api/program-sessions/{ses}", json={"week_id": week, "position": 0, "updated_at": at(0)}
    ).is_success
    body = {"session_id": ses, "position": 0, "exercise_id": exercise_id, "sets": 3}
    assert put(f"/api/prescriptions/{rx}", json={**body, "updated_at": at(0)}).is_success
    body = {"exercise_id": exercise_id, "max_kg": 120, "updated_at": at(len(_REF_CALLS))}
    _REF_CALLS.append(ref)
    assert put(f"/api/reference-maxes/{ref}", json=body).json()["id"] == ref
    body = {"program_id": pid, "exercise_id": exercise_id, "position": 0, "updated_at": at(0)}
    assert put(f"/api/attempt-plans/{att}", json=body).is_success
    return {
        "programs": pid,
        "program_weeks": week,
        "program_sessions": ses,
        "prescriptions": rx,
        "reference_maxes": ref,
        "attempt_plans": att,
    }


_REF_CALLS: list[str] = []


def measure_one(client: TestClient, workout_id: str) -> dict[str, str]:
    """A night and a Workout's heart rate, as the server writes them from Garmin."""
    day = date(2026, 3, 2) + timedelta(days=len(_REF_CALLS))
    owned = {"athlete_id": client.athlete.id}
    with Session(client.engine) as db:
        night = HealthDay(day=day, sleep_s=25_000, **owned)
        heart = WorkoutHeart(
            workout_id=uuid.UUID(workout_id), avg_bpm=110, max_bpm=150, samples=[[0, 95]], **owned
        )
        db.add_all([night, heart])
        db.commit()
        return {"health_days": str(night.id), "workout_hearts": str(heart.id)}


def log_one(client: TestClient, exercise_id: str = SQUAT["id"]) -> dict[str, str]:
    """A Program (see ``plan_one``) and a Workout following its Session, with one block, one
    set, and a Weigh-in."""
    planned = plan_one(client, exercise_id)
    wid, bid, sid, weigh = new_id(), new_id(), new_id(), new_id()
    put = client.put
    workout = {"started_at": at(0), "updated_at": at(0), "session_id": planned["program_sessions"]}
    assert put(f"/api/workouts/{wid}", json=workout).is_success
    block = {"workout_id": wid, "position": 0, "exercise_id": exercise_id, "updated_at": at(0)}
    assert put(f"/api/workout-blocks/{bid}", json=block).is_success
    a_set = {"block_id": bid, "exercise_id": exercise_id, "position": 0, "updated_at": at(0)}
    assert put(f"/api/workout-sets/{sid}", json=a_set).is_success
    weigh_in = {"measured_on": "2026-03-02", "bodyweight_kg": 80, "updated_at": at(0)}
    assert put(f"/api/weigh-ins/{weigh}", json=weigh_in).is_success
    fid, cid = new_id(), new_id()
    file = {"content_type": "video/mp4", "size_bytes": 32, "updated_at": at(0)}
    assert put(f"/api/video-files/{fid}", json=file).is_success
    clip = {"file_id": fid, "set_id": sid, "trim_start_s": 0, "trim_end_s": 5, "updated_at": at(0)}
    assert put(f"/api/lift-videos/{cid}", json=clip).is_success
    note = new_id()
    body = {"exercise_id": exercise_id, "text": "Rack 14", "updated_at": at(0)}
    assert put(f"/api/exercise-notes/{note}", json=body).is_success
    entry = new_id()
    body = {"day": "2026-03-04", "kind": "off", "updated_at": at(0)}
    assert put(f"/api/day-entries/{entry}", json=body).is_success
    period = new_id()
    body = {"start_on": "2026-03-02", "updated_at": at(0)}
    assert put(f"/api/periods/{period}", json=body).is_success
    review = new_id()
    body = {"set_id": sid, "movement": "squat", "reps": [{"at_s": 1, "lasts_s": 2}]}
    assert put(f"/api/rep-reviews/{review}", json={**body, "updated_at": at(0)}).is_success
    return {
        "periods": period,
        "rep_reviews": review,
        "exercise_notes": note,
        "day_entries": entry,
        "video_files": fid,
        "lift_videos": cid,
        "workouts": wid,
        "workout_blocks": bid,
        "workout_sets": sid,
        "weigh_ins": weigh,
        **measure_one(client, wid),
        **planned,
    }


def test_the_registry_is_parent_first():
    # Programs (#33) and Lift Videos (#40) were appended: a cursor names its table by index.
    assert TABLES == [
        "workouts",
        "workout_blocks",
        "workout_sets",
        "weigh_ins",
        "programs",
        "program_weeks",
        "program_sessions",
        "prescriptions",
        "reference_maxes",
        "attempt_plans",
        "video_files",
        "lift_videos",
        "exercise_notes",
        "day_entries",
        "health_days",
        "workout_hearts",
        "periods",
        "rep_reviews",
    ]


def test_pull_needs_a_session(live_app):
    assert (
        TestClient(live_app, base_url="https://testserver").get("/api/sync/changes").status_code
        == 401
    )


def test_the_first_pull_brings_every_live_row(me):
    logged = log_one(me)
    page = pull(me)
    assert page["more"] is False
    for table in TABLES:
        assert ids(page, table) == {logged[table]}
    row = page["changes"]["workout_sets"][0]
    assert row["deleted_at"] is None
    assert row["block_id"] == logged["workout_blocks"] and row["exercise_id"] == SQUAT["id"]


def test_a_pull_with_the_cursor_brings_only_what_changed_since(me):
    first = log_one(me)
    cursor = pull(me)["cursor"]
    assert all(not rows for rows in pull(me, cursor)["changes"].values())

    second = log_one(me)
    body = {"measured_on": "2026-03-03", "bodyweight_kg": 81, "updated_at": at(5)}
    assert me.put(f"/api/weigh-ins/{first['weigh_ins']}", json=body).is_success
    page = pull(me, cursor)
    assert ids(page, "workouts") == {second["workouts"]}
    assert ids(page, "weigh_ins") == {first["weigh_ins"], second["weigh_ins"]}


def test_an_ignored_older_edit_is_not_a_change(me):
    logged = log_one(me)
    cursor = pull(me)["cursor"]
    stale = {"started_at": at(0), "updated_at": at(-10)}
    assert me.put(f"/api/workouts/{logged['workouts']}", json=stale).is_success
    assert ids(pull(me, cursor), "workouts") == set()


def test_tombstones_come_through_later_pulls_with_the_cascade(me):
    logged = log_one(me)
    cursor = pull(me)["cursor"]
    assert me.delete(f"/api/workouts/{logged['workouts']}").status_code == 204
    page = pull(me, cursor)
    for table in ("workouts", "workout_blocks", "workout_sets"):
        [row] = page["changes"][table]
        assert row["id"] == logged[table] and row["deleted_at"] is not None
    assert page["changes"]["weigh_ins"] == []


def test_the_first_pull_leaves_tombstones_out(me):
    logged = log_one(me)
    me.delete(f"/api/weigh-ins/{logged['weigh_ins']}")
    assert ids(pull(me), "weigh_ins") == set()


def test_a_merged_exercise_comes_back_resolved(me):
    assert me.post(f"/api/exercises/{PAUSE['id']}/merge", json={"into_id": SQUAT["id"]}).is_success
    logged = log_one(me, exercise_id=PAUSE["id"])
    page = pull(me)
    [row] = page["changes"]["workout_sets"]
    assert row["id"] == logged["workout_sets"] and row["exercise_id"] == SQUAT["id"]
    assert page["changes"]["workout_blocks"][0]["exercise_id"] == SQUAT["id"]


def test_paging_returns_every_row_once(me):
    logged = [log_one(me) for _ in range(3)]
    seen: dict[str, list[str]] = {t: [] for t in TABLES}
    cursor, pages = None, 0
    while True:
        page = pull(me, cursor, limit=2)
        pages += 1
        for table in TABLES:
            seen[table] += [row["id"] for row in page["changes"][table]]
        assert sum(len(rows) for rows in page["changes"].values()) <= 2
        cursor = page["cursor"]
        if not page["more"]:
            break
    assert pages >= 6
    for table in TABLES:
        if table == "reference_maxes":  # one live per Exercise: each newer one replaced the last
            assert seen[table] == [logged[-1][table]]
        else:
            assert sorted(seen[table]) == sorted(row[table] for row in logged)
    assert all(not rows for rows in pull(me, cursor)["changes"].values())


def test_a_row_changed_while_paging_is_not_lost(me):
    logged = [log_one(me) for _ in range(2)]
    first = pull(me, limit=1)
    assert first["more"] is True
    # Edit a Weigh-in the paging has not reached yet, then finish paging.
    body = {"measured_on": "2026-03-04", "bodyweight_kg": 79, "updated_at": at(9)}
    assert me.put(f"/api/weigh-ins/{logged[0]['weigh_ins']}", json=body).is_success
    cursor, weights = first["cursor"], {}
    while True:
        page = pull(me, cursor, limit=1)
        weights.update({r["id"]: r["bodyweight_kg"] for r in page["changes"]["weigh_ins"]})
        cursor = page["cursor"]
        if not page["more"]:
            break
    assert weights[logged[0]["weigh_ins"]] == 79


def test_program_rows_and_session_links_come_through(me):
    logged = log_one(me)
    page = pull(me)
    assert page["changes"]["workouts"][0]["session_id"] == logged["program_sessions"]
    assert page["changes"]["programs"][0]["name"] == "Bloc"
    cursor = page["cursor"]
    me.delete(f"/api/programs/{logged['programs']}")
    later = pull(me, cursor)["changes"]
    for table in ("programs", "program_weeks", "program_sessions", "prescriptions"):
        [row] = later[table]
        assert row["deleted_at"] is not None
    assert later["attempt_plans"][0]["deleted_at"] is not None
    assert later["reference_maxes"] == []  # not part of a Program


def test_a_competition_and_its_attempts_come_through(me):
    wid, bid, sid = new_id(), new_id(), new_id()
    body = {
        "started_at": at(0),
        "updated_at": at(0),
        "ruleset": "final_rep",
        "competition_name": "Open de test",
        "competition_date": "2026-05-09",
        "weigh_in_kg": 70.5,
    }
    assert me.put(f"/api/workouts/{wid}", json=body).status_code == 200
    blk = {"workout_id": wid, "position": 0, "exercise_id": SQUAT["id"], "updated_at": at(0)}
    assert me.put(f"/api/workout-blocks/{bid}", json=blk).status_code == 200
    attempt = {
        "block_id": bid,
        "exercise_id": SQUAT["id"],
        "position": 0,
        "set_type": "attempt",
        "reps": 1,
        "load_kg": 120,
        "attempt_result": "good",
        "done_at": at(1),
        "updated_at": at(1),
    }
    assert me.put(f"/api/workout-sets/{sid}", json=attempt).status_code == 200
    changes = pull(me)["changes"]
    [workout] = changes["workouts"]
    assert (workout["ruleset"], workout["competition_name"], workout["weigh_in_kg"]) == (
        "final_rep",
        "Open de test",
        70.5,
    )
    [row] = changes["workout_sets"]
    assert (row["set_type"], row["attempt_result"]) == ("attempt", "good")


def test_cross_athlete_rows_never_come_through(me, other):
    log_one(other)
    mine = log_one(me)
    page = pull(me)
    for table in TABLES:
        assert ids(page, table) == {mine[table]}
    theirs = pull(other)
    for table in TABLES:
        assert mine[table] not in ids(theirs, table)


def test_a_cursor_is_bound_to_nothing_but_rows_you_own(me, other):
    """A cursor taken by one Athlete and replayed by another still shows only their rows."""
    log_one(me)
    cursor = pull(other)["cursor"]
    log_one(me)
    assert all(not rows for rows in pull(other, cursor)["changes"].values())


@pytest.mark.parametrize(
    "cursor",
    [
        "",
        "garbage",
        "s.-1",
        "s.1.2",
        "p.1.2.99.3." + new_id(),
        "p.1.2.0.3.not-a-uuid",
        "s." + "9" * 40,
        "s." + "9" * 19,  # well-formed, but no real xid is that large
        "p.1.2.0." + "9" * 19 + "." + new_id(),
    ],
)
def test_a_malformed_cursor_is_a_422(me, cursor):
    assert me.get("/api/sync/changes", params={"cursor": cursor}).status_code == 422


@pytest.mark.parametrize("limit", [0, -1, 5001, "x"])
def test_an_out_of_range_limit_is_a_422(me, limit):
    assert me.get("/api/sync/changes", params={"limit": limit}).status_code == 422


def test_the_cursor_is_opaque_text(me):
    cursor = pull(me)["cursor"]
    assert re.fullmatch(r"s\.\d+", cursor)


@pytest.mark.parametrize("name", ["", "Workouts", "x; DROP TABLE accounts", "a" * 60])
def test_the_ddl_helpers_take_plain_table_names_only(name):
    with pytest.raises(ValueError, match="plain table name"):
        track_ddl(name)
    with pytest.raises(ValueError, match="plain table name"):
        untrack_ddl(name)


def test_the_ddl_helpers_cover_column_index_and_trigger():
    ddl = " ".join(track_ddl("programs"))
    assert "ADD COLUMN sync_xid" in ddl and "ix_programs_athlete_sync" in ddl
    assert "TRIGGER programs_sync_xid" in ddl
    assert "DROP TRIGGER programs_sync_xid" in " ".join(untrack_ddl("programs"))
