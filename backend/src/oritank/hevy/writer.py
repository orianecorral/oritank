"""Write a mapped Hevy export as the Athlete's Workouts, blocks, sets and one Weigh-in (#37).

Re-running (decision H2): every row id is a UUIDv5 of the Athlete and the Hevy workout id, so the
same Hevy workout always gives the same Workout. A Workout id that already exists, live or
tombstoned, is skipped whole: a re-run adds nothing, and an imported Workout the Athlete deleted
stays deleted. The rows reach the phone through the sync pull like any other write.

The bodyweight is asked once. It becomes a single Weigh-in, dated the earliest imported day, and
the ``bodyweight_kg`` snapshot of every weighted bodyweight and assisted set. A later run reuses
that Weigh-in (moving its date back when older workouts arrive) and needs no bodyweight.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.catalog import personal
from oritank.catalog.models import Exercise
from oritank.catalog.queries import visible_exercises
from oritank.hevy.mapping import Plan, PlannedWorkout
from oritank.models import Athlete
from oritank.ownership import NotFound
from oritank.workouts.models import WeighIn, Workout, WorkoutBlock, WorkoutSet

NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, "https://oritank.invalid/hevy-import")
NEEDS_BODYWEIGHT = frozenset({"weighted_bodyweight", "assisted"})


class Refused(ValueError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _id(*parts: object) -> uuid.UUID:
    return uuid.uuid5(NAMESPACE, ":".join(str(p) for p in parts))


def workout_id(athlete: Athlete, hevy_id: str) -> uuid.UUID:
    return _id(athlete.id, "workout", hevy_id)


def weigh_in_id(athlete: Athlete) -> uuid.UUID:
    return _id(athlete.id, "weigh-in")


def new_workouts(db: Session, athlete: Athlete, plan: Plan) -> list[PlannedWorkout]:
    """The planned workouts this Athlete has never imported (deleted ones count as imported)."""
    ids = {workout_id(athlete, w.hevy_id): w for w in plan.workouts}
    taken = set(db.scalars(select(Workout.id).where(Workout.id.in_(list(ids))))) if ids else set()
    return [w for i, w in ids.items() if i not in taken]


def imported_weigh_in(db: Session, athlete: Athlete) -> WeighIn | None:
    """The import's Weigh-in, live or tombstoned."""
    row = db.get(WeighIn, weigh_in_id(athlete))
    return row if row is not None and row.athlete_id == athlete.id else None


@dataclass
class Written:
    imported: int
    sets: int
    weigh_in: WeighIn | None


def _exercise(db: Session, athlete: Athlete, exercise_id: uuid.UUID) -> tuple[uuid.UUID, str]:
    """The kept Exercise for a resolution, and its load kind as this Athlete sees it."""
    visible = db.scalars(
        visible_exercises(athlete).with_only_columns(Exercise.id).where(Exercise.id == exercise_id)
    ).first()
    if visible is None:
        raise NotFound
    kept = personal.resolve(db, athlete, exercise_id)
    return kept, personal.effective_exercise(db, athlete, kept).load_kind


def write(
    db: Session,
    athlete: Athlete,
    new: list[PlannedWorkout],
    resolutions: dict[str, uuid.UUID],
    bodyweight_kg: float | None,
    now: datetime,
) -> Written:
    """Insert the new workouts. The caller commits."""
    titles = list(dict.fromkeys(b.title for w in new for b in w.blocks))
    if any(t not in resolutions for t in titles):
        raise Refused("unresolved_exercise")
    exercises = {t: _exercise(db, athlete, resolutions[t]) for t in titles}
    weigh_in = imported_weigh_in(db, athlete)
    if weigh_in is not None and weigh_in.deleted_at is None:
        bodyweight_kg = weigh_in.bodyweight_kg
    if new and bodyweight_kg is None:
        raise Refused("bodyweight_required")
    if not new:
        return Written(0, 0, weigh_in if weigh_in and weigh_in.deleted_at is None else None)
    assert bodyweight_kg is not None  # narrowed above
    earliest = min(w.local_date for w in new)
    weigh_in = _weigh_in(db, athlete, weigh_in, bodyweight_kg, earliest, now)
    sets = 0
    for w in new:
        sets += _workout(db, athlete, w, exercises, bodyweight_kg, now)
    db.flush()
    return Written(len(new), sets, weigh_in)


def _weigh_in(
    db: Session,
    athlete: Athlete,
    row: WeighIn | None,
    bodyweight_kg: float,
    earliest: date,
    now: datetime,
) -> WeighIn | None:
    if row is None:
        row = WeighIn(
            id=weigh_in_id(athlete),
            athlete_id=athlete.id,
            created_at=now,
            updated_at=now,
            measured_on=earliest,
            bodyweight_kg=bodyweight_kg,
        )
        db.add(row)
        return row
    if row.deleted_at is not None:  # deleted by the Athlete: it stays deleted
        return None
    if earliest < row.measured_on:
        row.measured_on = earliest
        row.updated_at = now
    return row


def _workout(
    db: Session,
    athlete: Athlete,
    w: PlannedWorkout,
    exercises: dict[str, tuple[uuid.UUID, str]],
    bodyweight_kg: float,
    now: datetime,
) -> int:
    wid = workout_id(athlete, w.hevy_id)
    owned = {"athlete_id": athlete.id, "created_at": now, "updated_at": now}
    db.add(
        Workout(
            id=wid,
            started_at=w.started_at,
            finished_at=w.finished_at,
            note=w.note,
            session_id=None,
            **owned,
        )
    )
    done_at = w.finished_at or w.started_at
    count = 0
    for position, block in enumerate(w.blocks):
        exercise_id, load_kind = exercises[block.title]
        bid = _id(wid, "block", position)
        grouped = block.group is not None
        db.add(
            WorkoutBlock(
                id=bid,
                workout_id=wid,
                position=position,
                kind="superset" if grouped else "exercise",
                exercise_id=exercise_id,
                per_side=False,
                prescription_id=None,
                group_id=_id(wid, "superset", block.group) if grouped else None,
                emom_minutes=None,
                note=block.note,
                tags=[],
                **owned,
            )
        )
        snapshot = bodyweight_kg if load_kind in NEEDS_BODYWEIGHT else None
        for s in block.sets:
            db.add(
                WorkoutSet(
                    id=_id(bid, "set", s.position, s.drop_step),
                    block_id=bid,
                    exercise_id=exercise_id,
                    position=s.position,
                    side=None,
                    set_type=s.set_type,
                    load_kg=s.load_kg,
                    reps=s.reps,
                    duration_s=s.duration_s,
                    rpe=s.rpe,
                    uncounted=False,
                    done_at=done_at,
                    bodyweight_kg=snapshot,
                    drop_step=s.drop_step,
                    missed=False,
                    **owned,
                )
            )
            count += 1
    return count
