"""Load the catalog seed into the database: an idempotent upsert by deterministic id."""

import json
import uuid
from importlib import resources

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.catalog.models import CatalogMeta, Exercise, ExerciseAlias, ExerciseTag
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
)


def load_packaged_seed() -> dict:
    text = resources.files("oritank.catalog.seed").joinpath("catalog.json").read_text("utf-8")
    return json.loads(text)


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
                setattr(row, field, e[field])
            row.tags = [ExerciseTag(tag=t) for t in tags]
            row.aliases = [ExerciseAlias(alias=a, normalised=normalise_name(a)) for a in aliases]
            db.add(row)
            counts["inserted"] += 1
            continue
        changed = row.hidden
        row.hidden = False
        for field in _FIELDS:
            if getattr(row, field) != e[field]:
                setattr(row, field, e[field])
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
