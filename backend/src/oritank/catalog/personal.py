"""An Athlete's private layer over the shared Exercise Catalog (issue #27).

Reads:

- `effective_catalog`: the Exercises the Athlete sees, with their overrides (P1) and live
  Variation inheritance (P4) applied, merged-away rows left out (P2).
- `resolve` and `history_ids`: the merge redirect. Every write that takes an exercise id
  stores `resolve(...)`; every history or PR query selects sets with
  `exercise_id IN history_ids(...)`, so sets logged (or queued offline) under a merged-away id
  count for the kept Exercise.

Writes (the caller commits): `create_exercise`, `update_exercise`, `merge`, `confirm_alias`.
Shared rows are never written: edits of a shared Exercise go to `exercise_overrides`.
"""

import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.catalog.matcher import Entry
from oritank.catalog.models import (
    INHERITABLE,
    LOAD_KINDS,
    Exercise,
    ExerciseAlias,
    ExerciseMedia,
    ExerciseMerge,
    ExerciseOverride,
    ExerciseTag,
)
from oritank.catalog.queries import visible_exercises
from oritank.catalog.text import normalise_name
from oritank.db import utcnow
from oritank.models import Athlete
from oritank.ownership import NotFound, scoped

# Fields an Athlete may personalise. On a shared Exercise they are override columns.
EDITABLE = ("name", "load_kind", "load_step", "unilateral", "tags")
MAX_NAME = 200
MAX_TAG = 40
MAX_TAGS = 20
MAX_LOAD_STEP = 100.0


class Invalid(ValueError):
    """A write the Athlete may not make: a bad value or a refused merge."""


def _media_json(m: ExerciseMedia) -> dict[str, Any]:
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


@dataclass
class Effective:
    """One Exercise as this Athlete sees it."""

    row: Exercise
    name: str
    parent_id: uuid.UUID | None
    load_kind: str
    load_step: float
    unilateral: bool
    tags: list[str]
    shared_aliases: list[str]
    athlete_aliases: list[str]
    # Shared rows: the fields this Athlete overrides. Own Variations: the fields still inherited.
    overridden: list[str] = field(default_factory=list)
    inherits: list[str] = field(default_factory=list)
    # Exercises this Athlete merged into this one: the phone's history lookups follow them.
    merged_ids: list[str] = field(default_factory=list)

    @property
    def id(self) -> uuid.UUID:
        return self.row.id

    @property
    def custom(self) -> bool:
        return self.row.athlete_id is not None

    def as_json(self) -> dict[str, Any]:
        ex = self.row
        aliases = sorted({*self._shared_names(), *self.athlete_aliases} - {self.name})
        return {
            "id": str(ex.id),
            "name": self.name,
            "parent_id": str(self.parent_id) if self.parent_id else None,
            "load_kind": self.load_kind,
            "load_step": self.load_step,
            "unilateral": self.unilateral,
            "body_part": ex.body_part,
            "equipment": ex.equipment,
            "muscles": ex.muscles,
            "steps": ex.steps,
            "tags": self.tags,
            "aliases": aliases,
            "is_competition_lift": ex.is_competition_lift,
            "custom": self.custom,
            "overridden": self.overridden,
            "inherits": self.inherits,
            "merged_ids": self.merged_ids,
            "mistakes": ex.mistakes or {},
            "media": [_media_json(m) for m in ex.media],
        }

    def _shared_names(self) -> list[str]:
        # Search and imports still find a renamed Exercise, and the other language's name.
        stored = [n for n in (self.row.name, self.row.name_fr) if n and n != self.name]
        return [*self.shared_aliases, *stored]

    def as_entry(self) -> Entry:
        names = self._shared_names()
        return Entry(str(self.id), self.name, tuple(names), tuple(self.athlete_aliases))


# --- the merge redirect -------------------------------------------------------------------


def _merges(db: Session, athlete: Athlete) -> dict[uuid.UUID, uuid.UUID]:
    rows = db.scalars(scoped(select(ExerciseMerge), ExerciseMerge, athlete))
    return {m.from_exercise_id: m.into_exercise_id for m in rows}


def resolve(db: Session, athlete: Athlete, exercise_id: uuid.UUID) -> uuid.UUID:
    """The Exercise an id stands for after this Athlete's merges (itself if never merged)."""
    return _merges(db, athlete).get(exercise_id, exercise_id)


