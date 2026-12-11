"""Per-row sync writes shared by every logging table.

The phone writes rows first and sends each one with a PUT carrying its client UUID and its
own ``updated_at``. A PUT is an idempotent upsert where **the latest edit wins per row**: a
body older than (or as old as) the stored row is ignored and the stored row is returned.
A DELETE sets the tombstone; a tombstoned row stays deleted, so a later PUT to it is a 404.
Another Athlete's row is a 404 like a missing one, so ids never leak.
"""

import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Any

from sqlalchemy import update
from sqlalchemy.orm import Session

from oritank.db import utcnow
from oritank.models import Athlete
from oritank.ownership import NotFound


def upsert[T](
    db: Session,
    model: type[T],
    row_id: uuid.UUID,
    athlete: Athlete,
    values: dict[str, Any],
    updated_at: datetime,
    created_at: datetime | None = None,
) -> T:
    """Create or update one owned row; the caller has already checked every parent."""
    now = utcnow()
    updated_at = min(updated_at, now)  # a phone clock running ahead must not win forever
    row: Any = db.get(model, row_id)
    if row is not None:
        if row.athlete_id != athlete.id or row.deleted_at is not None:
            raise NotFound
        if updated_at <= row.updated_at:
            return row
        for key, value in values.items():
            setattr(row, key, value)
        row.updated_at = updated_at
    else:
        row = model(
            id=row_id,
            athlete_id=athlete.id,
            created_at=min(created_at or now, now),
            updated_at=updated_at,
            **values,
        )
        db.add(row)
    db.commit()
    db.refresh(row)
    return row


def tombstone(
    db: Session,
    model: type,
    row_id: uuid.UUID,
    athlete: Athlete,
    cascade: Callable[[datetime], None] | None = None,
) -> None:
    """Tombstone one owned row (and, through ``cascade``, its children). Repeats are no-ops."""
    row: Any = db.get(model, row_id)
    if row is None or row.athlete_id != athlete.id:
        raise NotFound
    if row.deleted_at is None:
        now = utcnow()
        row.deleted_at = now
        row.updated_at = now
        if cascade is not None:
            cascade(now)
        db.commit()


def tombstone_where(db: Session, model: Any, now: datetime, *criteria) -> None:
    """Tombstone every live row of ``model`` matching ``criteria``."""
    db.execute(
        update(model)
        .where(model.deleted_at.is_(None), *criteria)
        .values(deleted_at=now, updated_at=now)
        .execution_options(synchronize_session=False)
    )
