"""Bring a span of days from Garmin into the Athlete's rows.

Heart rate needs no activity on the watch: it records all day, and a Workout knows when it
started and ended.
"""

import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.db import utcnow
from oritank.health.garmin import GarminClient, read_days, read_heart
from oritank.health.models import MEASURES, HealthDay, WorkoutHeart, health_day_id, workout_heart_id
from oritank.models import Athlete
from oritank.ownership import scoped
from oritank.workouts.models import Workout

# Shorter was logged afterwards; longer was left open.
SHORTEST = timedelta(minutes=10)
LONGEST = timedelta(hours=5)
MIN_SAMPLES = 3
# The watch may send the end of a Workout hours later.
SETTLED = timedelta(days=2)


@dataclass(frozen=True)
class Window:
    workout_id: uuid.UUID
    start: datetime
    end: datetime


@dataclass(frozen=True)
class Fetched:
    """How many nights, and how many Workouts got a heart rate."""

    nights: int
    hearts: int


def _windows(db: Session, athlete: Athlete, start: date, end: date) -> list[Window]:
    """The Workouts of these days whose heart rate is still to be read."""
    tz = ZoneInfo(athlete.timezone)
    first = datetime.combine(start, time.min, tz)
    last = datetime.combine(end + timedelta(days=1), time.min, tz)
    known = {
        row.workout_id: row.updated_at
        for row in db.scalars(scoped(select(WorkoutHeart), WorkoutHeart, athlete))
    }
    found = db.scalars(
        scoped(select(Workout), Workout, athlete).where(
            Workout.started_at >= first,
            Workout.started_at < last,
            Workout.finished_at.is_not(None),
        )
    )
    windows = []
    for w in found:
        if not SHORTEST <= w.finished_at - w.started_at <= LONGEST:
            continue
        read_at = known.get(w.id)
        if read_at is None or read_at <= max(w.updated_at, w.finished_at + SETTLED):
            windows.append(Window(w.id, w.started_at, w.finished_at))
    return windows


def fetch(db: Session, athlete: Athlete, garmin: GarminClient, start: date, end: date) -> Fetched:
    """Read ``start`` to ``end`` from Garmin and store it. Commits.

    A measure Garmin no longer gives keeps its stored value: a poor answer erases nothing.
    """
    athlete_id, tz = athlete.id, ZoneInfo(athlete.timezone)
    windows = _windows(db, athlete, start, end)
    dates = sorted({t.astimezone(tz).date() for w in windows for t in (w.start, w.end)})
    db.commit()  # hold no connection while waiting for Garmin

    with ThreadPoolExecutor(max_workers=4) as pool:
        summaries = pool.submit(garmin.daily_summaries, start, end)
        sleep = pool.submit(garmin.sleep, start, end)
        hearts = [pool.submit(garmin.heart_rate, day) for day in dates]
        days = read_days(summaries.result(), sleep.result())
        beats = sorted({point for heart in hearts for point in read_heart(heart.result())})

    days = {day: values for day, values in days.items() if start <= day <= end}
    _store_days(db, athlete_id, days)
    read = sum(_store_heart(db, athlete_id, window, beats) for window in windows)
    db.commit()
    return Fetched(nights=sum("sleep_s" in values for values in days.values()), hearts=read)


def _store_days(db: Session, athlete_id: uuid.UUID, days: dict[date, dict[str, int]]) -> None:
    for day, values in days.items():
        row_id = health_day_id(athlete_id, day)
        row = db.get(HealthDay, row_id)
        if row is None:
            db.add(HealthDay(id=row_id, athlete_id=athlete_id, day=day, **values))
        elif row.deleted_at or any(getattr(row, k) != v for k, v in values.items()):
            row.deleted_at = None
            row.updated_at = utcnow()
            for name, value in values.items():
                setattr(row, name, value)


def _store_heart(
    db: Session, athlete_id: uuid.UUID, window: Window, beats: list[tuple[datetime, int]]
) -> bool:
    inside = [(at, bpm) for at, bpm in beats if window.start <= at <= window.end]
    # The Workout may have been erased for good while Garmin answered.
    if len(inside) < MIN_SAMPLES or db.get(Workout, window.workout_id) is None:
        return False
    row_id = workout_heart_id(window.workout_id)
    row = db.get(WorkoutHeart, row_id)
    if row is None:
        row = WorkoutHeart(id=row_id, athlete_id=athlete_id, workout_id=window.workout_id)
        db.add(row)
    rates = [bpm for _, bpm in inside]
    row.deleted_at = None
    row.updated_at = utcnow()
    row.avg_bpm = round(sum(rates) / len(rates))
    row.max_bpm = max(rates)
    row.samples = [[int((at - window.start).total_seconds()), bpm] for at, bpm in inside]
    return True


def erase(db: Session, athlete: Athlete) -> None:
    """Forget every measure. The emptied rows stay as tombstones, so every device forgets too."""
    now = utcnow()
    for day in db.scalars(scoped(select(HealthDay), HealthDay, athlete)):
        for name in MEASURES:
            setattr(day, name, None)
        day.deleted_at = day.updated_at = now
    for heart in db.scalars(scoped(select(WorkoutHeart), WorkoutHeart, athlete)):
        heart.avg_bpm = heart.max_bpm = None
        heart.samples = []
        heart.deleted_at = heart.updated_at = now
    db.commit()
