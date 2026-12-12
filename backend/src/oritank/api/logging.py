"""Logging API: Workouts, their blocks and sets, and Weigh-ins.

Rows are written on the phone first (Dexie) and reach the server through these per-row
routes; the sync outbox that drives them is #31. See ``oritank.workouts.sync`` for the rules:
idempotent PUT upserts by client UUID, the latest ``updated_at`` wins per row, DELETE
tombstones (cascading to children) and deletes stick. Every parent and every Exercise is
checked against the signed-in Athlete: anything else is a 404.
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Response, status
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import select

from oritank.api.deps import CurrentAthlete, Db, VideoStore
from oritank.catalog import personal
from oritank.catalog.models import Exercise
from oritank.catalog.queries import visible_exercises
from oritank.models import Athlete
from oritank.ownership import NotFound, get_owned, scoped
from oritank.programs.models import Prescription, ProgramSession
from oritank.videos.cascade import purge_objects, tombstone_clips
from oritank.videos.models import LiftVideo
from oritank.workouts.models import WeighIn, Workout, WorkoutBlock, WorkoutSet
from oritank.workouts.sync import tombstone, tombstone_where, upsert

router = APIRouter(tags=["logging"])

MAX_LOAD_KG = 1000.0
MAX_BODYWEIGHT_KG = 500.0
MAX_DURATION_S = 86_400.0
MAX_POSITION = 9_999
MAX_EMOM_MINUTES = 120
MAX_DROP_STEP = 19

Bodyweight = Annotated[float, Field(gt=0, le=MAX_BODYWEIGHT_KG)]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    updated_at: AwareDatetime
    created_at: AwareDatetime | None = None


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime
    updated_at: datetime


# --- Weigh-ins -------------------------------------------------------------------------------


class WeighInBody(_Body):
    measured_on: date
    bodyweight_kg: Bodyweight


class WeighInOut(_Out):
    measured_on: date
    bodyweight_kg: float


@router.get("/weigh-ins")
def list_weigh_ins(athlete: CurrentAthlete, db: Db) -> list[WeighInOut]:
    stmt = scoped(select(WeighIn), WeighIn, athlete).order_by(
        WeighIn.measured_on.desc(), WeighIn.created_at.desc()
    )
    return [WeighInOut.model_validate(w) for w in db.scalars(stmt)]


@router.put("/weigh-ins/{row_id}")
def put_weigh_in(
    row_id: uuid.UUID, body: WeighInBody, athlete: CurrentAthlete, db: Db
) -> WeighInOut:
    row = _upsert(db, WeighIn, row_id, athlete, body)
    return WeighInOut.model_validate(row)


@router.delete("/weigh-ins/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_weigh_in(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    tombstone(db, WeighIn, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Workouts --------------------------------------------------------------------------------


class WorkoutBody(_Body):
    started_at: AwareDatetime
    finished_at: AwareDatetime | None = None
    note: str | None = Field(default=None, max_length=2000)
    session_id: uuid.UUID | None = None


class WorkoutOut(_Out):
    started_at: datetime
    finished_at: datetime | None
    note: str | None
    session_id: uuid.UUID | None


class BlockBody(_Body):
    workout_id: uuid.UUID
    position: int = Field(ge=0, le=MAX_POSITION)
    kind: Literal["exercise", "superset", "emom"] = "exercise"
    exercise_id: uuid.UUID
    per_side: bool = False
    prescription_id: uuid.UUID | None = None
    group_id: uuid.UUID | None = None
    emom_minutes: int | None = Field(default=None, ge=1, le=MAX_EMOM_MINUTES)

    @model_validator(mode="after")
    def group_matches_kind(self) -> "BlockBody":
        # A Superset or EMOM is a group of blocks (#30, D1); an EMOM also has a length.
        if (self.group_id is not None) != (self.kind != "exercise"):
            raise ValueError("a Superset or EMOM block has a group; a lone block has none")
        if (self.emom_minutes is not None) != (self.kind == "emom"):
            raise ValueError("an EMOM block has a length in minutes; other blocks have none")
        return self


class SetBody(_Body):
    block_id: uuid.UUID
    exercise_id: uuid.UUID
    position: int = Field(ge=0, le=MAX_POSITION)
    side: Literal["left", "right"] | None = None
    set_type: Literal["warmup", "working", "amrap", "drop"] = "working"
    load_kg: float | None = Field(default=None, ge=0, le=MAX_LOAD_KG)
    reps: int | None = Field(default=None, ge=0, le=999)
    duration_s: float | None = Field(default=None, ge=0, le=MAX_DURATION_S)
    rpe: float | None = None
    uncounted: bool = False
    done_at: AwareDatetime | None = None
    bodyweight_kg: Bodyweight | None = None
    drop_step: int = Field(default=0, ge=0, le=MAX_DROP_STEP)
    missed: bool = False

    @model_validator(mode="after")
    def steps_and_missed(self) -> "SetBody":
        if self.drop_step > 0 and self.set_type != "drop":
            raise ValueError("only a Drop Set has load steps after the first")
        if self.missed and self.done_at is not None:
            raise ValueError("an EMOM minute is done or missed, not both")
        return self

    @field_validator("rpe")
    @classmethod
    def half_step_rpe(cls, value: float | None) -> float | None:
        if value is not None and not (6 <= value <= 10 and (value * 2).is_integer()):
            raise ValueError("RPE is 6 to 10 in half steps")
        return value


class SetOut(_Out):
    block_id: uuid.UUID
    exercise_id: uuid.UUID
    position: int
    side: str | None
    set_type: str
    load_kg: float | None
    reps: int | None
    duration_s: float | None
    rpe: float | None
    uncounted: bool
    done_at: datetime | None
    bodyweight_kg: float | None
    drop_step: int
    missed: bool


class BlockOut(_Out):
    workout_id: uuid.UUID
    position: int
    kind: str
    exercise_id: uuid.UUID
    per_side: bool
    prescription_id: uuid.UUID | None
    group_id: uuid.UUID | None
    emom_minutes: int | None


class NestedBlockOut(BlockOut):
    sets: list[SetOut]


class WorkoutDetailOut(WorkoutOut):
    blocks: list[NestedBlockOut]


@router.get("/workouts")
def list_workouts(
    athlete: CurrentAthlete, db: Db, limit: Annotated[int, Query(ge=1, le=500)] = 100
) -> list[WorkoutOut]:
    stmt = (
        scoped(select(Workout), Workout, athlete)
        .order_by(Workout.started_at.desc(), Workout.id)
        .limit(limit)
    )
    return [WorkoutOut.model_validate(w) for w in db.scalars(stmt)]


@router.get("/workouts/{row_id}")
def get_workout(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> WorkoutDetailOut:
    workout = get_owned(db, Workout, row_id, athlete)
    blocks = db.scalars(
        scoped(select(WorkoutBlock), WorkoutBlock, athlete)
        .where(WorkoutBlock.workout_id == workout.id)
        .order_by(WorkoutBlock.position, WorkoutBlock.created_at)
    ).all()
    sets = db.scalars(
        scoped(select(WorkoutSet), WorkoutSet, athlete)
        .where(WorkoutSet.block_id.in_([b.id for b in blocks]))
        .order_by(
            WorkoutSet.position,
            WorkoutSet.side.nulls_first(),
            WorkoutSet.drop_step,
            WorkoutSet.created_at,
        )
    ).all()
    by_block: dict[uuid.UUID, list[SetOut]] = {b.id: [] for b in blocks}
    for s in sets:
        by_block[s.block_id].append(SetOut.model_validate(s))
    nested = [
        NestedBlockOut(**BlockOut.model_validate(b).model_dump(), sets=by_block[b.id])
        for b in blocks
    ]
    return WorkoutDetailOut(**WorkoutOut.model_validate(workout).model_dump(), blocks=nested)


@router.put("/workouts/{row_id}")
def put_workout(
    row_id: uuid.UUID, body: WorkoutBody, athlete: CurrentAthlete, db: Db
) -> WorkoutOut:
    if body.finished_at is not None and body.finished_at < body.started_at:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "finished before it started")
    if body.session_id is not None:  # a Workout may follow only the Athlete's own Session
        _own_link(db, ProgramSession, body.session_id, athlete)
    return WorkoutOut.model_validate(_upsert(db, Workout, row_id, athlete, body))


@router.delete("/workouts/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workout(
    row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore
) -> Response:
    def cascade(now: datetime) -> None:
        block_ids = select(WorkoutBlock.id).where(
            WorkoutBlock.workout_id == row_id, WorkoutBlock.athlete_id == athlete.id
        )
        set_ids = select(WorkoutSet.id).where(
            WorkoutSet.athlete_id == athlete.id, WorkoutSet.block_id.in_(block_ids)
        )
        tombstone_clips(db, athlete, now, LiftVideo.set_id.in_(set_ids))
        tombstone_where(
            db,
            WorkoutSet,
            now,
            WorkoutSet.athlete_id == athlete.id,
            WorkoutSet.block_id.in_(block_ids),
        )
        tombstone_where(
            db,
            WorkoutBlock,
            now,
            WorkoutBlock.athlete_id == athlete.id,
            WorkoutBlock.workout_id == row_id,
        )

    tombstone(db, Workout, row_id, athlete, cascade)
    purge_objects(db, store, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/workout-blocks/{row_id}")
def put_block(row_id: uuid.UUID, body: BlockBody, athlete: CurrentAthlete, db: Db) -> BlockOut:
    get_owned(db, Workout, body.workout_id, athlete)
    if body.prescription_id is not None:
        _own_link(db, Prescription, body.prescription_id, athlete)
    _visible_exercise(db, body.exercise_id, athlete)
    body.exercise_id = personal.resolve(db, athlete, body.exercise_id)
    return BlockOut.model_validate(_upsert(db, WorkoutBlock, row_id, athlete, body))


@router.delete("/workout-blocks/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_block(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore) -> Response:
    def cascade(now: datetime) -> None:
        set_ids = select(WorkoutSet.id).where(
            WorkoutSet.athlete_id == athlete.id, WorkoutSet.block_id == row_id
        )
        tombstone_clips(db, athlete, now, LiftVideo.set_id.in_(set_ids))
        tombstone_where(
            db, WorkoutSet, now, WorkoutSet.athlete_id == athlete.id, WorkoutSet.block_id == row_id
        )

    tombstone(db, WorkoutBlock, row_id, athlete, cascade)
    purge_objects(db, store, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/workout-sets/{row_id}")
def put_set(row_id: uuid.UUID, body: SetBody, athlete: CurrentAthlete, db: Db) -> SetOut:
    block = get_owned(db, WorkoutBlock, body.block_id, athlete)
    _visible_exercise(db, body.exercise_id, athlete)
    # Store the kept Exercise (#27's merge redirect). A set queued offline before a merge may
    # still name the merged-away id, and its block may predate the merge: compare kept ids.
    body.exercise_id = personal.resolve(db, athlete, body.exercise_id)
    kept_block = personal.resolve(db, athlete, block.exercise_id)
    if kept_block != body.exercise_id:  # a grouped block is one Exercise too (#30, D1)
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "the set's Exercise is not its block's"
        )
    return SetOut.model_validate(_upsert(db, WorkoutSet, row_id, athlete, body))


@router.delete("/workout-sets/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_set(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore) -> Response:
    def cascade(now: datetime) -> None:  # deleting a set deletes its Lift Videos (#40)
        tombstone_clips(db, athlete, now, LiftVideo.set_id == row_id)

    tombstone(db, WorkoutSet, row_id, athlete, cascade)
    purge_objects(db, store, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- helpers ---------------------------------------------------------------------------------


def _upsert(db, model, row_id: uuid.UUID, athlete: Athlete, body: _Body):
    values = body.model_dump(exclude={"updated_at", "created_at"})
    return upsert(db, model, row_id, athlete, values, body.updated_at, body.created_at)


def _own_link(db, model, row_id: uuid.UUID, athlete: Athlete) -> None:
    """A Workout's link to a Session or Prescription: the Athlete's own row, even tombstoned.

    Logged training must still sync when its Session was deleted on another device after the
    Workout was queued; another Athlete's row (or no row) stays a 404.
    """
    row = db.get(model, row_id)
    if row is None or row.athlete_id != athlete.id:
        raise NotFound


def _visible_exercise(db, exercise_id: uuid.UUID, athlete: Athlete) -> None:
    found = db.scalars(
        visible_exercises(athlete).with_only_columns(Exercise.id).where(Exercise.id == exercise_id)
    ).first()
    if found is None:
        raise NotFound
