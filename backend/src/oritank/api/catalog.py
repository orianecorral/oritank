"""The whole Exercise Catalog for the phone to cache and search offline (decision C4), as this
Athlete sees it: overrides and Variation inheritance applied, merged-away Exercises left out."""

import hashlib

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select

from oritank.api.deps import CurrentAthlete, Db
from oritank.catalog.models import (
    CatalogMeta,
    Exercise,
    ExerciseAlias,
    ExerciseMerge,
    ExerciseOverride,
)
from oritank.catalog.personal import effective_catalog

router = APIRouter(prefix="/catalog", tags=["catalog"])

# The phone always revalidates; nothing shared may cache an Athlete's own rows.
CACHE_CONTROL = "private, no-cache"
# Bump whenever the JSON shape of an Exercise changes, so phones re-download their cache.
FORMAT = "3"  # 2: unilateral, overridden, inherits (#27); 3: merged_ids


def _fingerprint(db, athlete, seed_version: str | None, media_version: str | None) -> str:
    """Changes whenever anything this Athlete would download changes. Counts and the latest
    updated_at include hidden and deleted rows, because hiding or deleting bumps updated_at.
    Overrides and merges count the same way; Aliases by (id, Exercise), since confirming a
    spelling again re-points an existing Alias."""
    count, latest = db.execute(
        select(func.count(), func.max(Exercise.updated_at)).where(
            or_(Exercise.athlete_id.is_(None), Exercise.athlete_id == athlete.id)
        )
    ).one()
    parts = [
        FORMAT,
        athlete.language,
        seed_version or "",
        media_version or "",
        str(count),
        latest.isoformat() if latest else "",
    ]
    for model in (ExerciseOverride, ExerciseMerge):
        n, last = db.execute(
            select(func.count(), func.max(model.updated_at)).where(model.athlete_id == athlete.id)
        ).one()
        parts += [str(n), last.isoformat() if last else ""]
    aliases = db.execute(
        select(ExerciseAlias.id, ExerciseAlias.exercise_id)
        .where(ExerciseAlias.athlete_id == athlete.id)
        .order_by(ExerciseAlias.id)
    ).all()
    parts += [f"{a}:{e}" for a, e in aliases]
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:20]


def _matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    tags = [t.strip() for t in if_none_match.split(",")]
    bare = etag.removeprefix("W/")
    return "*" in tags or any(t.removeprefix("W/") == bare for t in tags)


@router.get("", responses={304: {"description": "The cached catalog is current"}})
def get_catalog(request: Request, athlete: CurrentAthlete, db: Db) -> Response:
    meta = {row.key: row.value for row in db.scalars(select(CatalogMeta))}
    version = _fingerprint(db, athlete, meta.get("version"), meta.get("media_version"))
    etag = f'W/"{version}"'
    headers = {"ETag": etag, "Cache-Control": CACHE_CONTROL}
    if _matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    body = {
        "version": version,
        "attribution": meta.get("attribution"),
        "exercises": [e.as_json() for e in effective_catalog(db, athlete)],
    }
    return JSONResponse(body, headers=headers)
