"""The Athlete's private layer over the catalog, and the Alias matcher (issue #27)."""

import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from oritank.api.deps import CurrentAthlete, Db
from oritank.catalog import personal
from oritank.catalog.matcher import MatchIndex, MatchResult

router = APIRouter(prefix="/exercises", tags=["exercises"])

MAX_NAMES = 500


class ExerciseFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    load_kind: str | None = None
    load_step: float | None = None
    unilateral: bool | None = None
    tags: list[str] | None = None


class NewExercise(ExerciseFields):
    name: str  # type: ignore[assignment]  (required here)
    parent_id: uuid.UUID | None = None  # makes it a Variation


class MergeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    into_id: uuid.UUID


class MatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    names: list[str] = Field(max_length=MAX_NAMES)


class AliasBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    exercise_id: uuid.UUID
    alias: str


def _invalid(exc: personal.Invalid) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc))


def _exercise(db, athlete, exercise_id: uuid.UUID) -> dict[str, Any]:
    return personal.effective_exercise(db, athlete, exercise_id).as_json()


@router.post("", status_code=status.HTTP_201_CREATED)
def create_exercise(body: NewExercise, athlete: CurrentAthlete, db: Db) -> dict[str, Any]:
    try:
        new_id = personal.create_exercise(db, athlete, body.model_dump(exclude_unset=True))
    except personal.Invalid as exc:
        raise _invalid(exc) from None
    db.commit()
    return _exercise(db, athlete, new_id)


@router.patch("/{exercise_id}")
def update_exercise(
    exercise_id: uuid.UUID, body: ExerciseFields, athlete: CurrentAthlete, db: Db
) -> dict[str, Any]:
    """Only the fields sent change. On a shared Exercise, `null` resets a field to the shared
    value; on an own Variation, it re-attaches an inherited field."""
    try:
        personal.update_exercise(db, athlete, exercise_id, body.model_dump(exclude_unset=True))
    except personal.Invalid as exc:
        raise _invalid(exc) from None
    db.commit()
    return _exercise(db, athlete, exercise_id)


@router.post("/{exercise_id}/merge")
def merge_exercise(
    exercise_id: uuid.UUID, body: MergeBody, athlete: CurrentAthlete, db: Db
) -> dict[str, Any]:
    """Merge into…: returns the kept Exercise."""
    try:
        personal.merge(db, athlete, exercise_id, body.into_id)
    except personal.Invalid as exc:
        raise _invalid(exc) from None
    db.commit()
    return _exercise(db, athlete, body.into_id)


def _result(r: MatchResult) -> dict[str, Any]:
    def one(c):
        return {"exercise_id": c.exercise_id, "name": c.name, "score": c.score}

    return {
        "name": r.name,
        "exact": one(r.exact) if r.exact else None,
        "candidates": [one(c) for c in r.candidates],
    }


@router.post("/match")
def match_names(body: MatchBody, athlete: CurrentAthlete, db: Db) -> dict[str, Any]:
    """Match written names against this Athlete's catalog. `exact` may be applied; the
    `candidates` of a close match must go through the review screen."""
    index = MatchIndex(personal.match_entries(db, athlete))
    return {"results": [_result(index.match(n[:200])) for n in body.names]}


@router.post("/aliases", status_code=status.HTTP_201_CREATED)
def confirm_alias(body: AliasBody, athlete: CurrentAthlete, db: Db) -> dict[str, Any]:
    """An import spelling the Athlete confirmed. Returns the Exercise it now names (after
    merges), so the import stores that id."""
    try:
        kept = personal.confirm_alias(db, athlete, body.exercise_id, body.alias)
    except personal.Invalid as exc:
        raise _invalid(exc) from None
    db.commit()
    return {"exercise_id": str(kept), "alias": body.alias}
