"""The Exercise Catalog.

One `exercises` table holds both the shared catalog (athlete_id NULL, seeded, read-only for
athletes) and each Athlete's own custom Exercises (athlete_id set). Logged sets therefore
always point at one table. Seeded rows have deterministic ids, so reseeding never detaches
history; rows dropped from the seed are hidden, never deleted.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from oritank.db import Base, utcnow

LOAD_KINDS = ("external", "weighted_bodyweight", "assisted", "bodyweight", "timed")


class Exercise(Base):
    __tablename__ = "exercises"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    athlete_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("athletes.id", ondelete="CASCADE"), index=True
    )
    source: Mapped[str] = mapped_column(String(16))  # exds | oritank | custom
    source_ref: Mapped[str | None] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(200))
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("exercises.id"), index=True)
    load_kind: Mapped[str] = mapped_column(String(24))
    load_step: Mapped[float] = mapped_column(Float)
    body_part: Mapped[str | None] = mapped_column(String(40))
    equipment: Mapped[str | None] = mapped_column(String(40))
    muscles: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    steps: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    mistakes: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    is_competition_lift: Mapped[bool] = mapped_column(Boolean, default=False)
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow)
    deleted_at: Mapped[datetime | None]

    tags: Mapped[list["ExerciseTag"]] = relationship(
        cascade="all, delete-orphan", order_by="ExerciseTag.tag", lazy="selectin"
    )
    aliases: Mapped[list["ExerciseAlias"]] = relationship(
        cascade="all, delete-orphan", order_by="ExerciseAlias.alias", lazy="selectin"
    )
    media: Mapped[list["ExerciseMedia"]] = relationship(
        cascade="all, delete-orphan", order_by="ExerciseMedia.position", lazy="selectin"
    )


class ExerciseTag(Base):
    __tablename__ = "exercise_tags"

    exercise_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="CASCADE"), primary_key=True
    )
    tag: Mapped[str] = mapped_column(String(40), primary_key=True)


class ExerciseAlias(Base):
    """Another name for an Exercise. Shared Aliases have no athlete; learned ones do."""

    __tablename__ = "exercise_aliases"
    __table_args__ = (
        UniqueConstraint(
            "athlete_id",
            "normalised",
            name="uq_exercise_aliases_scope",
            postgresql_nulls_not_distinct=True,
        ),
        Index("ix_exercise_aliases_normalised", "normalised"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    exercise_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="CASCADE"), index=True
    )
    athlete_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("athletes.id", ondelete="CASCADE")
    )
    alias: Mapped[str] = mapped_column(String(200))
    normalised: Mapped[str] = mapped_column(String(200))


class ExerciseMedia(Base):
    """One openly licensed Exercise Schema item, hot-linked from wger or Wikimedia Commons.

    Shared and seeded from `catalog/seed/media.json`; every row passed
    `oritank.catalog.media.validate_item` before it was written."""

    __tablename__ = "exercise_media"

    exercise_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(8))  # image | video
    provider: Mapped[str] = mapped_column(String(16))  # wger | commons
    url: Mapped[str] = mapped_column(String(500))
    thumb_url: Mapped[str | None] = mapped_column(String(500))
    licence: Mapped[str] = mapped_column(String(24))
    licence_url: Mapped[str] = mapped_column(String(200))
    author: Mapped[str] = mapped_column(String(200))
    source_url: Mapped[str] = mapped_column(String(500))


class CatalogMeta(Base):
    __tablename__ = "catalog_meta"

    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[Any] = mapped_column(JSONB)
