"""What the Athlete's watch measured (one row per day, and the heart rate during each Workout),
and the periods they note themselves.

The watch's two tables are owned and pulled by the phone like the training, but only the server
writes them, from Garmin (see ``oritank.health.sync``). Their ids are derived from what a row is
about, so fetching a day again updates its row instead of adding one.
"""

import uuid
from datetime import date

from sqlalchemy import JSON, Date, ForeignKey, Integer
from sqlalchemy.orm import Mapped, mapped_column

from oritank.changes import PulledMixin
from oritank.db import Base, SyncMixin
from oritank.ownership import OwnedMixin

MEASURES = (
    "sleep_s",
    "deep_s",
    "light_s",
    "rem_s",
    "awake_s",
    "sleep_score",
    "resting_bpm",
    "body_battery",
    "steps",
)


def health_day_id(athlete_id: uuid.UUID, day: date) -> uuid.UUID:
    return uuid.uuid5(athlete_id, f"health-day/{day.isoformat()}")


def workout_heart_id(workout_id: uuid.UUID) -> uuid.UUID:
    return uuid.uuid5(workout_id, "workout-heart")


class HealthDay(SyncMixin, OwnedMixin, PulledMixin, Base):
    """One day. The night is the one that ended that morning. Null: not measured."""

    __tablename__ = "health_days"

    day: Mapped[date] = mapped_column(Date)
    sleep_s: Mapped[int | None] = mapped_column(Integer)
    deep_s: Mapped[int | None] = mapped_column(Integer)
    light_s: Mapped[int | None] = mapped_column(Integer)
    rem_s: Mapped[int | None] = mapped_column(Integer)
    awake_s: Mapped[int | None] = mapped_column(Integer)
    sleep_score: Mapped[int | None] = mapped_column(Integer)
    resting_bpm: Mapped[int | None] = mapped_column(Integer)
    # Garmin's own estimate of energy, 0-100: the highest it got that day.
    body_battery: Mapped[int | None] = mapped_column(Integer)
    steps: Mapped[int | None] = mapped_column(Integer)


class Period(SyncMixin, OwnedMixin, PulledMixin, Base):
    """A period the Athlete noted. The dates are emptied when it is deleted."""

    __tablename__ = "periods"

    start_on: Mapped[date | None] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)


class WorkoutHeart(SyncMixin, OwnedMixin, PulledMixin, Base):
    """The heart rate between a Workout's start and end, cut out of the watch's all-day record."""

    __tablename__ = "workout_hearts"

    workout_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workouts.id", ondelete="CASCADE"), index=True
    )
    avg_bpm: Mapped[int | None] = mapped_column(Integer)
    max_bpm: Mapped[int | None] = mapped_column(Integer)
    # [[seconds since the start, bpm], …], oldest first.
    samples: Mapped[list[list[int]]] = mapped_column(JSON, default=list)
