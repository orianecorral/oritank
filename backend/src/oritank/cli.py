"""Server commands. The first Account is created here; it can then invite others."""

import argparse
import getpass
import sys
from collections.abc import Callable

from sqlalchemy import Engine
from sqlalchemy.orm import Session

from oritank import accounts


def read_password(prompt: str) -> str:
    """Prompt on a terminal; read one line from stdin when piped (scripted deploys)."""
    if sys.stdin.isatty():
        return getpass.getpass(prompt)
    return sys.stdin.readline().rstrip("\r\n")


def _create_account(args, read_password, session: Session) -> int:
    password = read_password("Password: ")
    if password != read_password("Repeat password: "):
        print("Passwords do not match.", file=sys.stderr)
        return 1
    try:
        first = not accounts.has_owner(session)
        accounts.create_account(session, args.email, password).can_invite = first
    except accounts.EmailTaken:
        print("An account with this email already exists.", file=sys.stderr)
        return 1
    except accounts.InvalidEmail:
        print("That email address is not valid.", file=sys.stderr)
        return 1
    except accounts.WeakPassword:
        print(
            f"The password needs at least {accounts.MIN_PASSWORD_LENGTH} characters.",
            file=sys.stderr,
        )
        return 1
    session.commit()
    print(f"Account created for {accounts.normalise_email(args.email)}.")
    return 0


def _seed_catalog(session: Session) -> int:
    from oritank.catalog.seeding import (
        load_packaged_media,
        load_packaged_seed,
        seed_catalog,
        seed_media,
    )

    seed = load_packaged_seed()
    media = load_packaged_media()
    counts = seed_catalog(session, seed)
    media_counts = seed_media(session, media)
    session.commit()
    summary = ", ".join(f"{n} {k}" for k, n in counts.items())
    media_summary = ", ".join(f"{n} {k}" for k, n in media_counts.items())
    print(f"Catalog {seed['version']}: {summary}.")
    print(f"Exercise Schema media {media['version']}: {media_summary}.")
    return 0


def _migrate(engine, *, allow_loss: bool) -> int:
    from oritank import release

    if release.is_preview():
        print("Not the production site: the database is left alone.")
        return 0
    before, after = release.migrate(engine, release.default_config(), allow_loss=allow_loss)
    print(f"Database at {after}" + ("." if before == after else f" (was {before or 'empty'})."))
    with Session(engine) as session:
        refreshed = release.refresh_catalog(session)
    print("Catalog refreshed." if refreshed else "Catalog up to date.")
    return 0


def _dev_db(args) -> int:  # pragma: no cover - starts a long-lived local server
    import pgserver
    import psycopg

    srv = pgserver.get_server(args.data_dir, cleanup_mode=None)
    uri = srv.get_uri()
    with psycopg.connect(uri, autocommit=True) as conn:
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname = 'oritank'").fetchone():
            conn.execute("CREATE DATABASE oritank")
    url = uri.rpartition("/")[0].replace("postgresql://", "postgresql+psycopg://", 1)
    print(f"ORITANK_DATABASE_URL={url}/oritank")
    return 0


def _purge_videos(session: Session, storage) -> int:
    from oritank.videos.cascade import purge_objects

    failures = purge_objects(session, storage)
    if failures:
        print(f"{failures} video objects could not be deleted; run again later.", file=sys.stderr)
        return 1
    print("Deleted Lift Videos are gone from storage.")
    return 0


def main(
    argv: list[str] | None = None,
    *,
    read_password: Callable[[str], str] = read_password,
    session_factory: Callable[[], Session] | None = None,
    engine: Engine | None = None,
) -> int:
    parser = argparse.ArgumentParser(prog="oritank")
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create-account", help="create an Account and its Athlete")
    create.add_argument("--email", required=True)
    sub.add_parser("seed-catalog", help="load or refresh the shared Exercise Catalog")
    release = sub.add_parser("migrate", help="update the schema and catalog, as a deploy does")
    release.add_argument(
        "--allow-loss", action="store_true", help="accept a migration that removes rows"
    )
    sub.add_parser("purge-videos", help="delete the stored objects of deleted Lift Videos")
    dev = sub.add_parser("dev-db", help="start an embedded Postgres for local development")
    dev.add_argument("--data-dir", default=".devdb")
    args = parser.parse_args(argv)

    if args.command == "dev-db":  # pragma: no cover
        return _dev_db(args)
    if args.command == "migrate":
        if engine is None:  # pragma: no cover
            from oritank.db import get_engine

            engine = get_engine()
        return _migrate(engine, allow_loss=args.allow_loss)

    def run(session: Session) -> int:
        if args.command == "seed-catalog":
            return _seed_catalog(session)
        if args.command == "purge-videos":
            from oritank.api.deps import get_storage

            return _purge_videos(session, get_storage())
        return _create_account(args, read_password, session)

    if session_factory is not None:
        return run(session_factory())
    from oritank.db import get_engine  # pragma: no cover

    with Session(get_engine()) as session:  # pragma: no cover
        return run(session)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
