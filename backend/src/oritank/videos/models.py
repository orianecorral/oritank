"""Lift Videos (#40): uploaded originals and the clips attached to logged sets.

Decision V2: one upload per original, many clips.

* A **video file** is one original as picked on the phone, uploaded once and never
  re-encoded. Its object key is derived from the Athlete and file ids
  (``oritank.videos.storage.object_key``), never sent by the phone. ``uploaded_at`` is set only by
  the server, after it has checked the stored object; ``object_deleted_at`` records that the
  object of a tombstoned file is gone from the store.
* A **Lift Video** is one trimmed part of a file (at most 60 s) attached to one ``workout_sets``
  row, so parts of one recording can go to different sets and share the upload. The Exercise,
  load, reps, date and whether it was an Attempt come from that set. The camera angle is one tap
  (default side); ``rep_calls`` are the Athlete's optional per-rep calls, v2's reference set.

* A **rep review** is what the phone measured on a video of one set: each rep's times, range and
  angles. The video is analysed on the phone and never sent; its images stay there.

The tables are owned, synced and pulled like the logging tables.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, Float, ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from oritank.changes import PulledMixin
from oritank.db import Base, SyncMixin
from oritank.ownership import OwnedMixin

ANGLES = ("side", "front", "back", "other")
CONTENT_TYPES = ("video/mp4", "video/quicktime", "video/webm")
MAX_BYTES = 500 * 1024 * 1024
MAX_CLIP_S = 60.0
MAX_PER_SET = 2
MOVEMENTS = ("squat", "pull", "dip", "muscle_up")


class VideoFile(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "video_files"

    content_type: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    duration_s: Mapped[float | None] = mapped_column(Float)
    # When the clip was filmed (the file's time on the phone), to suggest the closest set.
    recorded_at: Mapped[datetime | None]
    uploaded_at: Mapped[datetime | None]
    object_deleted_at: Mapped[datetime | None]


class LiftVideo(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "lift_videos"

    file_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("video_files.id"), index=True)
    set_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workout_sets.id"), index=True)
    trim_start_s: Mapped[float] = mapped_column(Float)
    trim_end_s: Mapped[float] = mapped_column(Float)
    angle: Mapped[str] = mapped_column(String(8), default="side")
    rep_calls: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default="[]"
    )


class RepReview(SyncMixin, PulledMixin, OwnedMixin, Base):
    __tablename__ = "rep_reviews"

    set_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workout_sets.id"), index=True)
    movement: Mapped[str] = mapped_column(String(16))
    reps: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default="[]")
