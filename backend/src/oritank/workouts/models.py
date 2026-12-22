"""Logged training: Workouts, their Exercise blocks and sets, and Weigh-ins.

All four tables are owned (`athlete_id`) and synced (client UUIDs, `updated_at`, tombstones),
and pulled by the phone (`sync_xid`, see `oritank.changes`).
Rows are written on the phone first; the server receives the same rows through per-row PUTs.

* A **block** is always one Exercise. A Superset or an EMOM is a **group** of blocks sharing a
  `group_id`, with `kind` "superset" or "emom" (#30, decision D1). A Superset's round *r* is set
  position *r* in each of its blocks; an EMOM's minute *m* of *k* blocks is block
  ``(m - 1) mod k``, position ``(m - 1) // k``. Every minute has its rows from the start (D3).
* A **Drop Set** is one row per load step at the same `position` (and `side`): `set_type` "drop",
  `drop_step` 0, 1, 2… (D2). Only step 0 feeds PRs.
* An EMOM minute is done (`done_at`), missed (`missed`) or blank (neither).
* A **set** keeps its own `exercise_id` (a plain FK), so history queries never need the block.
* A unilateral set is **two rows** at the same `position`, `side` = "left" and "right";
  `side` is null for a bilateral set. `training_math.pair_sides` folds a pair into its weaker
  side for PRs and e1RM.
* `bodyweight_kg` on a set is a snapshot of the latest Weigh-in, taken when the set is ticked
  done (weighted bodyweight and assisted Exercises only). Later Weigh-ins never change it.
* A **Competition** (#39, decision C1) is a Workout with a `ruleset` (a federation from
  `oritank.rulesets`), a name, a date and the meet's weigh-in bodyweight, and optionally the
  Program whose Attempt Plan it follows. Its lifts are **Attempts**: sets with `set_type`
  "attempt", `position` 0-2 (1st-3rd), judged by `attempt_result` "good" or "no" (null while
  not yet judged). Good Lifts feed Competition PRs and e1RM, never Training PRs (C2).
"""

import uuid
from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from oritank.changes import PulledMixin
from oritank.db import Base, SyncMixin
from oritank.ownership import OwnedMixin

SET_TYPES = ("warmup", "working", "amrap", "drop", "attempt")
ATTEMPT_RESULTS = ("good", "no")
SIDES = ("left", "right")
BLOCK_KINDS = ("exercise", "superset", "emom")


class Workout(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "workouts"

    started_at: Mapped[datetime]
    finished_at: Mapped[datetime | None]
    note: Mapped[str | None] = mapped_column(Text)
    # The Program Session this Workout follows (#33), or null for an ad hoc Workout.
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("program_sessions.id"), index=True
    )
    # A Competition (#39): all four set together, or none for a training Workout.
    ruleset: Mapped[str | None] = mapped_column(String(16))
    competition_name: Mapped[str | None] = mapped_column(String(120))
    competition_date: Mapped[date | None] = mapped_column(Date)
    weigh_in_kg: Mapped[float | None] = mapped_column(Float)
    # The Program whose Attempt Plan this Competition shows (C4).
    program_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("programs.id"), index=True)


class WorkoutBlock(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "workout_blocks"

    workout_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workouts.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(16), default="exercise")
    exercise_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exercises.id"), index=True)
    per_side: Mapped[bool] = mapped_column(Boolean, default=False)
    # The Prescription this block was started from (#33), for prescribed vs done.
    prescription_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("prescriptions.id"), index=True
    )
    # The Superset or EMOM this block belongs to (#30); null for a lone Exercise block.
    group_id: Mapped[uuid.UUID | None] = mapped_column(index=True)
    # An EMOM's length in minutes, the same on every block of its group.
    emom_minutes: Mapped[int | None] = mapped_column(Integer)
    # The Athlete's own words on this Exercise that day, and quick tags such as "pain".
    note: Mapped[str | None] = mapped_column(Text)
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")


class WorkoutSet(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "workout_sets"

    block_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workout_blocks.id", ondelete="CASCADE"), index=True
    )
    exercise_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exercises.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    side: Mapped[str | None] = mapped_column(String(8))
    set_type: Mapped[str] = mapped_column(String(16), default="working")
    load_kg: Mapped[float | None] = mapped_column(Float)
    reps: Mapped[int | None] = mapped_column(Integer)
    duration_s: Mapped[float | None] = mapped_column(Float)
    rpe: Mapped[float | None] = mapped_column(Float)
    uncounted: Mapped[bool] = mapped_column(Boolean, default=False)
    done_at: Mapped[datetime | None]
    bodyweight_kg: Mapped[float | None] = mapped_column(Float)
    drop_step: Mapped[int] = mapped_column(Integer, default=0)
    missed: Mapped[bool] = mapped_column(Boolean, default=False)
    # An Attempt's judgement: "good" (Good Lift), "no" (No Lift) or null while not judged.
    attempt_result: Mapped[str | None] = mapped_column(String(8))
    note: Mapped[str | None] = mapped_column(Text)


class ExerciseNote(SyncMixin, PulledMixin, OwnedMixin, Base):
    """A Cue: a reminder pinned to an Exercise (rack height, grip), shown every time it is done.

    An Exercise may have several, each its own row, so two devices never overwrite each other.
    """

    __tablename__ = "exercise_notes"

    exercise_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exercises.id"), index=True)
    text: Mapped[str] = mapped_column(Text)


class WeighIn(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "weigh_ins"

    measured_on: Mapped[date] = mapped_column(Date)
    bodyweight_kg: Mapped[float] = mapped_column(Float)
