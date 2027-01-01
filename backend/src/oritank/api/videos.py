"""Lift Videos API (#40): video files, the clips attached to sets, and their signed links.

Files and clips are synced rows like the logging ones (``oritank.workouts.sync``): idempotent
PUT by client UUID where the latest edit wins, tombstoning DELETE, deletes stick, and another
Athlete's row is a 404. The bytes never pass through these routes:

1. ``POST /video-files/{id}/upload-url`` signs a PUT of exactly the declared type and size to
   the file's own key (the store refuses anything else).
2. The phone PUTs the original there, then ``POST /video-files/{id}/complete``: the server
   checks the stored object's size, type and first bytes, and deletes it if they are wrong.
3. ``GET /lift-videos/{id}/view`` checks ownership and returns a short-lived signed GET.

With the local store (development and tests), ``/video-blobs/{key}`` plays the bucket's part:
its signed link is the only credential, exactly like a presigned S3 URL.
"""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, Response, status
from fastapi.responses import FileResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select

from oritank.api.deps import CurrentAccount, CurrentAthlete, Db, VideoStore, get_storage
from oritank.api.logging import _Body, _Out
from oritank.db import utcnow
from oritank.models import Athlete
from oritank.ownership import NotFound, get_owned
from oritank.videos.cascade import (
    delete_object_now,
    purge_objects,
    tombstone_clips,
    tombstone_orphans,
)
from oritank.videos.models import (
    MAX_BYTES,
    MAX_CLIP_S,
    MAX_PER_SET,
    LiftVideo,
    RepReview,
    VideoFile,
)
from oritank.videos.storage import BadKey, BadSignature, LocalStorage, object_key
from oritank.workouts.models import WorkoutSet
from oritank.workouts.sync import tombstone, upsert

__all__ = ["get_storage", "router"]

router = APIRouter(tags=["videos"])

ContentType = Literal["video/mp4", "video/quicktime", "video/webm"]
MAX_SECONDS = 86_400.0
MAGIC_BYTES = 12


# --- video files -----------------------------------------------------------------------------


class FileBody(_Body):
    content_type: ContentType
    size_bytes: int = Field(ge=1, le=MAX_BYTES)
    duration_s: float | None = Field(default=None, ge=0, le=MAX_SECONDS)
    recorded_at: AwareDatetime | None = None
    # Sent back by the phone with the rest of a pulled row; only the server sets it.
    uploaded_at: AwareDatetime | None = None


class FileOut(_Out):
    content_type: str
    size_bytes: int
    duration_s: float | None
    recorded_at: datetime | None
    uploaded_at: datetime | None


class SignedOut(BaseModel):
    url: str
    method: str
    headers: dict[str, str]
    expires_at: datetime


@router.put("/video-files/{row_id}")
def put_file(row_id: uuid.UUID, body: FileBody, athlete: CurrentAthlete, db: Db) -> FileOut:
    stored = db.get(VideoFile, row_id)
    if (
        stored is not None
        and stored.athlete_id == athlete.id
        and stored.uploaded_at is not None
        and (stored.content_type, stored.size_bytes) != (body.content_type, body.size_bytes)
    ):
        raise HTTPException(status.HTTP_409_CONFLICT, "an uploaded file keeps its type and size")
    values = body.model_dump(exclude={"updated_at", "created_at", "uploaded_at"})
    row = upsert(db, VideoFile, row_id, athlete, values, body.updated_at, body.created_at)
    return FileOut.model_validate(row)


