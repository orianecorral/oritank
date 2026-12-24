"""The Athlete's periods, noted on the phone and synced like the training.

Deleting one empties its dates at once: the row left behind only tells the other devices.
"""

import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Response, status
from pydantic import model_validator

from oritank.api.deps import CurrentAthlete, Db
from oritank.api.logging import _Body, _Out, _upsert
from oritank.health.models import Period
from oritank.ownership import NotFound
from oritank.workouts.sync import tombstone

router = APIRouter(tags=["cycle"])

MAX_DAYS = 20


class PeriodBody(_Body):
    start_on: date
    end_on: date | None = None

    @model_validator(mode="after")
    def in_order(self) -> "PeriodBody":
        if self.end_on and not timedelta(0) <= self.end_on - self.start_on < timedelta(MAX_DAYS):
            raise ValueError(f"a period lasts 1 to {MAX_DAYS} days")
        return self


class PeriodOut(_Out):
    # Null once deleted.
    start_on: date | None
    end_on: date | None


@router.put("/periods/{row_id}")
def put_period(row_id: uuid.UUID, body: PeriodBody, athlete: CurrentAthlete, db: Db) -> PeriodOut:
    return PeriodOut.model_validate(_upsert(db, Period, row_id, athlete, body))


@router.delete("/periods/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_period(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    row = db.get(Period, row_id)
    if row is None or row.athlete_id != athlete.id:
        raise NotFound
    row.start_on = row.end_on = None
    tombstone(db, Period, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
