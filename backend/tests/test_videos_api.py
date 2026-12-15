"""Lift Videos API: files and clips (sync rules), upload and view links, cascades.

Test videos are a few bytes made here: an MP4 ``ftyp`` box or a WebM EBML header, never media.
"""

import json
import uuid
from datetime import UTC, datetime
from urllib.parse import urlsplit

import pytest

from oritank import cli
from oritank.videos.models import LiftVideo, VideoFile
from oritank.videos.storage import object_key
from tests.api_helpers import at, new_id
from tests.test_catalog_db import SQUAT

MP4 = b"\x00\x00\x00\x18ftypmp42" + bytes(20)
WEBM = b"\x1a\x45\xdf\xa3" + bytes(28)


# --- helpers ---------------------------------------------------------------------------------


def log_sets(client, n=1) -> dict:
    wid, bid = new_id(), new_id()
    assert client.put(
        f"/api/workouts/{wid}", json={"started_at": at(0), "updated_at": at(0)}
    ).is_success
    block = {"workout_id": wid, "position": 0, "exercise_id": SQUAT["id"], "updated_at": at(0)}
    assert client.put(f"/api/workout-blocks/{bid}", json=block).is_success
    sets = []
    for i in range(n):
        sid = new_id()
        body = {"block_id": bid, "exercise_id": SQUAT["id"], "position": i, "updated_at": at(0)}
        assert client.put(f"/api/workout-sets/{sid}", json=body).is_success
        sets.append(sid)
    return {"workout": wid, "block": bid, "sets": sets}


def file_body(**extra) -> dict:
    body = {"content_type": "video/mp4", "size_bytes": len(MP4), "updated_at": at(0)}
    body.update(extra)
    return body


def clip_body(file_id, set_id, **extra) -> dict:
    body = {
        "file_id": file_id,
        "set_id": set_id,
        "trim_start_s": 0,
        "trim_end_s": 20,
        "updated_at": at(0),
    }
    body.update(extra)
    return body


def put_file(client, **extra) -> str:
    fid = new_id()
    response = client.put(f"/api/video-files/{fid}", json=file_body(**extra))
    assert response.status_code == 200, response.text
    return fid


def put_clip(client, file_id, set_id, **extra) -> str:
    cid = new_id()
    response = client.put(f"/api/lift-videos/{cid}", json=clip_body(file_id, set_id, **extra))
    assert response.status_code == 200, response.text
    return cid


def upload(client, fid: str, data: bytes = MP4, content_type: str | None = None) -> None:
    link = client.post(f"/api/video-files/{fid}/upload-url").json()
    headers = dict(link["headers"])
    if content_type is not None:
        headers["Content-Type"] = content_type
    response = client.put(link["url"], content=data, headers=headers)
    assert response.status_code == 200, response.text


def key_of(client, fid: str) -> str:
    return object_key(client.athlete.id, uuid.UUID(fid))


@pytest.fixture
def logged(me):
    return log_sets(me, 3)


# --- files and clips -------------------------------------------------------------------------


def test_the_video_routes_need_a_session(client):
    assert client.put(f"/api/video-files/{new_id()}", json=file_body()).status_code == 401
    assert client.put(f"/api/lift-videos/{new_id()}", json={}).status_code == 401
    assert client.post(f"/api/video-files/{new_id()}/upload-url").status_code == 401
    assert client.post(f"/api/video-files/{new_id()}/complete").status_code == 401
    assert client.get(f"/api/lift-videos/{new_id()}/view").status_code == 401


def test_a_file_and_its_clip_read_back(me, logged):
    fid = new_id()
    body = file_body(duration_s=95.5, recorded_at=at(3))
    out = me.put(f"/api/video-files/{fid}", json=body).json()
    assert out["id"] == fid and out["uploaded_at"] is None and out["duration_s"] == 95.5
    assert "key" not in out and "object_deleted_at" not in out
    calls = [{"rep": 1, "call": "rep"}, {"rep": 2, "call": "no_rep", "rule": "depth"}]
    cid = new_id()
    clip = clip_body(fid, logged["sets"][0], trim_start_s=30, trim_end_s=90, rep_calls=calls)
    out = me.put(f"/api/lift-videos/{cid}", json=clip).json()
    assert out["angle"] == "side"
    assert (out["trim_start_s"], out["trim_end_s"]) == (30, 90)
    assert out["rep_calls"] == [
        {"rep": 1, "call": "rep", "rule": None},
        {"rep": 2, "call": "no_rep", "rule": "depth"},
    ]


