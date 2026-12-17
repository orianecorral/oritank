"""Hevy history import (#37): ``POST /api/hevy/preview`` and ``POST /api/hevy/import``.

Both take one JSON body, ``{"export": <the file>, …}``, where the file is the Athlete's Hevy
workouts in Hevy's API shape (see ``oritank.hevy.schema``). The file is read in memory for the
request and never stored (decision H1).

* **preview** writes nothing. It returns the counts (and how many workouts were imported
  before), each new Exercise title with Hevy's type and the load kind it suggests, the Alias
  matcher's result for each title, the report of what will not be imported, and the import's
  Weigh-in if there is one already.
* **import** also takes ``resolutions`` (title → Exercise id, every title of a new workout) and
  ``bodyweight_kg`` (needed on the first run). It writes the new Workouts, blocks, sets and the
  Weigh-in in one transaction and returns the counts and the report. The phone pulls the rows.

Refusals are a 4xx with a ``code``: 415 ``not_json``, 413 ``too_large``, 422 ``not_json``,
``invalid_body``, ``invalid_export`` (with where, never the input), ``unresolved_exercise``,
``bodyweight_required``, ``too_many_exercises``, and 409 ``busy`` when the same import is
already being written.
"""

import json
import uuid
from typing import Annotated, Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy.exc import IntegrityError

from oritank.api.deps import CurrentAthlete, Db
from oritank.api.exercises import _result
from oritank.api.logging import Bodyweight
from oritank.catalog import personal
from oritank.catalog.matcher import MatchIndex
from oritank.db import utcnow
from oritank.hevy import mapping, schema, writer
from oritank.models import Athlete
from oritank.workouts.models import WeighIn

router = APIRouter(prefix="/hevy", tags=["hevy"])

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
# Distinct Exercise titles one import may carry: each goes through the matcher and the review.
MAX_TITLES = 500
MAX_RESOLUTIONS = MAX_TITLES
DEFAULT_TZ = "Europe/Paris"


def _refused(status_code: int, code: str, **extra: Any) -> HTTPException:
    return HTTPException(status_code, {"code": code, **extra})


class _Preview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    export: Any


class _Import(_Preview):
    resolutions: Annotated[
        dict[Annotated[str, Field(max_length=schema.MAX_TITLE)], uuid.UUID],
        Field(max_length=MAX_RESOLUTIONS),
    ] = {}
    bodyweight_kg: Annotated[Bodyweight, Field(strict=True)] | None = None


async def _body[T: BaseModel](request: Request, model: type[T]) -> T:
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type != "application/json":
        raise _refused(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "not_json")
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_UPLOAD_BYTES:
            raise _refused(status.HTTP_413_CONTENT_TOO_LARGE, "too_large")
        chunks.append(chunk)
    try:
        data = json.loads(b"".join(chunks))
    except (ValueError, RecursionError):
        raise _refused(status.HTTP_422_UNPROCESSABLE_CONTENT, "not_json") from None
    try:
        return model.model_validate(data)
    except ValidationError:
        raise _refused(status.HTTP_422_UNPROCESSABLE_CONTENT, "invalid_body") from None


def _plan(athlete: Athlete, raw: Any) -> mapping.Plan:
    try:
        export = schema.parse_export(raw)
    except schema.ExportRefused as exc:
        raise _refused(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.code, errors=exc.errors) from None
    try:
        tz = ZoneInfo(athlete.timezone)
    except (ZoneInfoNotFoundError, ValueError):
        tz = ZoneInfo(DEFAULT_TZ)
    plan = mapping.plan(export, tz, athlete.language)
    if len(plan.exercises) > MAX_TITLES:
        raise _refused(status.HTTP_422_UNPROCESSABLE_CONTENT, "too_many_exercises")
    return plan


def _report(plan: mapping.Plan, new: list[mapping.PlannedWorkout]) -> list[dict[str, Any]]:
    items = [*plan.report, *(r for w in new for r in w.report)]
    return [
        {
            "code": r.code,
            "workout": r.workout,
            "date": r.date.isoformat() if r.date else None,
            "exercise": r.exercise,
            "count": r.count,
        }
        for r in items
    ]


def _weigh_in(row: WeighIn | None) -> dict[str, Any] | None:
    if row is None or row.deleted_at is not None:
        return None
    return {"bodyweight_kg": row.bodyweight_kg, "measured_on": row.measured_on.isoformat()}


@router.post("/preview")
async def preview(request: Request, athlete: CurrentAthlete, db: Db) -> dict[str, Any]:
    body = await _body(request, _Preview)
    return await run_in_threadpool(_preview, body, athlete, db)


def _preview(body: _Preview, athlete: Athlete, db) -> dict[str, Any]:
    plan = _plan(athlete, body.export)
    new = writer.new_workouts(db, athlete, plan)
    titles = set(dict.fromkeys(b.title for w in new for b in w.blocks))
    infos = [i for i in plan.exercises if i.title in titles]
    index = MatchIndex(personal.match_entries(db, athlete)) if infos else None
    days = [w.local_date for w in new]
    return {
        "workouts": len(plan.workouts),
        "new": len(new),
        "already_imported": len(plan.workouts) - len(new),
        "first_date": min(days).isoformat() if days else None,
        "last_date": max(days).isoformat() if days else None,
        "exercises": [
            {
                "title": i.title,
                "hevy_type": i.hevy_type,
                "suggested_load_kind": i.suggested_load_kind,
                "sets": i.sets,
                "workouts": i.workouts,
            }
            for i in infos
        ],
        "matches": [_result(index.match(i.title)) for i in infos] if index else [],
        "report": _report(plan, new),
        "weigh_in": _weigh_in(writer.imported_weigh_in(db, athlete)),
    }


@router.post("/import")
async def import_history(request: Request, athlete: CurrentAthlete, db: Db) -> dict[str, Any]:
    body = await _body(request, _Import)
    return await run_in_threadpool(_import, body, athlete, db)


def _import(body: _Import, athlete: Athlete, db) -> dict[str, Any]:
    plan = _plan(athlete, body.export)
    new = writer.new_workouts(db, athlete, plan)
    try:
        written = writer.write(db, athlete, new, body.resolutions, body.bodyweight_kg, utcnow())
        db.commit()
    except writer.Refused as exc:
        db.rollback()
        raise _refused(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.code) from None
    except IntegrityError:  # another request imported the same workouts meanwhile
        db.rollback()
        raise _refused(status.HTTP_409_CONFLICT, "busy") from None
    return {
        "imported": written.imported,
        "already_imported": len(plan.workouts) - len(new),
        "sets": written.sets,
        "report": _report(plan, new),
        "weigh_in": _weigh_in(written.weigh_in),
    }
