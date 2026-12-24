"""Reading the Athlete's own Garmin data. Garmin is faked at the HTTP level; every number is
invented, in the shapes of Garmin's OpenAPI document."""

import logging
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import select

from oritank.api.garmin import get_garmin
from oritank.config import get_settings
from oritank.health.garmin import TOKEN_PATH, GarminClient, read_days, read_heart
from oritank.health.models import HealthDay, WorkoutHeart
from oritank.models import Account
from tests.api_helpers import at, new_id

KEY = "invented-key-123"
DAY = "2026-03-02"  # at(0) is 18:00 UTC that day, 19:00 in Paris
SPAN = {"start": "2026-03-01", "end": "2026-03-03"}
T0 = datetime(2026, 3, 2, 18, 0, tzinfo=UTC)

NIGHT = {
    "calendarDate": DAY,
    "sleepTimeSeconds": 25_920,
    "deepSleepSeconds": 4_000,
    "lightSleepSeconds": 16_000,
    "remSleepSeconds": 5_920,
    "awakeSleepSeconds": 600,
    "sleepScores": {"overall": {"value": 81, "qualifierKey": "GOOD"}},
}
SUMMARY = {
    "calendarDate": DAY,
    "heartRate": {"restingValue": 52},
    "bodyBattery": {"maxValue": 88},
    "movement": {"steps": {"value": 9_214, "goal": 8_000}},
}


def ms(minutes: float) -> int:
    return int((T0 + timedelta(minutes=minutes)).timestamp() * 1000)


class FakeGarmin:
    """Answers like Garmin and remembers what was asked."""

    def __init__(self):
        self.asked: list[tuple[str, dict[str, str]]] = []
        self.auth: list[str] = []
        self.status: dict[str, int] = {}
        self.sleep = [NIGHT]
        self.summaries = {"data": [SUMMARY]}
        self.heart = {
            "calendarDate": DAY,
            "heartRateValues": [[ms(m), 90 + m] for m in range(-10, 80, 2)] + [[ms(80), None]],
        }

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == "personal.connectapi.garmin.com"
        path = request.url.path
        self.asked.append((path, dict(request.url.params)))
        self.auth.append(request.headers["authorization"])
        name = path.rsplit("/", 1)[-1]
        if code := self.status.get(name):
            return httpx.Response(code)
        if path == TOKEN_PATH:
            return httpx.Response(200, text="header.payload.signature\n")
        body = {
            "dailysummaries": self.summaries,
            "dailySleepSummariesByDate": self.sleep,
            "dailyHeartRate": self.heart,
        }[name]
        return httpx.Response(200, json=body)


@pytest.fixture
def garmin(app) -> FakeGarmin:
    fake = FakeGarmin()
    app.dependency_overrides[get_garmin] = lambda: (
        lambda key: GarminClient(key, httpx.MockTransport(fake))
    )
    return fake


@pytest.fixture
def owner(me, db):
    db.get(Account, me.athlete.account_id).can_invite = True
    db.commit()
    return me


def sync(client, **body):
    return client.post("/api/garmin/sync", json={"api_key": KEY, **SPAN, **body})


def workout(client, start=0.0, end: float | None = 60.0) -> str:
    wid = new_id()
    body = {"started_at": at(start), "updated_at": at(start)}
    if end is not None:
        body["finished_at"] = at(end)
    assert client.put(f"/api/workouts/{wid}", json=body).is_success
    return wid


def pulled(client, table: str) -> list[dict]:
    return client.get("/api/sync/changes").json()["changes"][table]


def test_a_sync_brings_the_nights_and_the_heart_of_each_workout(owner, garmin):
    wid = workout(owner)
    assert sync(owner).json() == {"nights": 1, "hearts": 1}
    [day] = pulled(owner, "health_days")
    assert day["day"] == DAY and day["sleep_s"] == 25_920 and day["sleep_score"] == 81
    assert (day["resting_bpm"], day["body_battery"], day["steps"]) == (52, 88, 9_214)
    [heart] = pulled(owner, "workout_hearts")
    assert heart["workout_id"] == wid
    assert (heart["avg_bpm"], heart["max_bpm"]) == (120, 150)  # 90 to 150, only inside
    assert heart["samples"][0] == [0, 90] and heart["samples"][-1] == [3600, 150]
    # The key buys the token; the token reads. Only dates are sent.
    assert garmin.auth[0] == f"ApiKey {KEY}"
    assert set(garmin.auth[1:]) == {"Bearer header.payload.signature"}
    sent = {value for _, params in garmin.asked for value in params.values()}
    assert sent == {SPAN["start"], SPAN["end"], DAY}


