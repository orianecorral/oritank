"""Periods: noted on the phone, synced, private, and emptied when deleted. Dates are invented."""

import uuid

import pytest

from oritank.health.models import Period
from tests.api_helpers import at, new_id


def body(**extra):
    return {"start_on": "2026-03-02", "end_on": None, "updated_at": at(0), **extra}


def rows(client):
    return client.get("/api/sync/changes").json()["changes"]["periods"]


def test_a_period_is_synced_and_private(me, other):
    url = f"/api/periods/{new_id()}"
    assert me.put(url, json=body()).json()["end_on"] is None
    assert me.put(url, json=body(end_on="2026-03-06", updated_at=at(1))).is_success
    assert [(r["start_on"], r["end_on"]) for r in rows(me)] == [("2026-03-02", "2026-03-06")]
    assert rows(other) == []
    assert other.put(url, json=body(updated_at=at(9))).status_code == 404
    assert other.delete(url).status_code == 404
    assert len(rows(me)) == 1


def test_deleting_one_empties_its_dates(me, db):
    pid = new_id()
    me.put(f"/api/periods/{pid}", json=body(end_on="2026-03-06"))
    cursor = me.get("/api/sync/changes").json()["cursor"]
    assert me.delete(f"/api/periods/{pid}").status_code == 204
    assert me.delete(f"/api/periods/{pid}").status_code == 204
    row = db.get(Period, uuid.UUID(pid))
    assert row.deleted_at and row.start_on is None and row.end_on is None
    [pulled] = me.get("/api/sync/changes", params={"cursor": cursor}).json()["changes"]["periods"]
    assert pulled["deleted_at"] and pulled["start_on"] is None


@pytest.mark.parametrize(
    "extra",
    [{"start_on": None}, {"end_on": "2026-03-01"}, {"end_on": "2026-03-22"}, {"flow": "heavy"}],
)
def test_periods_are_checked(me, extra):
    assert me.put(f"/api/periods/{new_id()}", json=body(**extra)).status_code == 422
