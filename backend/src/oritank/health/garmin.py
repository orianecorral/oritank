"""Garmin's Personal API: read-only access to one person's own Garmin Connect data.

The person creates a key in Garmin Connect. It buys an access token (plain text, valid 24 h),
which reads the data. Nothing here stores or logs either one, and nothing is sent to Garmin
but dates. Paths come from Garmin's own client (github.com/garmin/connect-personal-api-python);
response fields from its OpenAPI document. Every field may be missing or null, so each reader
takes what it understands and leaves the rest out.
"""

import logging
import re
from collections.abc import Callable, Iterable, Iterator
from datetime import UTC, date, datetime
from typing import Any

import httpx

BASE_URL = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"  # noqa: S105
TIMEOUT_S = 20
# Garmin answers at most 28 to 31 days at once, depending on the data.
MAX_DAYS = 28

log = logging.getLogger(__name__)


class GarminRefused(Exception):
    """The key is wrong, revoked or expired."""


class GarminBusy(Exception):
    """Too many requests: try again later."""


class GarminDown(Exception):
    """No answer, or not one that can be read."""


class GarminClient:
    """One visit to Garmin with one key. Use as a context manager."""

    def __init__(self, api_key: str, transport: httpx.BaseTransport | None = None):
        self._http = httpx.Client(base_url=BASE_URL, timeout=TIMEOUT_S, transport=transport)
        self._key = api_key
        self._token = ""

    def __enter__(self) -> "GarminClient":
        try:
            response = self._send("POST", TOKEN_PATH, {"Authorization": f"ApiKey {self._key}"})
            if response.status_code in (400, 401, 403, 404):
                raise GarminRefused
            self._check(response, TOKEN_PATH)
            self._token = response.text.strip()
            if not re.fullmatch(r"[!-~]+", self._token):
                raise GarminDown
        except BaseException:
            self._http.close()
            raise
        return self

    def __exit__(self, *_: object) -> None:
        self._http.close()

    def daily_summaries(self, start: date, end: date) -> Any:
        return self._get("/usersummary-service/v2/dailysummaries", _span(start, end))

    def sleep(self, start: date, end: date) -> Any:
        return self._get("/sleep-service/sleep/dailySleepSummariesByDate", _span(start, end))

    def heart_rate(self, day: date) -> Any:
        """The whole day's heart rate, about one value every two minutes."""
        return self._get("/wellness-service/wellness/dailyHeartRate", {"date": day.isoformat()})

    def _get(self, path: str, params: dict[str, str]) -> Any:
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}
        response = self._send("GET", path, headers, params)
        if response.status_code in (204, 404):
            return None  # nothing measured
        self._check(response, path)
        if not response.content.strip():
            return None
        try:
            return response.json()
        except ValueError:
            raise GarminDown from None

    def _send(
        self, method: str, path: str, headers: dict[str, str], params: dict[str, str] | None = None
    ) -> httpx.Response:
        try:
            return self._http.request(method, path, headers=headers, params=params)
        except httpx.HTTPError as error:
            # The type only: a message could carry the request's headers.
            log.warning("garmin %s: %s", path, type(error).__name__)
            raise GarminDown from None

    @staticmethod
    def _check(response: httpx.Response, path: str) -> None:
        if response.is_success:
            return
        log.warning("garmin %s: HTTP %s", path, response.status_code)
        raise GarminBusy if response.status_code == 429 else GarminDown


GarminFactory = Callable[[str], GarminClient]


def _span(start: date, end: date) -> dict[str, str]:
    return {"startDate": start.isoformat(), "endDate": end.isoformat()}


# --- reading answers --------------------------------------------------------------------------


def _whole(value: Any, low: int, high: int) -> int | None:
    """A plausible number, rounded; anything else is as good as not measured."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    if not low <= value <= high:  # NaN fails too
        return None
    return round(value)


def _at(row: Any, *path: str) -> Any:
    for key in path:
        row = row.get(key) if isinstance(row, dict) else None
    return row


def _rows(body: Any) -> list[dict[str, Any]]:
    """The days of an answer: a list, or an object that holds one."""
    if isinstance(body, dict):
        body = next((v for v in body.values() if isinstance(v, list)), [])
    return [row for row in body if isinstance(row, dict)] if isinstance(body, list) else []


def _day(row: dict[str, Any]) -> date | None:
    try:
        return date.fromisoformat(str(row.get("calendarDate"))[:10])
    except ValueError:
        return None


DAY_S = 86_400


def _sleep_values(row: dict[str, Any]) -> dict[str, int | None]:
    slept = _whole(row.get("sleepTimeSeconds"), 1, DAY_S)
    if slept is None:
        return {}  # a day without a night comes back with zeros
    return {
        "sleep_s": slept,
        "deep_s": _whole(row.get("deepSleepSeconds"), 0, DAY_S),
        "light_s": _whole(row.get("lightSleepSeconds"), 0, DAY_S),
        "rem_s": _whole(row.get("remSleepSeconds"), 0, DAY_S),
        "awake_s": _whole(row.get("awakeSleepSeconds"), 0, DAY_S),
        "sleep_score": _whole(_at(row, "sleepScores", "overall", "value"), 1, 100),
    }


def _summary_values(row: dict[str, Any]) -> dict[str, int | None]:
    return {
        "resting_bpm": _whole(_at(row, "heartRate", "restingValue"), 20, 150),
        "body_battery": _whole(_at(row, "bodyBattery", "maxValue"), 1, 100),
        "steps": _whole(_at(row, "movement", "steps", "value"), 1, 200_000),
    }


def read_days(summaries: Any, sleep: Any) -> dict[date, dict[str, int]]:
    """Each day's measures, days with none left out."""
    days: dict[date, dict[str, int]] = {}
    for name, body, read in (
        ("summaries", summaries, _summary_values),
        ("sleep", sleep, _sleep_values),
    ):
        rows = _rows(body)
        for row in rows:
            day = _day(row)
            known = {k: v for k, v in read(row).items() if v is not None}
            if day is not None and known:
                days.setdefault(day, {}).update(known)
        if body and not any(_day(row) for row in rows):
            log.warning("garmin %s: unreadable, %s", name, _shape(body))
    return days


def _pairs(values: Any) -> Iterator[tuple[Any, Any]]:
    """[time, bpm] pairs, however deep the answer nests them."""
    if not isinstance(values, list):
        return
    if len(values) >= 2 and not isinstance(values[0], list):
        yield values[0], values[1]
        return
    for value in values:
        yield from _pairs(value)


def read_heart(body: Any) -> list[tuple[datetime, int]]:
    """A day's heart rate as (instant, bpm), oldest first."""
    points = []
    for at, bpm in _pairs(_at(body, "heartRateValues")):
        rate = _whole(bpm, 25, 240)
        ms = _whole(at, 10**12, 10**13)
        if rate is not None and ms is not None:
            points.append((datetime.fromtimestamp(ms / 1000, UTC), rate))
    if body and _at(body, "heartRateValues") and not points:
        log.warning("garmin heart rate: unreadable, %s", _shape(body))
    return sorted(points)


def _shape(body: Any) -> str:
    """The field names of an answer, never its values: enough to see what changed."""
    row: Any = body[0] if isinstance(body, list) and body else body
    names: Iterable[str] = row.keys() if isinstance(row, dict) else ()
    return f"{type(body).__name__} {sorted(str(n)[:40] for n in names)[:40]}"
