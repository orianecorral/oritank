from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, field_validator

from oritank.api.deps import CurrentAthlete, Db

router = APIRouter(prefix="/athlete", tags=["athlete"])


def known_timezone(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError("unknown timezone") from exc
    return value


class Settings(BaseModel):
    language: str
    units: str
    timezone: str


class SettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Literal["fr", "en"] | None = None
    units: Literal["kg"] | None = None  # loads are always stored in kg
    timezone: str | None = None

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, value: str | None) -> str | None:
        return value if value is None else known_timezone(value)


def _settings(athlete) -> Settings:
    return Settings(language=athlete.language, units=athlete.units, timezone=athlete.timezone)


@router.get("/settings")
def get_settings(athlete: CurrentAthlete) -> Settings:
    return _settings(athlete)


@router.patch("/settings")
def update_settings(body: SettingsPatch, athlete: CurrentAthlete, db: Db) -> Settings:
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(athlete, field, value)
    db.commit()
    return _settings(athlete)
