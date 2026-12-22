"""The calendar: a Session's planned day, and days off or other activities."""

import pytest

from tests.api_helpers import at, new_id


@pytest.fixture
def week(me):
    program, week = new_id(), new_id()
    assert me.put(f"/api/programs/{program}", json={"name": "Bloc", "updated_at": at(0)}).is_success
    body = {"program_id": program, "position": 0, "updated_at": at(0)}
    assert me.put(f"/api/program-weeks/{week}", json=body).is_success
    return week


def session(week, **extra):
    return {"week_id": week, "position": 0, "updated_at": at(0), **extra}


def test_a_session_has_a_planned_day_or_none(me, week):
    sid = new_id()
    url = f"/api/program-sessions/{sid}"
    assert me.put(url, json=session(week)).json()["planned_on"] is None
    r = me.put(url, json=session(week, planned_on="2026-03-02", updated_at=at(1)))
    assert r.json()["planned_on"] == "2026-03-02"
    rows = me.get("/api/sync/changes").json()["changes"]["program_sessions"]
    assert [r["planned_on"] for r in rows] == ["2026-03-02"]
    r = me.put(url, json=session(week, planned_on=None, updated_at=at(2)))
    assert r.json()["planned_on"] is None
    assert me.put(url, json=session(week, planned_on="demain")).status_code == 422


def test_an_app_from_before_the_calendar_never_erases_the_day(me, week):
    url = f"/api/program-sessions/{new_id()}"
    me.put(url, json=session(week, planned_on="2026-03-02"))
    r = me.put(url, json=session(week, name="Lourd", updated_at=at(5)))
    assert (r.json()["name"], r.json()["planned_on"]) == ("Lourd", "2026-03-02")


def entry(**extra):
    return {"day": "2026-03-04", "kind": "off", "title": None, "updated_at": at(0), **extra}


def test_day_entries_are_synced_and_private(me, other):
    off, run = new_id(), new_id()
    assert me.put(f"/api/day-entries/{off}", json=entry()).json()["kind"] == "off"
    r = me.put(f"/api/day-entries/{run}", json=entry(kind="activity", title="Footing"))
    assert (r.json()["day"], r.json()["title"]) == ("2026-03-04", "Footing")
    assert other.put(f"/api/day-entries/{off}", json=entry(updated_at=at(9))).status_code == 404
    assert other.delete(f"/api/day-entries/{off}").status_code == 404
    assert other.get("/api/sync/changes").json()["changes"]["day_entries"] == []
    assert me.delete(f"/api/day-entries/{off}").status_code == 204
    rows = me.get("/api/sync/changes").json()["changes"]["day_entries"]
    assert [r["title"] for r in rows] == ["Footing"]


@pytest.mark.parametrize(
    "extra", [{"kind": "party"}, {"title": "x" * 81}, {"day": "x"}, {"kind": "activity"}]
)
def test_day_entries_are_checked(me, extra):
    assert me.put(f"/api/day-entries/{new_id()}", json=entry(**extra)).status_code == 422
