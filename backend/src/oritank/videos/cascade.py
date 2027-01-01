"""Deleting Lift Videos with what they belong to.

Deleting a set, block or Workout tombstones its clips; a file left with no live clip is
tombstoned too, and its stored object is deleted once the tombstones are committed. The store
can fail, so ``purge_objects`` only marks ``object_deleted_at`` after a successful delete, and
``oritank purge-videos`` retries whatever is left.
"""

import logging
import uuid
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.db import utcnow
from oritank.models import Athlete
from oritank.videos.models import LiftVideo, RepReview, VideoFile
from oritank.videos.storage import VideoStorage, object_key
from oritank.workouts.sync import tombstone_where

log = logging.getLogger(__name__)


def tombstone_clips(db: Session, athlete: Athlete, now: datetime, *criteria) -> None:
    """Tombstone the Athlete's live clips matching ``criteria`` and the files they orphan."""
    owned = (LiftVideo.athlete_id == athlete.id, LiftVideo.deleted_at.is_(None), *criteria)
    touched = set(db.scalars(select(LiftVideo.file_id).where(*owned)))
    tombstone_where(db, LiftVideo, now, *owned)
    tombstone_orphans(db, athlete, now, touched)


def tombstone_of_sets(db: Session, athlete: Athlete, now: datetime, set_ids) -> None:
    """Tombstone the clips and the rep reviews of the sets in ``set_ids`` (ids or a select)."""
    tombstone_clips(db, athlete, now, LiftVideo.set_id.in_(set_ids))
    mine = (RepReview.athlete_id == athlete.id, RepReview.set_id.in_(set_ids))
    tombstone_where(db, RepReview, now, *mine)


def tombstone_orphans(db: Session, athlete: Athlete, now: datetime, file_ids: set) -> None:
    if not file_ids:
        return
    still_used = select(LiftVideo.file_id).where(
        LiftVideo.deleted_at.is_(None), LiftVideo.file_id.in_(file_ids)
    )
    tombstone_where(
        db,
        VideoFile,
        now,
        VideoFile.athlete_id == athlete.id,
        VideoFile.id.in_(file_ids),
        VideoFile.id.not_in(still_used),
    )


def purge_objects(db: Session, storage: VideoStorage, athlete: Athlete | None = None) -> int:
    """Delete the stored object of every tombstoned file not purged yet. Returns the failures."""
    stmt = select(VideoFile).where(
        VideoFile.deleted_at.is_not(None), VideoFile.object_deleted_at.is_(None)
    )
    if athlete is not None:
        stmt = stmt.where(VideoFile.athlete_id == athlete.id)
    failures = 0
    for file in db.scalars(stmt).all():
        try:
            storage.delete(object_key(file.athlete_id, file.id))
        except Exception:  # the store is down: keep the row for the next purge
            log.warning("could not delete the object of video file %s", file.id)
            failures += 1
            continue
        file.object_deleted_at = utcnow()
    db.commit()
    return failures


def delete_all_objects(db: Session, storage: VideoStorage, athlete: Athlete) -> None:
    """Delete every stored object of an Athlete about to be erased. Raises if the store fails:
    once the rows are gone, nothing would remember what is left there."""
    files = select(VideoFile).where(
        VideoFile.athlete_id == athlete.id, VideoFile.object_deleted_at.is_(None)
    )
    for file in db.scalars(files):
        storage.delete(object_key(file.athlete_id, file.id))


def delete_object_now(storage: VideoStorage, athlete_id: uuid.UUID, file_id: uuid.UUID) -> None:
    try:
        storage.delete(object_key(athlete_id, file_id))
    except Exception:
        log.warning("could not delete the object of video file %s", file_id)