def history_ids(db: Session, athlete: Athlete, exercise_id: uuid.UUID) -> set[uuid.UUID]:
    """Every exercise id whose sets count for this Exercise: the kept id and all merged into it.

    History and PR queries filter sets with `exercise_id IN history_ids(...)`."""
    merges = _merges(db, athlete)
    kept = merges.get(exercise_id, exercise_id)
    return {kept, *(src for src, into in merges.items() if into == kept)}


# --- reading the effective catalog --------------------------------------------------------


def effective_catalog(db: Session, athlete: Athlete) -> list[Effective]:
    """The Athlete's Exercises, by name: overrides and inheritance applied, merges hidden."""
    rows = {ex.id: ex for ex in db.scalars(visible_exercises(athlete))}
    merges = _merges(db, athlete)
    overrides = {
        o.exercise_id: o
        for o in db.scalars(scoped(select(ExerciseOverride), ExerciseOverride, athlete))
    }
    tags: dict[uuid.UUID, list[str]] = {}
    visible_ids = visible_exercises(athlete).with_only_columns(Exercise.id)
    tag_rows = select(ExerciseTag).where(ExerciseTag.exercise_id.in_(visible_ids))
    for t in db.scalars(tag_rows.order_by(ExerciseTag.tag)):
        tags.setdefault(t.exercise_id, []).append(t.tag)
    shared_aliases: dict[uuid.UUID, list[str]] = {}
    athlete_aliases: dict[uuid.UUID, list[str]] = {}
    alias_rows = db.scalars(
        select(ExerciseAlias)
        .where((ExerciseAlias.athlete_id.is_(None)) | (ExerciseAlias.athlete_id == athlete.id))
        .order_by(ExerciseAlias.alias)
    )
    for a in alias_rows:
        target = athlete_aliases if a.athlete_id else shared_aliases
        target.setdefault(a.exercise_id, []).append(a.alias)

    own: dict[uuid.UUID, Effective] = {}
    for ex in rows.values():
        o = overrides.get(ex.id) if ex.athlete_id is None else None
        values = {f: getattr(ex, f) for f in ("load_kind", "load_step", "unilateral")}
        values["name"] = ex.name_in(athlete.language)
        values["tags"] = tags.get(ex.id, [])
        overridden: list[str] = []
        if o is not None:
            for f in EDITABLE:
                if getattr(o, f) is not None:
                    values[f] = getattr(o, f)
                    overridden.append(f)
        parent = merges.get(ex.parent_id, ex.parent_id) if ex.parent_id else None
        if parent == ex.id or parent not in rows:
            parent = None
        own[ex.id] = Effective(
            row=ex,
            parent_id=parent,
            shared_aliases=shared_aliases.get(ex.id, []),
            athlete_aliases=athlete_aliases.get(ex.id, []),
            overridden=overridden,
            inherits=[f for f in ex.inherits if f in INHERITABLE] if ex.athlete_id else [],
            **values,
        )

    # Live inheritance: an own Variation shows its parent's *effective* value for every field
    # it still inherits. Parents first; a cycle (impossible through the API) just stops.
    done: set[uuid.UUID] = set()

    def settle(eff: Effective, seen: frozenset[uuid.UUID]) -> None:
        if eff.id in done:
            return
        if eff.parent_id and eff.inherits and eff.parent_id not in seen:
            parent = own[eff.parent_id]
            settle(parent, seen | {eff.id})
            for f in eff.inherits:
                if f != "media":
                    setattr(eff, f, list(parent.tags) if f == "tags" else getattr(parent, f))
        done.add(eff.id)

    for eff in own.values():
        settle(eff, frozenset())

    merged_into: dict[uuid.UUID, list[str]] = {}
    for from_id, into_id in merges.items():
        merged_into.setdefault(into_id, []).append(str(from_id))
    for eff in own.values():
        eff.merged_ids = sorted(merged_into.get(eff.id, []))

    visible = [e for e in own.values() if e.id not in merges]
    return sorted(visible, key=lambda e: (e.name.casefold(), str(e.id)))


def effective_exercise(db: Session, athlete: Athlete, exercise_id: uuid.UUID) -> Effective:
    for eff in effective_catalog(db, athlete):
        if eff.id == exercise_id:
            return eff
    raise NotFound


