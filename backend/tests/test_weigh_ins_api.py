"""Weigh-ins: per-row idempotent PUT upserts, tombstoning DELETE, newest-first GET."""

import pytest

from tests.api_helpers import at, new_id


def weigh_in(**extra):
    body = {"measured_on": "2026-03-02", "bodyweight_kg": 72.5, "updated_at": at(0)}
    body.update(extra)
    return body


def test_weigh_ins_need_a_session(client):
    assert client.get("/api/weigh-ins").status_code == 401
    assert client.put(f"/api/weigh-ins/{new_id()}", json=weigh_in()).status_code == 401


def test_a_put_creates_then_is_idempotent(me):
    wid = new_id()
    first = me.put(f"/api/weigh-ins/{wid}", json=weigh_in(created_at=at(-1)))
    assert first.status_code == 200
    body = first.json()
    assert body["id"] == wid
    assert (body["measured_on"], body["bodyweight_kg"]) == ("2026-03-02", 72.5)
    assert body["created_at"].startswith("2026-03-02T17:59")
    again = me.put(f"/api/weigh-ins/{wid}", json=weigh_in(created_at=at(-1)))
    assert again.json() == body
    assert [w["id"] for w in me.get("/api/weigh-ins").json()] == [wid]


def test_the_latest_edit_wins(me):
    wid = new_id()
    me.put(f"/api/weigh-ins/{wid}", json=weigh_in(updated_at=at(5)))
    stale = me.put(f"/api/weigh-ins/{wid}", json=weigh_in(bodyweight_kg=99, updated_at=at(1)))
    assert stale.status_code == 200 and stale.json()["bodyweight_kg"] == 72.5
    newer = me.put(f"/api/weigh-ins/{wid}", json=weigh_in(bodyweight_kg=73, updated_at=at(9)))
    assert newer.json()["bodyweight_kg"] == 73


def test_a_future_updated_at_is_clamped_to_now(me):
    wid = new_id()
    body = me.put(f"/api/weigh-ins/{wid}", json=weigh_in(updated_at="2999-01-01T00:00:00Z"))
    assert body.json()["updated_at"] < "2999"


def test_a_delete_tombstones_and_sticks(me):
    wid = new_id()
    me.put(f"/api/weigh-ins/{wid}", json=weigh_in())
    assert me.delete(f"/api/weigh-ins/{wid}").status_code == 204
    assert me.delete(f"/api/weigh-ins/{wid}").status_code == 204
    assert me.get("/api/weigh-ins").json() == []
    late = me.put(f"/api/weigh-ins/{wid}", json=weigh_in(updated_at=at(60)))
    assert late.status_code == 404
    assert me.delete(f"/api/weigh-ins/{new_id()}").status_code == 404


def test_weigh_ins_list_newest_first(me):
    a, b, c = new_id(), new_id(), new_id()
    me.put(f"/api/weigh-ins/{a}", json=weigh_in(measured_on="2026-03-01"))
    me.put(f"/api/weigh-ins/{b}", json=weigh_in(measured_on="2026-03-05", created_at=at(1)))
    me.put(f"/api/weigh-ins/{c}", json=weigh_in(measured_on="2026-03-05", created_at=at(9)))
    assert [w["id"] for w in me.get("/api/weigh-ins").json()] == [c, b, a]


@pytest.mark.parametrize(
    "bad",
    [
        {"bodyweight_kg": 0},
        {"bodyweight_kg": -3},
        {"bodyweight_kg": 501},
        {"measured_on": "not a date"},
        {"updated_at": "2026-03-02T18:00:00"},  # naive: no time zone
        {"surprise": 1},
    ],
)
def test_weigh_ins_are_validated(me, bad):
    assert me.put(f"/api/weigh-ins/{new_id()}", json=weigh_in(**bad)).status_code == 422


def test_another_athletes_weigh_in_is_a_404(me, other):
    wid = new_id()
    me.put(f"/api/weigh-ins/{wid}", json=weigh_in())
    assert other.put(f"/api/weigh-ins/{wid}", json=weigh_in(updated_at=at(9))).status_code == 404
    assert other.delete(f"/api/weigh-ins/{wid}").status_code == 404
    assert other.get("/api/weigh-ins").json() == []
    assert me.get("/api/weigh-ins").json()[0]["bodyweight_kg"] == 72.5