def test_latest_edit_wins_and_the_server_fields_are_ignored(me, logged):
    fid = put_file(me)
    cid = put_clip(me, fid, logged["sets"][0])
    newer = clip_body(fid, logged["sets"][0], angle="front", updated_at=at(5))
    assert me.put(f"/api/lift-videos/{cid}", json=newer).json()["angle"] == "front"
    older = clip_body(fid, logged["sets"][0], angle="back", updated_at=at(1))
    assert me.put(f"/api/lift-videos/{cid}", json=older).json()["angle"] == "front"
    # The phone sends back what it pulled; uploaded_at is the server's alone.
    body = file_body(updated_at=at(9), uploaded_at=at(9))
    assert me.put(f"/api/video-files/{fid}", json=body).json()["uploaded_at"] is None


@pytest.mark.parametrize(
    "change",
    [
        {"content_type": "text/html"},
        {"content_type": "video/x-msvideo"},
        {"size_bytes": 0},
        {"size_bytes": 500 * 1024 * 1024 + 1},
        {"duration_s": -1},
        {"key": "athletes/x/videos/y"},
        {"uploaded": True},
    ],
)
def test_a_bad_file_is_a_422(me, change):
    assert me.put(f"/api/video-files/{new_id()}", json=file_body(**change)).status_code == 422


def test_the_largest_original_is_500_mib(me):
    put_file(me, size_bytes=500 * 1024 * 1024)


@pytest.mark.parametrize(
    "change",
    [
        {"trim_start_s": -1},
        {"trim_start_s": 20, "trim_end_s": 20},
        {"trim_start_s": 30, "trim_end_s": 20},
        {"trim_start_s": 0, "trim_end_s": 60.01},
        {"angle": "top"},
        {"rep_calls": [{"rep": 0, "call": "rep"}]},
        {"rep_calls": [{"rep": 1, "call": "maybe"}]},
        {"rep_calls": [{"rep": 1, "call": "rep", "rule": "x" * 121}]},
        {"rep_calls": [{"rep": 1, "call": "rep", "extra": 1}]},
        {"rep_calls": [{"rep": i + 1, "call": "rep"} for i in range(101)]},
        {"trim_end_s": float("nan")},
    ],
)
def test_a_bad_clip_is_a_422(me, logged, change):
    fid = put_file(me)
    body = clip_body(fid, logged["sets"][0], **change)
    if change.get("trim_end_s") != change.get("trim_end_s"):  # NaN cannot go through json=
        response = me.put(
            f"/api/lift-videos/{new_id()}",
            content=json.dumps(body),
            headers={"Content-Type": "application/json"},
        )
    else:
        response = me.put(f"/api/lift-videos/{new_id()}", json=body)
    assert response.status_code == 422


def test_a_clip_is_at_most_60_s_and_inside_the_file(me, logged):
    fid = put_file(me, duration_s=100)
    put_clip(me, fid, logged["sets"][0], trim_start_s=40, trim_end_s=100)
    body = clip_body(fid, logged["sets"][1], trim_start_s=60, trim_end_s=101)
    assert me.put(f"/api/lift-videos/{new_id()}", json=body).status_code == 422


def test_parts_of_one_file_go_to_different_sets(me, logged):
    fid = put_file(me, duration_s=150)
    for i, set_id in enumerate(logged["sets"]):
        put_clip(me, fid, set_id, trim_start_s=i * 50, trim_end_s=i * 50 + 45)


def test_at_most_two_videos_per_set(me, logged):
    sid = logged["sets"][0]
    first = put_file(me)
    a, b = put_clip(me, first, sid), put_clip(me, put_file(me), sid)
    third = clip_body(put_file(me), sid)
    assert me.put(f"/api/lift-videos/{new_id()}", json=third).status_code == 409
    # Editing one of the two is fine, and a deleted one frees its place.
    edit = clip_body(first, sid, angle="front", updated_at=at(5))
    assert me.put(f"/api/lift-videos/{a}", json=edit).json()["angle"] == "front"
    assert me.delete(f"/api/lift-videos/{b}").status_code == 204
    assert me.put(f"/api/lift-videos/{new_id()}", json=third).is_success


def test_a_clip_needs_an_own_live_file_and_set(me, other, logged):
    theirs = log_sets(other)
    their_file = put_file(other)
    mine = put_file(me)
    for body in (
        clip_body(their_file, logged["sets"][0]),
        clip_body(mine, theirs["sets"][0]),
        clip_body(new_id(), logged["sets"][0]),
        clip_body(mine, new_id()),
    ):
        assert me.put(f"/api/lift-videos/{new_id()}", json=body).status_code == 404
    me.delete(f"/api/workout-sets/{logged['sets'][2]}")
    body = clip_body(mine, logged["sets"][2])
    assert me.put(f"/api/lift-videos/{new_id()}", json=body).status_code == 404