def match_entries(db: Session, athlete: Athlete) -> list[Entry]:
    """The effective catalog as the matcher's input."""
    return [e.as_entry() for e in effective_catalog(db, athlete)]


# --- writes -------------------------------------------------------------------------------


def _visible(db: Session, athlete: Athlete, exercise_id: uuid.UUID) -> Exercise:
    """A shared or own Exercise this Athlete can see and that is not merged away."""
    ex = db.scalars(visible_exercises(athlete).where(Exercise.id == exercise_id)).first()
    if ex is None or exercise_id in _merges(db, athlete):
        raise NotFound
    return ex


def _clean_name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise Invalid("name is required")
    name = " ".join(value.split())
    if len(name) > MAX_NAME:
        raise Invalid("name is too long")
    return name


def _clean(field_name: str, value: Any) -> Any:
    """Validate one non-null field value."""
    if field_name == "name":
        return _clean_name(value)
    if field_name == "load_kind":
        if value not in LOAD_KINDS:
            raise Invalid("unknown load kind")
        return value
    if field_name == "load_step":
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise Invalid("load step must be a number")
        if not 0 <= value <= MAX_LOAD_STEP:
            raise Invalid("load step is out of range")
        return float(value)
    if field_name == "unilateral":
        if not isinstance(value, bool):
            raise Invalid("unilateral must be true or false")
        return value
    # tags (callers only pass EDITABLE fields)
    if not isinstance(value, list) or not all(isinstance(t, str) for t in value):
        raise Invalid("tags must be a list of strings")
    cleaned = sorted({" ".join(t.split()) for t in value} - {""})
    if len(cleaned) > MAX_TAGS or any(len(t) > MAX_TAG for t in cleaned):
        raise Invalid("too many or too long tags")
    return cleaned


def upsert_alias(db: Session, athlete: Athlete, exercise_id: uuid.UUID, alias: str) -> None:
    """Make `alias` an Athlete Alias of `exercise_id`, re-pointing it if it named another."""
    alias = _clean_name(alias)
    normalised = normalise_name(alias)
    if not normalised:
        raise Invalid("alias has no letters or digits")
    row = db.scalars(
        select(ExerciseAlias).where(
            ExerciseAlias.athlete_id == athlete.id, ExerciseAlias.normalised == normalised
        )
    ).first()
    if row is None:
        db.add(
            ExerciseAlias(
                exercise_id=exercise_id, athlete_id=athlete.id, alias=alias, normalised=normalised
            )
        )
    else:
        row.exercise_id = exercise_id
        row.alias = alias
    db.flush()


def create_exercise(db: Session, athlete: Athlete, data: dict[str, Any]) -> uuid.UUID:
    """A custom Exercise. Only `name` is required; `parent_id` makes it a Variation, which
    inherits every INHERITABLE field it is not given."""
    name = _clean_name(data.get("name"))
    given = {f: _clean(f, data[f]) for f in EDITABLE if f != "name" and data.get(f) is not None}
    parent: Effective | None = None
    if data.get("parent_id") is not None:
        parent_id = resolve(db, athlete, _uuid(data["parent_id"]))
        _visible(db, athlete, parent_id)
        parent = effective_exercise(db, athlete, parent_id)
    inherits = [f for f in INHERITABLE if f not in given] if parent else []
    now = utcnow()
    ex = Exercise(
        athlete_id=athlete.id,
        source="custom",
        source_ref=None,
        name=name,
        parent_id=parent.id if parent else None,
        load_kind=given.get("load_kind", parent.load_kind if parent else "external"),
        load_step=given.get("load_step", parent.load_step if parent else 2.5),
        unilateral=given.get("unilateral", False),
        inherits=inherits,
        muscles={},
        steps={},
        is_competition_lift=False,
        hidden=False,
        created_at=now,
        updated_at=now,
    )
    tags = given.get("tags", parent.tags if parent else [])
    ex.tags = [ExerciseTag(tag=t) for t in tags]
    db.add(ex)
    db.flush()
    upsert_alias(db, athlete, ex.id, name)
    return ex.id


def update_exercise(
    db: Session, athlete: Athlete, exercise_id: uuid.UUID, changes: dict[str, Any]
) -> None:
    """Edit an Exercise for this Athlete only. Only the fields present in `changes` move.

    Shared Exercise: writes the override; `None` resets a field to the shared value.
    Own Exercise: edits the row; on a Variation, `None` re-attaches an inherited field and any
    value detaches it. A new name becomes an Athlete Alias."""
    unknown = set(changes) - set(EDITABLE)
    if unknown:
        raise Invalid(f"{sorted(unknown)[0]} cannot be edited")
    ex = _visible(db, athlete, exercise_id)
    cleaned = {f: None if v is None else _clean(f, v) for f, v in changes.items()}
    if ex.athlete_id is None:
        _write_override(db, athlete, ex, cleaned)
    else:
        _edit_own(db, ex, cleaned)
    if cleaned.get("name"):
        upsert_alias(db, athlete, ex.id, cleaned["name"])
    db.flush()


def _write_override(db: Session, athlete: Athlete, ex: Exercise, cleaned: dict) -> None:
    # Unique per (Athlete, Exercise), tombstones included: revive rather than insert.
    row = db.scalars(
        select(ExerciseOverride).where(
            ExerciseOverride.athlete_id == athlete.id, ExerciseOverride.exercise_id == ex.id
        )
    ).first()
    if row is None:
        row = ExerciseOverride(athlete_id=athlete.id, exercise_id=ex.id)
        db.add(row)
    row.deleted_at = None
    for f, value in cleaned.items():
        setattr(row, f, value)
    row.updated_at = utcnow()


def _edit_own(db: Session, ex: Exercise, cleaned: dict) -> None:
    inherits = list(ex.inherits)
    for f, value in cleaned.items():
        if value is None:
            if ex.parent_id is not None and f in INHERITABLE:
                if f not in inherits:
                    inherits.append(f)
                continue
            if f == "tags":
                value = []
            elif f == "unilateral":
                value = False
            else:
                raise Invalid(f"{f} is required")
        elif f in inherits:
            inherits.remove(f)
        if f == "tags":
            ex.tags = [ExerciseTag(tag=t) for t in value]
        else:
            setattr(ex, f, value)
    ex.inherits = [f for f in INHERITABLE if f in inherits]
    ex.updated_at = utcnow()


def merge(db: Session, athlete: Athlete, from_id: uuid.UUID, into_id: uuid.UUID) -> None:
    """Merge into…: `from_id` disappears from this Athlete's catalog, and its history, PRs and
    Aliases count for `into_id`. Private; shared rows and other Athletes are untouched."""
    if from_id == into_id:
        raise Invalid("an Exercise cannot be merged into itself")
    merged = _visible(db, athlete, from_id)
    _visible(db, athlete, into_id)
    gone = effective_exercise(db, athlete, from_id)

    # Keep the redirect flat: whatever pointed at `from` now points at `into`.
    rows = db.scalars(select(ExerciseMerge).where(ExerciseMerge.athlete_id == athlete.id)).all()
    now = utcnow()
    for row in rows:
        if row.into_exercise_id == from_id and row.deleted_at is None:
            row.into_exercise_id = into_id
            row.updated_at = now
    existing = next((r for r in rows if r.from_exercise_id == from_id), None)
    if existing is None:
        db.add(
            ExerciseMerge(athlete_id=athlete.id, from_exercise_id=from_id, into_exercise_id=into_id)
        )
    else:  # an earlier merge that was undone
        existing.into_exercise_id = into_id
        existing.deleted_at = None
        existing.updated_at = now
    db.flush()

    # The merged Exercise's names keep finding the kept one, for this Athlete.
    for alias in db.scalars(
        select(ExerciseAlias).where(
            ExerciseAlias.athlete_id == athlete.id, ExerciseAlias.exercise_id == from_id
        )
    ):
        alias.exercise_id = into_id
    db.flush()
    for name in dict.fromkeys([gone.name, merged.name, *gone.shared_aliases]):
        upsert_alias(db, athlete, into_id, name)


def confirm_alias(db: Session, athlete: Athlete, exercise_id: uuid.UUID, alias: str) -> uuid.UUID:
    """An import spelling the Athlete confirmed: the next import matches it exactly."""
    kept = resolve(db, athlete, exercise_id)
    _visible(db, athlete, kept)
    upsert_alias(db, athlete, kept, alias)
    return kept


def _uuid(value: Any) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise NotFound from None
