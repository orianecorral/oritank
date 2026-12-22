"""What a deployment does to the database before the new code goes live: `oritank migrate`.

Vercel runs it as the API's build command. Anything wrong raises, the build fails, and the
version already online keeps running on a database that did not change.
"""

import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, Engine, inspect, text
from sqlalchemy.orm import Session

from oritank.catalog.models import CatalogMeta
from oritank.catalog.seeding import (
    load_packaged_media,
    load_packaged_seed,
    seed_catalog,
    seed_media,
)

# Any constant: two deployments at once take turns.
LOCK = 7_034_172
# The app is in use meanwhile. Give up rather than hold everyone's requests behind a lock.
LOCK_TIMEOUT = "10s"


class RowsLost(Exception):
    pass


def is_preview() -> bool:
    """On Vercel, but not for the real site: such a build must never touch real data."""
    return os.environ.get("VERCEL_ENV", "production") != "production"


def row_counts(conn: Connection) -> dict[str, int]:
    quote = conn.dialect.identifier_preparer.quote
    return {
        table: conn.execute(text(f"SELECT count(*) FROM {quote(table)}")).scalar_one()  # noqa: S608
        for table in inspect(conn).get_table_names()
        if table != "alembic_version"
    }


def _revision(conn: Connection) -> str | None:
    if "alembic_version" not in inspect(conn).get_table_names():
        return None
    return conn.execute(text("SELECT version_num FROM alembic_version")).scalar()


def migrate(engine: Engine, config: Config, *, allow_loss: bool = False) -> tuple[str | None, str]:
    """Bring the schema to the newest revision, all or nothing. Returns (before, after).

    Every migration runs in one transaction. If any table ends up with fewer rows, or gone, all
    of it is rolled back: a migration meant to delete is run by hand, with `allow_loss`.
    """
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))
        conn.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": LOCK})
        before, counts = _revision(conn), row_counts(conn)
        config.attributes["connection"] = conn
        command.upgrade(config, "head")
        after = row_counts(conn)
        lost = {t: (n, after.get(t, 0)) for t, n in counts.items() if after.get(t, 0) < n}
        if lost and not allow_loss:
            detail = ", ".join(f"{t} {a} -> {b}" for t, (a, b) in sorted(lost.items()))
            raise RowsLost(f"rows would be lost, nothing was changed: {detail}")
        return before, _revision(conn) or ""


def refresh_catalog(session: Session) -> bool:
    """Load the packaged Exercise Catalog when the database has another version of it."""
    seed, media = load_packaged_seed(), load_packaged_media()
    stored = {
        key: row.value
        for key in ("version", "media_version")
        if (row := session.get(CatalogMeta, key)) is not None
    }
    if stored == {"version": seed["version"], "media_version": media["version"]}:
        return False
    seed_catalog(session, seed)
    seed_media(session, media)
    session.commit()
    return True


def default_config() -> Config:
    """backend/alembic.ini: the command runs from there, as the build does."""
    path = Path("alembic.ini").resolve()
    if not path.is_file():
        raise FileNotFoundError(f"{path}: run this from backend/")
    return Config(str(path))
