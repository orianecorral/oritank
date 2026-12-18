"""Load the catalog and media seeds into the database: idempotent upserts by deterministic id."""

import json
import uuid
from importlib import resources

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from oritank.catalog.build import exercise_id
from oritank.catalog.media import validate_item
from oritank.catalog.models import CatalogMeta, Exercise, ExerciseAlias, ExerciseMedia, ExerciseTag
from oritank.catalog.text import normalise_name
from oritank.db import utcnow

_FIELDS = (
    "source",
    "source_ref",
    "name",
    "load_kind",
    "load_step",
    "body_part",
    "equipment",
    "muscles",
    "steps",
    "is_competition_lift",
    "mistakes",
    "name_fr",
)
_MEDIA_FIELDS = (
    "kind",
    "provider",
    "url",
    "thumb_url",
    "licence",
    "licence_url",
    "author",
    "source_url",
)


def _packaged(name: str) -> dict:
    return json.loads(resources.files("oritank.catalog.seed").joinpath(name).read_text("utf-8"))


def load_packaged_seed() -> dict:
    return _packaged("catalog.json")


def load_packaged_media() -> dict:
    return _packaged("media.json")


_OPTIONAL = {"mistakes": {}, "name_fr": None}


def _value(e: dict, field: str):
    return e.get(field, _OPTIONAL[field]) if field in _OPTIONAL else e[field]


def _set_meta(db: Session, key: str, value) -> None:
    row = db.get(CatalogMeta, key)
    if row is None:
        db.add(CatalogMeta(key=key, value=value))
    elif row.value != value:
        row.value = value


def seed_catalog(db: Session, seed: dict) -> dict[str, int]:
    """Upsert the shared catalog. Rows missing from the seed are hidden, never deleted,
    because logged sets may point at them. Athletes' own Exercises are never touched.
    The caller commits."""
    entries = {uuid.UUID(e["id"]): e for e in seed["exercises"]}
    for e in entries.values():
        if e["parent_id"] and uuid.UUID(e["parent_id"]) not in entries:
            raise ValueError(f"{e['name']!r}: parent {e['parent_id']} is not in the seed")

    existing = {
        ex.id: ex for ex in db.scalars(select(Exercise).where(Exercise.athlete_id.is_(None)))
    }
    counts = {"inserted": 0, "updated": 0, "hidden": 0, "unchanged": 0}
    now = utcnow()

    for ex_id, e in entries.items():
        tags = sorted(set(e["tags"]))
        aliases = sorted(set(e["aliases"]))
        parent = uuid.UUID(e["parent_id"]) if e["parent_id"] else None
        row = existing.get(ex_id)
        if row is None:
            row = Exercise(id=ex_id, athlete_id=None, hidden=False, parent_id=None)
            for field in _FIELDS:
                setattr(row, field, _value(e, field))
            row.tags = [ExerciseTag(tag=t) for t in tags]
            row.aliases = [ExerciseAlias(alias=a, normalised=normalise_name(a)) for a in aliases]
            db.add(row)
            counts["inserted"] += 1
            continue
        changed = row.hidden
        row.hidden = False
        for field in _FIELDS:
            if getattr(row, field) != _value(e, field):
                setattr(row, field, _value(e, field))
                changed = True
        if row.parent_id != parent:
            changed = True
        if [t.tag for t in row.tags] != tags:
            row.tags = [ExerciseTag(tag=t) for t in tags]
            changed = True
        shared_aliases = [a for a in row.aliases if a.athlete_id is None]
        if sorted(a.alias for a in shared_aliases) != aliases:
            for a in shared_aliases:
                row.aliases.remove(a)
            db.flush()  # free the unique (scope, normalised) slots before re-adding
            row.aliases.extend(
                ExerciseAlias(alias=a, normalised=normalise_name(a)) for a in aliases
            )
            changed = True
        if changed:
            row.updated_at = now
            counts["updated"] += 1
        else:
            counts["unchanged"] += 1

    db.flush()
    # Parents in a second pass, so the seed order never matters.
    for ex_id, e in entries.items():
        parent = uuid.UUID(e["parent_id"]) if e["parent_id"] else None
        row = db.get(Exercise, ex_id)
        if row.parent_id != parent:
            row.parent_id = parent

    for ex_id, row in existing.items():
        if ex_id not in entries and not row.hidden:
            row.hidden = True
            row.updated_at = now
            counts["hidden"] += 1

    _set_meta(db, "version", seed["version"])
    _set_meta(db, "attribution", seed["attribution"])
    db.flush()
    return counts


def seed_media(db: Session, seed: dict) -> dict[str, int]:
    """Replace each shared Exercise's Schema media with the seed's, in order.

    Every item is re-checked against the licence, credit and https host rules, and every key
    must name a shared Exercise; on any problem nothing is written. Media of Exercises the seed
    no longer lists is cleared. Run after `seed_catalog`. The caller commits."""
    errors: list[str] = []
    wanted: dict[uuid.UUID, list[dict]] = {}
    shared = set(db.scalars(select(Exercise.id).where(Exercise.athlete_id.is_(None))))
    for key, items in seed["media"].items():
        ex_id = uuid.UUID(exercise_id(key))
        if ex_id not in shared:
            errors.append(f"{key}: not a shared exercise")
            continue
        for position, item in enumerate(items):
            for problem in validate_item(item):
                errors.append(f"{key} #{position}: {problem}")
        wanted[ex_id] = [{f: item[f] for f in _MEDIA_FIELDS} for item in items]
    if errors:
        raise ValueError("media seed rejected:\n  " + "\n  ".join(errors))

    current: dict[uuid.UUID, list[dict]] = {}
    for row in db.scalars(select(ExerciseMedia).order_by(ExerciseMedia.position)):
        current.setdefault(row.exercise_id, []).append({f: getattr(row, f) for f in _MEDIA_FIELDS})

    counts = {"replaced": 0, "unchanged": 0, "cleared": 0}
    for ex_id in current.keys() - wanted.keys():
        db.execute(delete(ExerciseMedia).where(ExerciseMedia.exercise_id == ex_id))
        counts["cleared"] += 1
    for ex_id, items in wanted.items():
        if current.get(ex_id) == items:
            counts["unchanged"] += 1
            continue
        db.execute(delete(ExerciseMedia).where(ExerciseMedia.exercise_id == ex_id))
        db.add_all(
            ExerciseMedia(exercise_id=ex_id, position=i, **item) for i, item in enumerate(items)
        )
        counts["replaced"] += 1

    _set_meta(db, "media_version", seed["version"])
    db.flush()
    db.expire_all()  # Exercise.media relationships loaded earlier are stale now
    return counts
