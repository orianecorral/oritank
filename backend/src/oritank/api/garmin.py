"""The Athlete's own Garmin data (sleep, heart rate, Body Battery, steps).

The key is either the server's own (``ORITANK_GARMIN_API_KEY``), or stays on the phone, which
sends it with each request; the server uses that one and forgets it. Garmin gives such a key for
tools its owner runs for themselves, so only the owner of this oritank may use one.
"""

import uuid
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, SecretStr, model_validator

from oritank.api.deps import CurrentAthlete, Db
from oritank.api.invitations import Owner
from oritank.api.logging import _Out
from oritank.config import get_settings
from oritank.db import utcnow
from oritank.health.garmin import (
    MAX_DAYS,
    GarminBusy,
    GarminClient,
    GarminDown,
    GarminFactory,
    GarminRefused,
)
from oritank.health.sync import erase, fetch

router = APIRouter(prefix="/garmin", tags=["garmin"])


def get_garmin() -> GarminFactory:
    return GarminClient


Garmin = Annotated[GarminFactory, Depends(get_garmin)]


class SyncBody(BaseModel):
    # Absent: the server's own.
    api_key: SecretStr | None = Field(default=None, min_length=8, max_length=4096)
    start: date
    end: date

    @model_validator(mode="after")
    def checked(self) -> "SyncBody":
        if self.api_key and not all("!" <= c <= "~" for c in self.api_key.get_secret_value()):
            raise ValueError("not a key")
        if not timedelta(0) <= self.end - self.start < timedelta(days=MAX_DAYS):
            raise ValueError(f"between 1 and {MAX_DAYS} days")
        if self.start.year < 2010 or self.end > utcnow().date() + timedelta(days=1):
            raise ValueError("not days to ask for")
        return self


class ConfigOut(BaseModel):
    server_key: bool


class SyncOut(BaseModel):
    nights: int
    hearts: int


class HealthDayOut(_Out):
    day: date
    sleep_s: int | None
    deep_s: int | None
    light_s: int | None
    rem_s: int | None
    awake_s: int | None
    sleep_score: int | None
    resting_bpm: int | None
    body_battery: int | None
    steps: int | None


class WorkoutHeartOut(_Out):
    workout_id: uuid.UUID
    avg_bpm: int | None
    max_bpm: int | None
    samples: list[list[int]]


def _server_key() -> str:
    return get_settings().garmin_api_key.get_secret_value().strip()


@router.get("/config")
def config(_: Owner) -> ConfigOut:
    return ConfigOut(server_key=bool(_server_key()))


@router.post("/sync")
def sync(body: SyncBody, _: Owner, athlete: CurrentAthlete, db: Db, connect: Garmin) -> SyncOut:
    key = body.api_key.get_secret_value() if body.api_key else _server_key()
    if not key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, {"code": "garmin_off"})
    try:
        with connect(key) as garmin:
            done = fetch(db, athlete, garmin, body.start, body.end)
    # Never a 401: the phone would take it for its own session and sign out.
    except GarminRefused:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, {"code": "garmin_refused"}) from None
    except GarminBusy:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, {"code": "garmin_busy"}) from None
    except GarminDown:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, {"code": "garmin_down"}) from None
    return SyncOut(nights=done.nights, hearts=done.hearts)


@router.delete("/data", status_code=status.HTTP_204_NO_CONTENT)
def erase_data(athlete: CurrentAthlete, db: Db) -> Response:
    erase(db, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
