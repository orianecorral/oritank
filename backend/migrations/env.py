from alembic import context
from sqlalchemy import create_engine, pool

import oritank.catalog.models  # noqa: F401  (registers the tables)
import oritank.models  # noqa: F401
import oritank.programs.models  # noqa: F401
import oritank.videos.models  # noqa: F401
import oritank.workouts.models  # noqa: F401
from oritank.config import get_settings
from oritank.db import Base

config = context.config
target_metadata = Base.metadata


def database_url() -> str:
    return config.get_main_option("sqlalchemy.url") or get_settings().database_url


def run_migrations_offline() -> None:
    context.configure(url=database_url(), target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    given = config.attributes.get("connection")
    if given is not None:  # `oritank migrate` runs everything in its own transaction
        context.configure(connection=given, target_metadata=target_metadata)
        context.run_migrations()
        return
    engine = create_engine(database_url(), poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
