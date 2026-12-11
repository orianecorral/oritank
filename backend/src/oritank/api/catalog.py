"""The whole Exercise Catalog for the phone to cache and search offline (decision C4)."""

import hashlib

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select

from oritank.api.deps import CurrentAthlete, Db
from oritank.catalog.models import CatalogMeta, Exercise, ExerciseAlias, ExerciseMedia
from oritank.catalog.queries import visible_exercises

router = APIRouter(prefix="/catalog", tags=["catalog"])

# The phone always revalidates; nothing shared may cache an Athlete's own rows.
CACHE_CONTROL = "private, no-cache"


def _fingerprint(db, athlete, seed_version: str | None, media_version: str | None) -> str:
    """Changes whenever anything this Athlete would download changes. Counts and the latest
    updated_at include hidden and deleted rows, because hiding or deleting bumps updated_at."""
    count, latest = db.execute(
        select(func.count(), func.max(Exercise.updated_at)).where(
            or_(Exercise.athlete_id.is_(None), Exercise.athlete_id == athlete.id)
        )
    ).one()
    alias_ids = db.scalars(
        select(ExerciseAlias.id)
        .where(ExerciseAlias.athlete_id == athlete.id)
        .order_by(ExerciseAlias.id)
    ).all()
    raw = "|".join(
        [
            seed_version or "",
            media_version or "",
            str(count),
            latest.isoformat() if latest else "",
            *map(str, alias_ids),
        ]
    )
    return hashlib.sha256(raw.encode()).hexdigest()[:20]


def _matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    tags = [t.strip() for t in if_none_match.split(",")]
    bare = etag.removeprefix("W/")
    return "*" in tags or any(t.removeprefix("W/") == bare for t in tags)


def _media_json(m: ExerciseMedia) -> dict:
    return {
        "kind": m.kind,
        "provider": m.provider,
        "url": m.url,
        "thumb_url": m.thumb_url,
        "licence": m.licence,
        "licence_url": m.licence_url,
        "author": m.author,
        "source_url": m.source_url,
    }


def _as_json(ex: Exercise, athlete_id) -> dict:
    return {
        "id": str(ex.id),
        "name": ex.name,
        "parent_id": str(ex.parent_id) if ex.parent_id else None,
        "load_kind": ex.load_kind,
        "load_step": ex.load_step,
        "body_part": ex.body_part,
        "equipment": ex.equipment,
        "muscles": ex.muscles,
        "steps": ex.steps,
        "tags": [t.tag for t in ex.tags],
        "aliases": sorted(a.alias for a in ex.aliases if a.athlete_id in (None, athlete_id)),
        "is_competition_lift": ex.is_competition_lift,
        "custom": ex.athlete_id is not None,
        "mistakes": ex.mistakes or {},
        "media": [_media_json(m) for m in ex.media],
    }


@router.get("", responses={304: {"description": "The cached catalog is current"}})
def get_catalog(request: Request, athlete: CurrentAthlete, db: Db) -> Response:
    meta = {row.key: row.value for row in db.scalars(select(CatalogMeta))}
    version = _fingerprint(db, athlete, meta.get("version"), meta.get("media_version"))
    etag = f'W/"{version}"'
    headers = {"ETag": etag, "Cache-Control": CACHE_CONTROL}
    if _matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    rows = db.scalars(visible_exercises(athlete).order_by(Exercise.name)).all()
    body = {
        "version": version,
        "attribution": meta.get("attribution"),
        "exercises": [_as_json(ex, athlete.id) for ex in rows],
    }
    return JSONResponse(body, headers=headers)
