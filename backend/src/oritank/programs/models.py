"""Planned training: Programs, their Weeks, Sessions and Prescriptions, Reference Maxes and
Attempt Plans.

Every table is owned (`athlete_id`) and synced like the logging tables (client UUIDs,
`updated_at`, tombstones): the phone edits a Program in Dexie first and sends each row with a
per-row PUT (``oritank.workouts.sync``) and pulls changes through ``GET /api/sync/changes``.

* A **Week** is numbered by `position` (week 1 = 0) and may carry a phase label.
* A **Session** is numbered by `position` within its Week (day 1 = 0), with an optional
  `weekday` (0 = Monday) and the calendar day it is planned on (`planned_on`), which only the
  Athlete sets or moves.
* A **Prescription**'s intensity columns are independent and may coexist (decision D2):
  `percent_min`/`percent_max` (% Reference Max), `rpe_min`/`rpe_max`, and `load_kg`, an
  explicit load that wins over the percentage. `load_kg` uses the Exercise's load semantics
  (added kg for weighted bodyweight, assistance for assisted).
* A **Reference Max** is per Athlete and Exercise (decision D3), one live row each, typed in the
  same load semantics; the app suggests one from e1RM and never sets it on its own.
* Loads are never adjusted automatically: nothing here is written by the server on its own.
"""

import uuid
from datetime import date

from sqlalchemy import Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from oritank.changes import PulledMixin
from oritank.db import Base, SyncMixin
from oritank.ownership import OwnedMixin


class Program(SyncMixin, OwnedMixin, PulledMixin, Base):
    __tablename__ = "programs"

    name: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str | None] = mapped_column(Text)
    competition_name: Mapped[str | None] = mapped_column(String(120))
    competition_date: Mapped[date | None] = mapped_column(Date)


class ProgramWeek(SyncMixin, OwnedMixin, PulledMixin, Base):
    __tablename__ = "program_weeks"

    program_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("programs.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    phase: Mapped[str | None] = mapped_column(String(40))


class ProgramSession(SyncMixin, OwnedMixin, PulledMixin, Base):
    __tablename__ = "program_sessions"

    week_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("program_weeks.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    weekday: Mapped[int | None] = mapped_column(Integer)
    name: Mapped[str | None] = mapped_column(String(80))
    planned_on: Mapped[date | None] = mapped_column(Date)


class Prescription(SyncMixin, OwnedMixin, PulledMixin, Base):
    __tablename__ = "prescriptions"

    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("program_sessions.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    exercise_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exercises.id"), index=True)
    sets: Mapped[int] = mapped_column(Integer)
    reps_min: Mapped[int | None] = mapped_column(Integer)
    reps_max: Mapped[int | None] = mapped_column(Integer)
    amrap: Mapped[bool] = mapped_column(Boolean, default=False)
    per_side: Mapped[bool] = mapped_column(Boolean, default=False)
    percent_min: Mapped[float | None] = mapped_column(Float)
    percent_max: Mapped[float | None] = mapped_column(Float)
    rpe_min: Mapped[float | None] = mapped_column(Float)
    rpe_max: Mapped[float | None] = mapped_column(Float)
    load_kg: Mapped[float | None] = mapped_column(Float)
    emom_minutes: Mapped[int | None] = mapped_column(Integer)
    superset_group: Mapped[str | None] = mapped_column(String(8))
    note: Mapped[str | None] = mapped_column(Text)


class DayEntry(SyncMixin, OwnedMixin, PulledMixin, Base):
    """Something on a calendar day that is not a Session: a day off, or another activity."""

    __tablename__ = "day_entries"

    day: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(10))
    title: Mapped[str | None] = mapped_column(String(80))


class ReferenceMax(SyncMixin, OwnedMixin, PulledMixin, Base):
    __tablename__ = "reference_maxes"
    __table_args__ = (
        # PulledMixin's index, restated since this model has its own table args.
        Index("ix_reference_maxes_athlete_sync", "athlete_id", "sync_xid", "id"),
        # One live Reference Max per Athlete and Exercise; tombstones do not count.
        Index(
            "uq_reference_maxes_live",
            "athlete_id",
            "exercise_id",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )

    exercise_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exercises.id"), index=True)
    max_kg: Mapped[float] = mapped_column(Float)


class AttemptPlan(SyncMixin, OwnedMixin, PulledMixin, Base):
    __tablename__ = "attempt_plans"

    program_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("programs.id", ondelete="CASCADE"), index=True
    )
    exercise_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exercises.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    opener_kg: Mapped[float | None] = mapped_column(Float)
    second_kg: Mapped[float | None] = mapped_column(Float)
    third_kg: Mapped[float | None] = mapped_column(Float)
    rules: Mapped[str | None] = mapped_column(Text)