def test_the_key_is_neither_stored_nor_logged(owner, garmin, db, caplog):
    caplog.set_level(logging.DEBUG)
    garmin.status["dailyHeartRate"] = 500
    workout(owner)
    answer = sync(owner)
    assert answer.status_code == 502 and answer.json()["detail"] == {"code": "garmin_down"}
    bad = sync(owner, start="2030-01-01")
    assert bad.status_code == 422
    for text in (caplog.text, answer.text, bad.text):
        assert KEY not in text and "payload.signature" not in text


def test_a_second_sync_updates_instead_of_adding(owner, garmin, db):
    workout(owner)
    sync(owner)
    stamp = db.scalars(select(HealthDay.updated_at)).one()
    sync(owner)
    db.expire_all()
    assert db.scalars(select(HealthDay.updated_at)).one() == stamp  # nothing new, nothing sent
    garmin.sleep = [{**NIGHT, "sleepTimeSeconds": 27_000, "deepSleepSeconds": None}]
    garmin.summaries = {"data": []}
    sync(owner)
    [day] = pulled(owner, "health_days")
    # A measure that is missing this time keeps its value.
    assert (day["sleep_s"], day["deep_s"], day["resting_bpm"]) == (27_000, 4_000, 52)


def test_days_stored_before_steps_were_read_get_them(owner, garmin):
    garmin.summaries = {"data": [{k: v for k, v in SUMMARY.items() if k != "movement"}]}
    sync(owner)
    assert pulled(owner, "health_days")[0]["steps"] is None
    garmin.summaries = {"data": [SUMMARY]}
    sync(owner)
    [day] = pulled(owner, "health_days")
    assert (day["steps"], day["resting_bpm"], day["sleep_s"]) == (9_214, 52, 25_920)


def test_a_settled_workout_is_not_asked_for_again(owner, garmin):
    wid = workout(owner)
    sync(owner)
    garmin.asked.clear()
    sync(owner)
    assert not any(path.endswith("dailyHeartRate") for path, _ in garmin.asked)
    # Its times were corrected since: read again.
    later = (datetime.now(UTC) + timedelta(minutes=1)).isoformat()
    body = {"started_at": at(0), "finished_at": at(30), "updated_at": later}
    assert owner.put(f"/api/workouts/{wid}", json=body).is_success
    sync(owner)
    [heart] = pulled(owner, "workout_hearts")
    assert heart["max_bpm"] == 120


@pytest.mark.parametrize("times", [(0, None), (0, 0), (0, 5), (0, 400), (300, 360)])
def test_a_workout_without_a_usable_time_gets_no_heart(owner, garmin, times):
    # Still open, logged afterwards, too short, left open for hours, or the watch was off.
    workout(owner, *times)
    assert sync(owner).json()["hearts"] == 0
    assert pulled(owner, "workout_hearts") == []


def test_a_workout_over_midnight_reads_both_days(owner, garmin):
    workout(owner, 270, 330)  # 23:30 to 00:30 in Paris
    sync(owner)
    asked = [p["date"] for path, p in garmin.asked if path.endswith("dailyHeartRate")]
    assert sorted(asked) == ["2026-03-02", "2026-03-03"]


@pytest.mark.parametrize(
    ("endpoint", "code", "status", "detail"),
    [
        ("token", 401, 400, "garmin_refused"),
        ("token", 403, 400, "garmin_refused"),
        ("token", 429, 503, "garmin_busy"),
        ("token", 500, 502, "garmin_down"),
        ("dailysummaries", 429, 503, "garmin_busy"),
        ("dailysummaries", 400, 502, "garmin_down"),
    ],
)
def test_garmin_saying_no(owner, garmin, db, endpoint, code, status, detail):
    garmin.status[endpoint] = code
    answer = sync(owner)
    assert answer.status_code == status and answer.json()["detail"] == {"code": detail}
    assert db.scalars(select(HealthDay)).all() == []


def test_no_network_and_nonsense_are_reported_as_down(owner, app):
    def broken(request):
        raise httpx.ConnectTimeout("slow", request=request)

    for handler in (broken, lambda _: httpx.Response(200, text="<html>no token</html>")):
        app.dependency_overrides[get_garmin] = lambda h=handler: (
            lambda key: GarminClient(key, httpx.MockTransport(h))
        )
        assert sync(owner).status_code == 502