def test_a_clip_keeps_its_file_but_may_move_to_another_set(me, logged):
    # Security pass: re-pointing a clip would orphan its file and leave the object stored.
    fid, other_fid = put_file(me), put_file(me)
    cid = put_clip(me, fid, logged["sets"][0])
    moved = clip_body(fid, logged["sets"][1], updated_at=at(5))
    assert me.put(f"/api/lift-videos/{cid}", json=moved).json()["set_id"] == logged["sets"][1]
    swapped = clip_body(other_fid, logged["sets"][1], updated_at=at(6))
    assert me.put(f"/api/lift-videos/{cid}", json=swapped).status_code == 409


def test_another_athletes_rows_are_404(me, other, logged):
    fid = put_file(me)
    cid = put_clip(me, fid, logged["sets"][0])
    upload(me, fid)
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 200
    assert other.put(f"/api/video-files/{fid}", json=file_body(updated_at=at(9))).status_code == 404
    theirs = log_sets(other)
    body = clip_body(fid, theirs["sets"][0], updated_at=at(9))
    assert other.put(f"/api/lift-videos/{cid}", json=body).status_code == 404
    assert other.delete(f"/api/video-files/{fid}").status_code == 404
    assert other.delete(f"/api/lift-videos/{cid}").status_code == 404
    assert other.post(f"/api/video-files/{fid}/upload-url").status_code == 404
    assert other.post(f"/api/video-files/{fid}/complete").status_code == 404
    assert other.get(f"/api/lift-videos/{cid}/view").status_code == 404
    # ... and mine still plays for me.
    assert me.get(f"/api/lift-videos/{cid}/view").status_code == 200


# --- upload, complete, view ------------------------------------------------------------------


def test_upload_then_view(me, logged, video_store):
    fid = put_file(me)
    cid = put_clip(me, fid, logged["sets"][0], trim_start_s=2, trim_end_s=9)
    assert me.get(f"/api/lift-videos/{cid}/view").status_code == 409  # not uploaded yet
    link = me.post(f"/api/video-files/{fid}/upload-url").json()
    assert link["method"] == "PUT" and link["headers"] == {"Content-Type": "video/mp4"}
    assert link["expires_at"] > datetime.now(UTC).isoformat()
    assert urlsplit(link["url"]).path.endswith(key_of(me, fid))
    upload(me, fid)
    done = me.post(f"/api/video-files/{fid}/complete")
    assert done.status_code == 200 and done.json()["uploaded_at"] is not None
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 200  # idempotent
    assert me.post(f"/api/video-files/{fid}/upload-url").status_code == 409
    view = me.get(f"/api/lift-videos/{cid}/view").json()
    assert (view["trim_start_s"], view["trim_end_s"]) == (2, 9)
    assert view["content_type"] == "video/mp4"
    played = me.get(view["url"])
    assert played.status_code == 200 and played.content == MP4
    assert played.headers["content-type"] == "video/mp4"
    assert played.headers["cache-control"] == "private, no-store"


def test_a_webm_uploads_too(me, logged):
    fid = put_file(me, content_type="video/webm", size_bytes=len(WEBM))
    upload(me, fid, WEBM)
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 200


def test_complete_before_the_upload_is_a_409(me):
    assert me.post(f"/api/video-files/{put_file(me)}/complete").status_code == 409


@pytest.mark.parametrize(
    "data",
    [
        b"<html><script>alert(1)</script>" + bytes(MP4.__len__() - 31),  # same size, not a video
        WEBM[: len(MP4)],  # a WebM header sent as MP4
    ],
)
def test_a_stored_object_that_is_not_the_declared_video_is_deleted(me, video_store, data):
    assert len(data) == len(MP4)
    fid = put_file(me)
    upload(me, fid, data)
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 422
    assert video_store.head(key_of(me, fid)) is None
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 409


def test_a_stored_object_of_another_size_or_type_is_deleted(me, video_store):
    fid = put_file(me)
    key = key_of(me, fid)
    video_store.write(key, "video/mp4", [MP4 + b"extra"])
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 422
    assert video_store.head(key) is None
    video_store.write(key, "video/webm", [MP4])
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 422