@router.delete("/video-files/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore) -> Response:
    def cascade(now: datetime) -> None:
        tombstone_clips(db, athlete, now, LiftVideo.file_id == row_id)

    tombstone(db, VideoFile, row_id, athlete, cascade)
    purge_objects(db, store, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/video-files/{row_id}/upload-url")
def upload_url(
    row_id: uuid.UUID, athlete: CurrentAthlete, account: CurrentAccount, db: Db, store: VideoStore
) -> SignedOut:
    if account.guest_expires_at is not None:  # nobody we know: no files from them
        raise HTTPException(status.HTTP_403_FORBIDDEN, {"code": "guest"})
    file = get_owned(db, VideoFile, row_id, athlete)
    if file.uploaded_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already uploaded")
    signed = store.upload_url(object_key(athlete.id, file.id), file.content_type, file.size_bytes)
    return SignedOut(**signed.__dict__)


@router.post("/video-files/{row_id}/complete")
def complete(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore) -> FileOut:
    """Check the uploaded object and mark the file uploaded; a wrong object is deleted."""
    file = db.get(VideoFile, row_id)
    if file is None or file.athlete_id != athlete.id:
        raise NotFound
    key = object_key(athlete.id, file.id)
    if file.deleted_at is not None:  # an upload that was in flight when the file was deleted
        delete_object_now(store, athlete.id, file.id)
        raise NotFound
    if file.uploaded_at is not None:
        return FileOut.model_validate(file)
    info = store.head(key)
    if info is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "nothing uploaded yet")
    stored_type = (info.content_type or "").split(";")[0].strip().lower()
    head = store.read_head(key, MAGIC_BYTES)
    if (
        info.size != file.size_bytes
        or stored_type != file.content_type
        or not looks_like(head, file.content_type)
    ):
        delete_object_now(store, athlete.id, file.id)
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "the stored file is not the declared video"
        )
    now = utcnow()
    file.uploaded_at = now
    file.updated_at = now  # so the phone's pull takes the server's row
    db.commit()
    db.refresh(file)
    return FileOut.model_validate(file)