def test_nothing_measured_is_not_an_error(owner, garmin):
    workout(owner)
    for name in ("dailysummaries", "dailyHeartRate"):
        garmin.status[name] = 404
    garmin.status["dailySleepSummariesByDate"] = 204
    assert sync(owner).json() == {"nights": 0, "hearts": 0}


@pytest.mark.parametrize(
    "body",
    [
        {"api_key": "short"},
        {"api_key": "with a space in it"},
        {"api_key": "line\r\nX-Injected: 1"},
        {"start": "2026-03-04"},
        {"start": "2026-01-01"},
        {"start": "2099-01-01", "end": "2099-01-02"},
    ],
)
def test_bad_requests_never_reach_garmin(owner, garmin, body):
    assert sync(owner, **body).status_code == 422
    assert garmin.asked == []


def test_only_the_owner_may_use_a_key(me, garmin, client):
    assert sync(me).status_code == 403
    assert sync(client).status_code == 401
    assert garmin.asked == []


def test_the_servers_own_key_serves_the_owner_only(owner, other, garmin, monkeypatch, caplog):
    assert owner.get("/api/garmin/config").json() == {"server_key": False}
    off = owner.post("/api/garmin/sync", json=SPAN)
    assert off.status_code == 503 and off.json()["detail"] == {"code": "garmin_off"}
    assert garmin.asked == []
    monkeypatch.setattr(get_settings(), "garmin_api_key", SecretStr(f" {KEY}\n"))
    answer = owner.get("/api/garmin/config")
    assert answer.json() == {"server_key": True} and KEY not in answer.text
    assert owner.post("/api/garmin/sync", json=SPAN).json()["nights"] == 1
    assert garmin.auth[0] == f"ApiKey {KEY}"
    assert KEY not in caplog.text and KEY not in repr(get_settings())
    assert other.get("/api/garmin/config").status_code == 403
    assert other.post("/api/garmin/sync", json=SPAN).status_code == 403


def test_the_measures_are_private(owner, other, garmin):
    workout(owner)
    workout(other)
    sync(owner)
    assert pulled(other, "health_days") == [] and pulled(other, "workout_hearts") == []
    assert other.delete("/api/garmin/data").status_code == 204
    assert len(pulled(owner, "health_days")) == 1


def test_erasing_empties_the_rows_and_a_new_sync_brings_them_back(owner, garmin, db):
    workout(owner)
    sync(owner)
    assert owner.delete("/api/garmin/data").status_code == 204
    db.expire_all()
    day = db.scalars(select(HealthDay)).one()
    heart = db.scalars(select(WorkoutHeart)).one()
    assert day.deleted_at and heart.deleted_at
    assert (day.sleep_s, day.resting_bpm, heart.avg_bpm, heart.samples) == (None, None, None, [])
    assert pulled(owner, "health_days") == []
    assert sync(owner).json() == {"nights": 1, "hearts": 1}
    assert len(pulled(owner, "health_days")) == len(pulled(owner, "workout_hearts")) == 1


def test_readers_take_only_what_they_understand(caplog):
    odd = [
        None,
        {"calendarDate": "soon", "sleepTimeSeconds": 100},
        {"calendarDate": DAY, "sleepTimeSeconds": 0},
        {"calendarDate": "2026-03-03", "sleepTimeSeconds": 20_000, "sleepScores": None},
        {"calendarDate": "2026-03-04", "sleepTimeSeconds": "long", "deepSleepSeconds": 5},
    ]
    summary = {
        "calendarDate": DAY,
        "heartRate": {"restingValue": True},
        "bodyBattery": [],
        "movement": {"steps": 5},
    }
    assert read_days([summary], odd) == {date(2026, 3, 3): {"sleep_s": 20_000}}
    nested = {"heartRateValues": [[[ms(2), 100], [ms(0), 95]], [[ms(4), 999], ["x", 90]]]}
    assert [bpm for _, bpm in read_heart(nested)] == [95, 100]
    for nothing in (None, {}, [], {"heartRateValues": None}):
        assert read_heart(nothing) == [] and read_days(nothing, nothing) == {}
    # A shape that changed is told by its field names, never its values.
    read_days({"somethingElse": [{"secretly": 61}]}, None)
    assert "secretly" not in caplog.text or "61" not in caplog.text
    assert "garmin summaries: unreadable" in caplog.text
