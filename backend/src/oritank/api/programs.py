"""Programs API: Programs, Weeks, Sessions, Prescriptions, Attempt Plans and Reference Maxes.

The phone edits a Program in Dexie first and sends each row with these per-row routes, under
the same rules as the logging tables (``oritank.workouts.sync``): idempotent PUT upserts by
client UUID, the latest ``updated_at`` wins per row, DELETE tombstones and cascades down
(Program → Weeks → Sessions → Prescriptions, Program → Attempt Plans), and deletes stick.
Every parent and every Exercise is checked against the signed-in Athlete: anything else is
a 404. The server never changes a load on its own.
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Response, status
from pydantic import Field, field_validator, model_validator
from sqlalchemy import select, update

from oritank.api.deps import CurrentAthlete, Db
from oritank.api.logging import MAX_LOAD_KG, MAX_POSITION, _Body, _Out, _upsert, _visible_exercise
from oritank.catalog import personal
from oritank.db import utcnow
from oritank.ownership import get_owned, scoped
from oritank.programs.models import (
    AttemptPlan,
    DayEntry,
    Prescription,
    Program,
    ProgramSession,
    ProgramWeek,
    ReferenceMax,
)
from oritank.workouts.sync import tombstone, tombstone_where, upsert

router = APIRouter(tags=["programs"])

MAX_TEXT = 2000
Position = Annotated[int, Field(ge=0, le=MAX_POSITION)]
Load = Annotated[float, Field(ge=0, le=MAX_LOAD_KG)]


def _rpe(value: float | None) -> float | None:
    if value is not None and not (6 <= value <= 10 and (value * 2).is_integer()):
        raise ValueError("RPE is 6 to 10 in half steps")
    return value


def _ordered(low, high, what: str) -> None:
    if low is not None and high is not None and high < low:
        raise ValueError(f"{what}: the maximum is below the minimum")


# --- bodies and outputs ----------------------------------------------------------------------


class ProgramBody(_Body):
    name: str = Field(min_length=1, max_length=120)
    active: bool = False
    note: str | None = Field(default=None, max_length=MAX_TEXT)
    competition_name: str | None = Field(default=None, max_length=120)
    competition_date: date | None = None


class ProgramOut(_Out):
    name: str
    active: bool
    note: str | None
    competition_name: str | None
    competition_date: date | None


class WeekBody(_Body):
    program_id: uuid.UUID
    position: Position
    phase: str | None = Field(default=None, max_length=40)


class WeekOut(_Out):
    program_id: uuid.UUID
    position: int
    phase: str | None


class SessionBody(_Body):
    week_id: uuid.UUID
    position: Position
    weekday: int | None = Field(default=None, ge=0, le=6)
    name: str | None = Field(default=None, max_length=80)
    planned_on: date | None = None


class SessionOut(_Out):
    week_id: uuid.UUID
    position: int
    weekday: int | None
    name: str | None
    planned_on: date | None


class PrescriptionBody(_Body):
    session_id: uuid.UUID
    position: Position
    exercise_id: uuid.UUID
    sets: int = Field(ge=1, le=99)
    reps_min: int | None = Field(default=None, ge=0, le=999)
    reps_max: int | None = Field(default=None, ge=0, le=999)
    amrap: bool = False
    per_side: bool = False
    percent_min: float | None = Field(default=None, ge=1, le=150)
    percent_max: float | None = Field(default=None, ge=1, le=150)
    rpe_min: float | None = None
    rpe_max: float | None = None
    load_kg: Load | None = None
    emom_minutes: int | None = Field(default=None, ge=1, le=120)
    superset_group: str | None = Field(default=None, max_length=8)
    note: str | None = Field(default=None, max_length=MAX_TEXT)

    @field_validator("rpe_min", "rpe_max")
    @classmethod
    def half_step_rpe(cls, value: float | None) -> float | None:
        return _rpe(value)

    @model_validator(mode="after")
    def ranges(self) -> "PrescriptionBody":
        if self.reps_max is not None and self.reps_min is None:
            raise ValueError("a rep range needs its minimum")
        if self.percent_max is not None and self.percent_min is None:
            raise ValueError("a % range needs its minimum")
        if self.rpe_max is not None and self.rpe_min is None:
            raise ValueError("an RPE range needs its minimum")
        _ordered(self.reps_min, self.reps_max, "reps")
        _ordered(self.percent_min, self.percent_max, "%")
        _ordered(self.rpe_min, self.rpe_max, "RPE")
        return self


class PrescriptionOut(_Out):
    session_id: uuid.UUID
    position: int
    exercise_id: uuid.UUID
    sets: int
    reps_min: int | None
    reps_max: int | None
    amrap: bool
    per_side: bool
    percent_min: float | None
    percent_max: float | None
    rpe_min: float | None
    rpe_max: float | None
    load_kg: float | None
    emom_minutes: int | None
    superset_group: str | None
    note: str | None


class AttemptBody(_Body):
    program_id: uuid.UUID
    exercise_id: uuid.UUID
    position: Position
    opener_kg: Load | None = None
    second_kg: Load | None = None
    third_kg: Load | None = None
    rules: str | None = Field(default=None, max_length=MAX_TEXT)


class AttemptOut(_Out):
    program_id: uuid.UUID
    exercise_id: uuid.UUID
    position: int
    opener_kg: float | None
    second_kg: float | None
    third_kg: float | None
    rules: str | None


class ReferenceMaxBody(_Body):
    exercise_id: uuid.UUID
    max_kg: Load


class ReferenceMaxOut(_Out):
    exercise_id: uuid.UUID
    max_kg: float


class DayEntryBody(_Body):
    day: date
    kind: Literal["off", "activity"]
    title: str | None = Field(default=None, min_length=1, max_length=80)

    @model_validator(mode="after")
    def named(self) -> "DayEntryBody":
        if self.kind == "activity" and self.title is None:
            raise ValueError("an activity needs a title")
        return self


class DayEntryOut(_Out):
    day: date
    kind: str
    title: str | None


class NestedSessionOut(SessionOut):
    prescriptions: list[PrescriptionOut]


class NestedWeekOut(WeekOut):
    sessions: list[NestedSessionOut]


class ProgramDetailOut(ProgramOut):
    weeks: list[NestedWeekOut]
    attempt_plans: list[AttemptOut]


# --- Programs --------------------------------------------------------------------------------


@router.get("/programs")
def list_programs(athlete: CurrentAthlete, db: Db) -> list[ProgramOut]:
    stmt = scoped(select(Program), Program, athlete).order_by(Program.created_at.desc(), Program.id)
    return [ProgramOut.model_validate(p) for p in db.scalars(stmt)]


@router.get("/programs/{row_id}")
def get_program(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> ProgramDetailOut:
    program = get_owned(db, Program, row_id, athlete)
    weeks = db.scalars(
        scoped(select(ProgramWeek), ProgramWeek, athlete)
        .where(ProgramWeek.program_id == program.id)
        .order_by(ProgramWeek.position, ProgramWeek.created_at)
    ).all()
    sessions = db.scalars(
        scoped(select(ProgramSession), ProgramSession, athlete)
        .where(ProgramSession.week_id.in_([w.id for w in weeks]))
        .order_by(ProgramSession.position, ProgramSession.created_at)
    ).all()
    prescriptions = db.scalars(
        scoped(select(Prescription), Prescription, athlete)
        .where(Prescription.session_id.in_([s.id for s in sessions]))
        .order_by(Prescription.position, Prescription.created_at)
    ).all()
    plans = db.scalars(
        scoped(select(AttemptPlan), AttemptPlan, athlete)
        .where(AttemptPlan.program_id == program.id)
        .order_by(AttemptPlan.position, AttemptPlan.created_at)
    ).all()
    by_session: dict[uuid.UUID, list[PrescriptionOut]] = {s.id: [] for s in sessions}
    for p in prescriptions:
        by_session[p.session_id].append(PrescriptionOut.model_validate(p))
    by_week: dict[uuid.UUID, list[NestedSessionOut]] = {w.id: [] for w in weeks}
    for s in sessions:
        nested = NestedSessionOut(
            **SessionOut.model_validate(s).model_dump(), prescriptions=by_session[s.id]
        )
        by_week[s.week_id].append(nested)
    return ProgramDetailOut(
        **ProgramOut.model_validate(program).model_dump(),
        weeks=[
            NestedWeekOut(**WeekOut.model_validate(w).model_dump(), sessions=by_week[w.id])
            for w in weeks
        ],
        attempt_plans=[AttemptOut.model_validate(a) for a in plans],
    )


@router.put("/programs/{row_id}")
def put_program(
    row_id: uuid.UUID, body: ProgramBody, athlete: CurrentAthlete, db: Db
) -> ProgramOut:
    row = _upsert(db, Program, row_id, athlete, body)
    if row.active:
        # One active Program: an older activation of another Program gives way to this one.
        db.execute(
            update(Program)
            .where(
                Program.athlete_id == athlete.id,
                Program.id != row.id,
                Program.deleted_at.is_(None),
                Program.active.is_(True),
                Program.updated_at < row.updated_at,
            )
            .values(active=False, updated_at=row.updated_at)
            .execution_options(synchronize_session=False)
        )
        db.commit()
    return ProgramOut.model_validate(row)


@router.delete("/programs/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_program(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    def cascade(now: datetime) -> None:
        week_ids = select(ProgramWeek.id).where(
            ProgramWeek.program_id == row_id, ProgramWeek.athlete_id == athlete.id
        )
        _tombstone_weeks(db, athlete, now, week_ids)
        tombstone_where(
            db,
            AttemptPlan,
            now,
            AttemptPlan.athlete_id == athlete.id,
            AttemptPlan.program_id == row_id,
        )

    tombstone(db, Program, row_id, athlete, cascade)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Weeks, Sessions, Prescriptions ---------------------------------------------------------


@router.put("/program-weeks/{row_id}")
def put_week(row_id: uuid.UUID, body: WeekBody, athlete: CurrentAthlete, db: Db) -> WeekOut:
    get_owned(db, Program, body.program_id, athlete)
    return WeekOut.model_validate(_upsert(db, ProgramWeek, row_id, athlete, body))


@router.delete("/program-weeks/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_week(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    def cascade(now: datetime) -> None:
        week_ids = select(ProgramWeek.id).where(ProgramWeek.id == row_id)
        _tombstone_weeks(db, athlete, now, week_ids, weeks_too=False)

    tombstone(db, ProgramWeek, row_id, athlete, cascade)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/program-sessions/{row_id}")
def put_session(
    row_id: uuid.UUID, body: SessionBody, athlete: CurrentAthlete, db: Db
) -> SessionOut:
    get_owned(db, ProgramWeek, body.week_id, athlete)
    return SessionOut.model_validate(_upsert(db, ProgramSession, row_id, athlete, body))


@router.delete("/program-sessions/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    def cascade(now: datetime) -> None:
        tombstone_where(
            db,
            Prescription,
            now,
            Prescription.athlete_id == athlete.id,
            Prescription.session_id == row_id,
        )

    tombstone(db, ProgramSession, row_id, athlete, cascade)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/prescriptions/{row_id}")
def put_prescription(
    row_id: uuid.UUID, body: PrescriptionBody, athlete: CurrentAthlete, db: Db
) -> PrescriptionOut:
    get_owned(db, ProgramSession, body.session_id, athlete)
    _visible_exercise(db, body.exercise_id, athlete)
    body.exercise_id = personal.resolve(db, athlete, body.exercise_id)
    return PrescriptionOut.model_validate(_upsert(db, Prescription, row_id, athlete, body))


@router.delete("/prescriptions/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_prescription(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    tombstone(db, Prescription, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Attempt Plans ---------------------------------------------------------------------------


@router.put("/attempt-plans/{row_id}")
def put_attempt_plan(
    row_id: uuid.UUID, body: AttemptBody, athlete: CurrentAthlete, db: Db
) -> AttemptOut:
    get_owned(db, Program, body.program_id, athlete)
    _visible_exercise(db, body.exercise_id, athlete)
    body.exercise_id = personal.resolve(db, athlete, body.exercise_id)
    return AttemptOut.model_validate(_upsert(db, AttemptPlan, row_id, athlete, body))


@router.delete("/attempt-plans/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attempt_plan(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    tombstone(db, AttemptPlan, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Reference Maxes -------------------------------------------------------------------------


@router.get("/reference-maxes")
def list_reference_maxes(athlete: CurrentAthlete, db: Db) -> list[ReferenceMaxOut]:
    """One Reference Max per kept Exercise: after a Merge the newest of the two counts."""
    rows = db.scalars(
        scoped(select(ReferenceMax), ReferenceMax, athlete).order_by(
            ReferenceMax.updated_at.desc(), ReferenceMax.id
        )
    ).all()
    kept: dict[uuid.UUID, ReferenceMaxOut] = {}
    for row in rows:
        exercise_id = personal.resolve(db, athlete, row.exercise_id)
        if exercise_id not in kept:
            out = ReferenceMaxOut.model_validate(row)
            out.exercise_id = exercise_id
            kept[exercise_id] = out
    return list(kept.values())


@router.put("/reference-maxes/{row_id}")
def put_reference_max(
    row_id: uuid.UUID, body: ReferenceMaxBody, athlete: CurrentAthlete, db: Db
) -> ReferenceMaxOut:
    """Set the Reference Max of an Exercise. One live row per Athlete and Exercise: a body
    with a new id follows latest-edit-wins against the row already there."""
    _visible_exercise(db, body.exercise_id, athlete)
    body.exercise_id = personal.resolve(db, athlete, body.exercise_id)
    rivals = db.scalars(
        scoped(select(ReferenceMax), ReferenceMax, athlete).where(
            ReferenceMax.id != row_id,
            ReferenceMax.exercise_id.in_(personal.history_ids(db, athlete, body.exercise_id)),
        )
    ).all()
    incoming = min(body.updated_at, utcnow())
    newest = max(rivals, key=lambda r: r.updated_at, default=None)
    if newest is not None and incoming <= newest.updated_at:
        newest_out = ReferenceMaxOut.model_validate(newest)
        newest_out.exercise_id = body.exercise_id
        return newest_out
    for rival in rivals:
        rival.deleted_at = incoming
        rival.updated_at = incoming
    if rivals:
        db.flush()
    values = body.model_dump(exclude={"updated_at", "created_at"})
    row = upsert(db, ReferenceMax, row_id, athlete, values, body.updated_at, body.created_at)
    return ReferenceMaxOut.model_validate(row)


@router.delete("/reference-maxes/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reference_max(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    tombstone(db, ReferenceMax, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- helpers ---------------------------------------------------------------------------------


def _tombstone_weeks(db, athlete, now: datetime, week_ids, *, weeks_too: bool = True) -> None:
    """Tombstone the Sessions and Prescriptions under ``week_ids`` (and the Weeks)."""
    session_ids = select(ProgramSession.id).where(
        ProgramSession.week_id.in_(week_ids), ProgramSession.athlete_id == athlete.id
    )
    tombstone_where(
        db,
        Prescription,
        now,
        Prescription.athlete_id == athlete.id,
        Prescription.session_id.in_(session_ids),
    )
    tombstone_where(
        db,
        ProgramSession,
        now,
        ProgramSession.athlete_id == athlete.id,
        ProgramSession.week_id.in_(week_ids),
    )
    if weeks_too:
        tombstone_where(
            db, ProgramWeek, now, ProgramWeek.athlete_id == athlete.id, ProgramWeek.id.in_(week_ids)
        )


# --- days off and other activities -------------------------------------------------------------


@router.put("/day-entries/{row_id}")
def put_day_entry(
    row_id: uuid.UUID, body: DayEntryBody, athlete: CurrentAthlete, db: Db
) -> DayEntryOut:
    return DayEntryOut.model_validate(_upsert(db, DayEntry, row_id, athlete, body))


@router.delete("/day-entries/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_day_entry(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    tombstone(db, DayEntry, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