def looks_like(head: bytes, content_type: str) -> bool:
    """The first bytes of an MP4/QuickTime (an ISO-BMFF box) or a WebM (EBML) file."""
    if content_type == "video/webm":
        return head.startswith(b"\x1a\x45\xdf\xa3")
    box = head[4:8]
    if content_type == "video/quicktime":
        return box in {b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip"}
    return box == b"ftyp"


# --- clips -----------------------------------------------------------------------------------


class RepCall(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rep: int = Field(ge=1, le=100)
    call: Literal["rep", "no_rep"]
    rule: str | None = Field(default=None, max_length=120)


class ClipBody(_Body):
    file_id: uuid.UUID
    set_id: uuid.UUID
    trim_start_s: float = Field(ge=0, le=MAX_SECONDS)
    trim_end_s: float = Field(gt=0, le=MAX_SECONDS)
    angle: Literal["side", "front", "back", "other"] = "side"
    rep_calls: Annotated[list[RepCall], Field(max_length=100)] = []

    @model_validator(mode="after")
    def at_most_a_minute(self) -> "ClipBody":
        if self.trim_end_s <= self.trim_start_s:
            raise ValueError("a clip ends after it starts")
        if self.trim_end_s - self.trim_start_s > MAX_CLIP_S:
            raise ValueError("a clip is at most 60 s")
        return self


class ClipOut(_Out):
    file_id: uuid.UUID
    set_id: uuid.UUID
    trim_start_s: float
    trim_end_s: float
    angle: str
    rep_calls: list[RepCall]


class ViewOut(SignedOut):
    content_type: str
    trim_start_s: float
    trim_end_s: float


@router.put("/lift-videos/{row_id}")
def put_clip(row_id: uuid.UUID, body: ClipBody, athlete: CurrentAthlete, db: Db) -> ClipOut:
    stored = db.get(LiftVideo, row_id)
    if stored is not None and stored.athlete_id == athlete.id and stored.file_id != body.file_id:
        # Moving a clip to another set is fine; to another file would orphan the first one.
        raise HTTPException(status.HTTP_409_CONFLICT, "a clip keeps its file")
    file = get_owned(db, VideoFile, body.file_id, athlete)
    get_owned(db, WorkoutSet, body.set_id, athlete)
    if file.duration_s is not None and body.trim_end_s > file.duration_s + 0.5:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "the clip ends after the file")
    _room_on_set(db, athlete, body.set_id, row_id)
    values = body.model_dump(exclude={"updated_at", "created_at"})
    row = upsert(db, LiftVideo, row_id, athlete, values, body.updated_at, body.created_at)
    return ClipOut.model_validate(row)


def _room_on_set(db, athlete: Athlete, set_id: uuid.UUID, row_id: uuid.UUID) -> None:
    others = db.scalar(
        select(func.count())
        .select_from(LiftVideo)
        .where(
            LiftVideo.athlete_id == athlete.id,
            LiftVideo.set_id == set_id,
            LiftVideo.deleted_at.is_(None),
            LiftVideo.id != row_id,
        )
    )
    if others >= MAX_PER_SET:
        raise HTTPException(status.HTTP_409_CONFLICT, "a set has at most two videos")


@router.delete("/lift-videos/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_clip(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore) -> Response:
    clip = db.get(LiftVideo, row_id)

    def cascade(now: datetime) -> None:  # runs once the clip itself is tombstoned
        tombstone_orphans(db, athlete, now, {clip.file_id})

    tombstone(db, LiftVideo, row_id, athlete, cascade)
    purge_objects(db, store, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/lift-videos/{row_id}/view")
def view(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db, store: VideoStore) -> ViewOut:
    clip = get_owned(db, LiftVideo, row_id, athlete)
    file = get_owned(db, VideoFile, clip.file_id, athlete)
    if file.uploaded_at is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "not uploaded yet")
    signed = store.view_url(object_key(athlete.id, file.id))
    return ViewOut(
        **signed.__dict__,
        content_type=file.content_type,
        trim_start_s=clip.trim_start_s,
        trim_end_s=clip.trim_end_s,
    )


# --- rep reviews -----------------------------------------------------------------------------

Seconds = Annotated[float, Field(ge=0, le=60)]
Angle = Annotated[float, Field(ge=0, le=180)]


class Rep(BaseModel):
    """One rep as the phone measured it. What the camera did not show is null."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    at_s: float = Field(ge=0, le=MAX_SECONDS)
    lasts_s: Seconds
    up_s: Seconds | None = None
    down_s: Seconds | None = None
    # The distance travelled, as a share of the set's longest rep.
    range: float | None = Field(default=None, ge=0, le=1)
    hip_deg: Angle | None = None
    line_deg: Angle | None = None


class ReviewBody(_Body):
    set_id: uuid.UUID
    movement: Literal["squat", "pull", "dip", "muscle_up"]
    reps: Annotated[list[Rep], Field(min_length=1, max_length=100)]


class ReviewOut(_Out):
    set_id: uuid.UUID
    movement: str
    reps: list[Rep]


@router.put("/rep-reviews/{row_id}")
def put_review(row_id: uuid.UUID, body: ReviewBody, athlete: CurrentAthlete, db: Db) -> ReviewOut:
    get_owned(db, WorkoutSet, body.set_id, athlete)
    values = body.model_dump(exclude={"updated_at", "created_at"})
    row = upsert(db, RepReview, row_id, athlete, values, body.updated_at, body.created_at)
    return ReviewOut.model_validate(row)


@router.delete("/rep-reviews/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_review(row_id: uuid.UUID, athlete: CurrentAthlete, db: Db) -> Response:
    tombstone(db, RepReview, row_id, athlete)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- the local store's bucket ----------------------------------------------------------------


def _local(store) -> LocalStorage:
    if not isinstance(store, LocalStorage):
        raise NotFound
    return store


def _checked(store: LocalStorage, op: str, key: str, request: Request) -> None:
    try:
        store.verify(op, key, dict(request.query_params))
    except BadKey:
        raise NotFound from None
    except BadSignature:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "bad or expired link") from None


@router.put("/video-blobs/{key:path}", include_in_schema=False)
async def put_blob(key: str, request: Request, store: VideoStore) -> Response:
    local = _local(store)
    _checked(local, "put", key, request)
    content_type, expected = request.query_params["ct"], int(request.query_params["size"])
    if request.headers.get("content-type") != content_type:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "the signed type is not the sent one")
    path = local.path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(".part")
    size = 0
    with part.open("wb") as out:
        async for chunk in request.stream():
            size += len(chunk)
            if size > expected:
                break
            out.write(chunk)
    if size != expected:
        part.unlink()
        code = status.HTTP_413_CONTENT_TOO_LARGE if size > expected else 400
        raise HTTPException(code, "the signed size is not the sent one")
    part.replace(path)
    path.with_suffix(".type").write_text(content_type)
    return Response(status_code=status.HTTP_200_OK)


@router.get("/video-blobs/{key:path}", include_in_schema=False)
def get_blob(key: str, request: Request, store: VideoStore) -> FileResponse:
    local = _local(store)
    _checked(local, "get", key, request)
    info = local.head(key)
    if info is None:
        raise NotFound
    return FileResponse(
        local.path(key),
        media_type=info.content_type or "application/octet-stream",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )
