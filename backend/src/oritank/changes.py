"""The change feed behind the pull side of sync (``GET /api/sync/changes``).

Every pulled table carries ``sync_xid``: a Postgres trigger sets it to the id of the
transaction that last inserted or updated the row (tombstones included). A pull answers with
a cursor built from its snapshot's ``xmin``: every transaction below it has finished, so the
next pull asks for ``sync_xid >= cursor`` and cannot skip a row that committed late. Rows
written after ``xmin`` may come twice; applying a row is idempotent, so that is harmless.
Nothing here trusts a client clock.

Pages walk the tables in registry order (parents first), keyset-paged by ``(sync_xid, id)``.
A page cursor (``p.``) carries where the walk stands; the last page returns a final cursor
(``s.``) for the next pull. ``s.0`` (and no cursor at all) is a full pull: live rows only.
"""

import re
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import BigInteger, FetchedValue, Index, Select, select, text, tuple_
from sqlalchemy.orm import Mapped, Session, declared_attr, mapped_column

from oritank.models import Athlete

XID = "pg_current_xact_id()::text::bigint"
SNAPSHOT_XMIN = "pg_snapshot_xmin(pg_current_snapshot())::text::bigint"
MAX_XID = 2**62  # far above any real 64-bit xid; anything larger is a forged cursor


class PulledMixin:
    """A synced table the phone pulls. ``sync_xid`` is set by the database, never by code.

    The index matches the one ``track_ddl`` creates, so models and migrations agree.
    """

    sync_xid: Mapped[int] = mapped_column(
        BigInteger, server_default=FetchedValue(), server_onupdate=FetchedValue()
    )

    @declared_attr.directive
    def __table_args__(cls) -> tuple:
        name = cls.__tablename__  # type: ignore[attr-defined]
        return (Index(f"ix_{name}_athlete_sync", "athlete_id", "sync_xid", "id"),)


def track_ddl(table: str) -> list[str]:
    """SQL that adds ``sync_xid`` to ``table``: column, backfill, index and trigger.

    A migration runs these for every table it adds to the pull; ``untrack_ddl`` undoes them.
    """
    table = _identifier(table)
    return [
        f"ALTER TABLE {table} ADD COLUMN sync_xid BIGINT",
        f"UPDATE {table} SET sync_xid = {XID}",  # noqa: S608 (a checked identifier)
        f"ALTER TABLE {table} ALTER COLUMN sync_xid SET NOT NULL",
        f"CREATE INDEX ix_{table}_athlete_sync ON {table} (athlete_id, sync_xid, id)",
        f"CREATE TRIGGER {table}_sync_xid BEFORE INSERT OR UPDATE ON {table} "
        "FOR EACH ROW EXECUTE FUNCTION oritank_stamp_sync_xid()",
    ]


def untrack_ddl(table: str) -> list[str]:
    table = _identifier(table)
    return [
        f"DROP TRIGGER {table}_sync_xid ON {table}",
        f"DROP INDEX ix_{table}_athlete_sync",
        f"ALTER TABLE {table} DROP COLUMN sync_xid",
    ]


def _identifier(table: str) -> str:
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,40}", table):
        raise ValueError(f"not a plain table name: {table!r}")
    return table


STAMP_FUNCTION = f"""
CREATE FUNCTION oritank_stamp_sync_xid() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.sync_xid := {XID};
    RETURN NEW;
END $$
"""


# Keyset position before every row of a table: real xids are never 0.
TABLE_START = (0, uuid.UUID(int=0))


class BadCursor(ValueError):
    pass


@dataclass(frozen=True)
class Cursor:
    """Where a pull stands. ``table`` is None on a final cursor."""

    since: int
    upto: int = 0
    table: int | None = None
    after: tuple[int, uuid.UUID] | None = None

    def encode(self) -> str:
        if self.table is None:
            return f"s.{self.since}"
        assert self.after is not None
        return f"p.{self.since}.{self.upto}.{self.table}.{self.after[0]}.{self.after[1]}"


_FINAL = re.compile(r"s\.(\d{1,19})")
_PAGE = re.compile(
    r"p\.(\d{1,19})\.(\d{1,19})\.(\d{1,3})\.(\d{1,19})\."
    r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"
)


def parse_cursor(raw: str | None, table_count: int) -> Cursor:
    if raw is None:
        return Cursor(since=0)
    if m := _FINAL.fullmatch(raw):
        return Cursor(since=_xid(m[1]))
    if m := _PAGE.fullmatch(raw):
        table = int(m[3])
        if table >= table_count:
            raise BadCursor("unknown table")
        return Cursor(
            since=_xid(m[1]),
            upto=_xid(m[2]),
            table=table,
            after=(_xid(m[4]), uuid.UUID(m[5])),
        )
    raise BadCursor("malformed cursor")


def _xid(digits: str) -> int:
    value = int(digits)
    if value > MAX_XID:
        raise BadCursor("xid out of range")
    return value


@dataclass
class Page:
    rows: dict[str, list[Any]]
    cursor: Cursor
    more: bool


def changes_page(
    db: Session, athlete: Athlete, models: list[tuple[str, Any]], cursor: Cursor, limit: int
) -> Page:
    """Up to ``limit`` changed rows in all, walking ``models`` from the cursor on."""
    if cursor.table is None:
        # A new walk: everything below this snapshot's xmin has finished, so the next walk
        # can start there.
        cursor = Cursor(
            since=cursor.since, upto=db.execute(text(f"SELECT {SNAPSHOT_XMIN}")).scalar_one()
        )
        start, after = 0, None
    else:
        start, after = cursor.table, cursor.after
    rows: dict[str, list[Any]] = {name: [] for name, _ in models}
    budget = limit
    for index in range(start, len(models)):
        name, model = models[index]
        if budget == 0:  # the page is full; the next one starts at this table
            return Page(rows, Cursor(cursor.since, cursor.upto, index, TABLE_START), more=True)
        stmt: Select = select(model).where(model.athlete_id == athlete.id)
        if cursor.since == 0:
            stmt = stmt.where(model.deleted_at.is_(None))
        else:
            stmt = stmt.where(model.sync_xid >= cursor.since)
        if index == start and after is not None:
            stmt = stmt.where(tuple_(model.sync_xid, model.id) > tuple_(*after))
        found = list(db.scalars(stmt.order_by(model.sync_xid, model.id).limit(budget + 1)))
        if len(found) > budget:
            rows[name] = found[:budget]
            last = found[budget - 1]
            here = Cursor(cursor.since, cursor.upto, index, (last.sync_xid, last.id))
            return Page(rows, here, more=True)
        rows[name] = found
        budget -= len(found)
    return Page(rows, Cursor(since=cursor.upto), more=False)