def test_a_tombstoned_file_cannot_upload_or_play(me, logged, video_store):
    fid = put_file(me)
    cid = put_clip(me, fid, logged["sets"][0])
    link = me.post(f"/api/video-files/{fid}/upload-url").json()
    assert me.delete(f"/api/video-files/{fid}").status_code == 204
    # An upload already in flight lands after the delete: completing it removes the object.
    assert me.put(link["url"], content=MP4, headers=link["headers"]).status_code == 200
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 404
    assert video_store.head(key_of(me, fid)) is None
    assert me.post(f"/api/video-files/{fid}/upload-url").status_code == 404
    assert me.get(f"/api/lift-videos/{cid}/view").status_code == 404
    assert me.put(f"/api/video-files/{fid}", json=file_body(updated_at=at(9))).status_code == 404


def test_an_uploaded_file_keeps_its_type_and_size(me):
    fid = put_file(me)
    upload(me, fid)
    me.post(f"/api/video-files/{fid}/complete")
    body = file_body(size_bytes=999, updated_at=at(9))
    assert me.put(f"/api/video-files/{fid}", json=body).status_code == 409
    # complete() bumps updated_at, so only an edit made after it wins.
    body = file_body(recorded_at=at(2), updated_at=at(9))
    assert me.put(f"/api/video-files/{fid}", json=body).json()["recorded_at"] is None
    body = file_body(recorded_at=at(2), updated_at=datetime.now(UTC).isoformat())
    assert me.put(f"/api/video-files/{fid}", json=body).json()["recorded_at"] is not None


# --- the local store's blob route ------------------------------------------------------------


def test_the_blob_route_checks_the_signature(me, client):
    fid = put_file(me)
    link = me.post(f"/api/video-files/{fid}/upload-url").json()
    url, headers = link["url"], link["headers"]
    tampered = url.replace("size=", "size=9")
    assert client.put(tampered, content=MP4, headers=headers).status_code == 403
    assert client.put(url, content=MP4, headers={"Content-Type": "text/html"}).status_code == 403
    assert client.put(url, content=MP4 + b"x", headers=headers).status_code == 413
    assert client.put(url, content=MP4[:-1], headers=headers).status_code == 400
    assert client.get(url).status_code == 403  # a PUT link is not a GET link
    bad = url.replace(key_of(me, fid), "athletes/x/videos/y")
    assert client.put(bad, content=MP4, headers=headers).status_code == 404
    # The signed link is the only credential needed: no session cookie.
    assert client.put(url, content=MP4, headers=headers).status_code == 200


def test_the_blob_route_serves_only_existing_objects(me, logged, video_store):
    fid = put_file(me)
    cid = put_clip(me, fid, logged["sets"][0])
    upload(me, fid)
    me.post(f"/api/video-files/{fid}/complete")
    view = me.get(f"/api/lift-videos/{cid}/view").json()["url"]
    video_store.delete(key_of(me, fid))
    assert me.get(view).status_code == 404


def test_the_blob_route_is_off_with_s3(me, app):
    from oritank.api.videos import get_storage

    app.dependency_overrides[get_storage] = lambda: object()
    assert me.get(f"/api/video-blobs/athletes/{new_id()}/videos/{new_id()}").status_code == 404
    assert me.put(f"/api/video-blobs/athletes/{new_id()}/videos/{new_id()}").status_code == 404


# --- cascades --------------------------------------------------------------------------------


def uploaded_clip(client, set_id, **extra) -> tuple[str, str]:
    fid = put_file(client)
    cid = put_clip(client, fid, set_id, **extra)
    upload(client, fid)
    assert client.post(f"/api/video-files/{fid}/complete").status_code == 200
    return fid, cid


def test_deleting_a_set_deletes_its_videos(me, logged, video_store, db):
    fid, cid = uploaded_clip(me, logged["sets"][0])
    assert me.delete(f"/api/workout-sets/{logged['sets'][0]}").status_code == 204
    assert me.get(f"/api/lift-videos/{cid}/view").status_code == 404
    assert video_store.head(key_of(me, fid)) is None
    file = db.get(VideoFile, uuid.UUID(fid))
    assert file.deleted_at is not None and file.object_deleted_at is not None


def test_a_file_still_used_by_another_set_stays(me, logged, video_store):
    fid = put_file(me, duration_s=120)
    a = put_clip(me, fid, logged["sets"][0], trim_start_s=0, trim_end_s=50)
    b = put_clip(me, fid, logged["sets"][1], trim_start_s=60, trim_end_s=110)
    upload(me, fid)
    me.post(f"/api/video-files/{fid}/complete")
    me.delete(f"/api/workout-sets/{logged['sets'][0]}")
    assert me.get(f"/api/lift-videos/{a}/view").status_code == 404
    assert me.get(f"/api/lift-videos/{b}/view").status_code == 200
    assert video_store.head(key_of(me, fid)) is not None
    me.delete(f"/api/lift-videos/{b}")
    assert video_store.head(key_of(me, fid)) is None


