"""Athlete-owned data.

Every owned table mixes in `OwnedMixin` (and `SyncMixin`). Queries on owned data go through
`scoped` or `get_owned`, which filter by the signed-in Athlete and hide tombstoned rows.
A row belonging to another Athlete is reported as not found, never as forbidden, so its
existence doesn't leak. Every owned table gets a cross-athlete test.

Shared tables (the catalog, Rulesets, media mapping) have no `athlete_id` and are
read-only for athletes; personal changes to shared rows live in owned override tables.
"""

import uuid

from sqlalchemy import ForeignKey, Select, select
from sqlalchemy.orm import Mapped, Session, declared_attr, mapped_column

from oritank.models import Athlete


class OwnedMixin:
    @declared_attr
    def athlete_id(cls) -> Mapped[uuid.UUID]:
        return mapped_column(ForeignKey("athletes.id", ondelete="CASCADE"), index=True)


class NotFound(Exception):
    pass


def scoped(stmt: Select, model: type, athlete: Athlete) -> Select:
    return stmt.where(model.athlete_id == athlete.id, model.deleted_at.is_(None))


def get_owned[T](db: Session, model: type[T], row_id: uuid.UUID, athlete: Athlete) -> T:
    row = db.scalars(scoped(select(model), model, athlete).where(model.id == row_id)).first()
    if row is None:
        raise NotFound
    return row