@pytest.mark.parametrize("route", ["workout-blocks", "workouts"])
def test_deleting_a_block_or_workout_deletes_its_videos(me, logged, video_store, route):
    target = logged["block"] if route == "workout-blocks" else logged["workout"]
    fid, cid = uploaded_clip(me, logged["sets"][1])
    assert me.delete(f"/api/{route}/{target}").status_code == 204
    assert me.get(f"/api/lift-videos/{cid}/view").status_code == 404
    assert video_store.head(key_of(me, fid)) is None


def test_deleting_a_file_deletes_its_clips(me, logged, db):
    fid, cid = uploaded_clip(me, logged["sets"][0])
    assert me.delete(f"/api/video-files/{fid}").status_code == 204
    assert me.delete(f"/api/video-files/{fid}").status_code == 204
    clip = db.get(LiftVideo, uuid.UUID(cid))
    assert clip.deleted_at is not None


def test_a_cascade_never_touches_another_athletes_videos(me, other, logged, video_store):
    theirs = log_sets(other)
    their_file, their_clip = uploaded_clip(other, theirs["sets"][0])
    me.delete(f"/api/workouts/{logged['workout']}")
    assert other.get(f"/api/lift-videos/{their_clip}/view").status_code == 200
    assert video_store.head(key_of(other, their_file)) is not None


def test_a_store_failure_leaves_the_object_for_purge(me, logged, app, video_store, db):
    from oritank.api.videos import get_storage

    fid, _ = uploaded_clip(me, logged["sets"][0])

    class Failing:
        def delete(self, key):
            raise OSError("store down")

    app.dependency_overrides[get_storage] = lambda: Failing()
    assert me.delete(f"/api/workout-sets/{logged['sets'][0]}").status_code == 204
    file = db.get(VideoFile, uuid.UUID(fid))
    assert file.deleted_at is not None and file.object_deleted_at is None
    assert video_store.head(key_of(me, fid)) is not None
    assert cli._purge_videos(db, video_store) == 0
    assert video_store.head(key_of(me, fid)) is None
    db.refresh(file)
    assert file.object_deleted_at is not None
    assert cli._purge_videos(db, video_store) == 0  # nothing left to do


@pytest.mark.parametrize(
    ("head", "content_type", "ok"),
    [
        (MP4[:12], "video/mp4", True),
        (b"\x00\x00\x00\x08wide" + bytes(4), "video/quicktime", True),
        (b"\x00\x00\x00\x14ftypqt  ", "video/quicktime", True),
        (b"\x00\x00\x00\x08wide" + bytes(4), "video/mp4", False),
        (b"<html><body>", "video/quicktime", False),
        (WEBM[:12], "video/webm", True),
        (MP4[:12], "video/webm", False),
        (b"", "video/mp4", False),
    ],
)
def test_the_first_bytes_must_match_the_type(head, content_type, ok):
    from oritank.api.videos import looks_like

    assert looks_like(head, content_type) is ok


def test_purge_videos_command(me, logged, app, video_store, db, monkeypatch, capsys):
    from oritank.api import deps
    from oritank.api.videos import get_storage

    fid, _ = uploaded_clip(me, logged["sets"][0])

    class Failing:
        def delete(self, key):
            raise OSError("store down")

    app.dependency_overrides[get_storage] = lambda: Failing()
    me.delete(f"/api/workout-sets/{logged['sets'][0]}")
    monkeypatch.setattr(deps, "get_storage", lambda: Failing())
    assert cli.main(["purge-videos"], session_factory=lambda: db) == 1
    assert "could not be deleted" in capsys.readouterr().err
    monkeypatch.setattr(deps, "get_storage", lambda: video_store)
    assert cli.main(["purge-videos"], session_factory=lambda: db) == 0
    assert video_store.head(key_of(me, fid)) is None


def test_a_bad_upload_is_refused_even_if_the_store_cannot_delete_it(me, app, video_store):
    from oritank.api.videos import get_storage

    fid = put_file(me)
    video_store.write(key_of(me, fid), "video/mp4", [b"x" * len(MP4)])

    class NoDelete:
        head = video_store.head
        read_head = video_store.read_head

        def delete(self, key):
            raise OSError("store down")

    app.dependency_overrides[get_storage] = lambda: NoDelete()
    assert me.post(f"/api/video-files/{fid}/complete").status_code == 422
