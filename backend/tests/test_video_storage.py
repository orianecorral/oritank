"""Video storage backends: the local signed-URL store and the S3-compatible one (R2)."""

import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import botocore.session
import pytest
from botocore.stub import Stubber

from oritank.config import Settings
from oritank.videos import storage
from oritank.videos.storage import (
    BadKey,
    BadSignature,
    LocalStorage,
    S3Storage,
    make_storage,
    object_key,
)

ATHLETE = uuid.UUID("11111111-1111-4111-8111-111111111111")
FILE = uuid.UUID("2222aaaa-2222-4222-8222-22222222bbbb")
KEY = f"athletes/{ATHLETE}/videos/{FILE}"
NOW = datetime(2026, 3, 2, 18, 0, tzinfo=UTC)


def local(tmp_path, now=NOW) -> LocalStorage:
    return LocalStorage(tmp_path, b"k" * 32, upload_seconds=3600, view_seconds=600, now=lambda: now)


def query(url: str) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}


# --- keys ------------------------------------------------------------------------------------


def test_object_key_is_the_athletes_prefix():
    assert object_key(ATHLETE, FILE) == KEY


@pytest.mark.parametrize(
    "key",
    [
        "",
        "../etc/passwd",
        f"athletes/{ATHLETE}/videos/../{FILE}",
        f"athletes/{ATHLETE}/videos/{FILE}/x",
        f"/athletes/{ATHLETE}/videos/{FILE}",
        f"athletes/{ATHLETE}\\videos\\{FILE}",
        f"athletes/{ATHLETE}/videos/{str(FILE).upper()}",
        "athletes/x/videos/y",
    ],
)
def test_local_rejects_any_other_key(tmp_path, key):
    with pytest.raises(BadKey):
        local(tmp_path).path(key)


# --- local signed URLs -----------------------------------------------------------------------


def test_local_upload_url_signs_type_and_size(tmp_path):
    store = local(tmp_path)
    signed = store.upload_url(KEY, "video/mp4", 1234)
    assert signed.method == "PUT"
    assert signed.headers == {"Content-Type": "video/mp4"}
    assert signed.expires_at == NOW + timedelta(hours=1)
    assert urlsplit(signed.url).path == f"/api/video-blobs/{KEY}"
    q = query(signed.url)
    assert q["op"] == "put" and q["ct"] == "video/mp4" and q["size"] == "1234"
    store.verify("put", KEY, q)  # does not raise


def test_local_view_url_lasts_ten_minutes(tmp_path):
    store = local(tmp_path)
    signed = store.view_url(KEY)
    assert signed.method == "GET"
    assert signed.expires_at == NOW + timedelta(minutes=10)
    store.verify("get", KEY, query(signed.url))


def test_local_signature_is_checked(tmp_path):
    store = local(tmp_path)
    q = query(store.upload_url(KEY, "video/mp4", 1234).url)
    for field, value in [("size", "999999"), ("ct", "text/html"), ("sig", "0" * 64)]:
        with pytest.raises(BadSignature):
            store.verify("put", KEY, {**q, field: value})
    with pytest.raises(BadSignature):  # a PUT link is not a GET link
        store.verify("get", KEY, q)
    other = f"athletes/{ATHLETE}/videos/{uuid.uuid4()}"
    with pytest.raises(BadSignature):  # nor a link to another object
        store.verify("put", other, q)
    with pytest.raises(BadSignature):
        store.verify("put", KEY, {k: v for k, v in q.items() if k != "sig"})
    with pytest.raises(BadSignature):
        store.verify("put", KEY, {**q, "exp": "soon"})


def test_local_link_expires(tmp_path):
    q = query(local(tmp_path).view_url(KEY).url)
    later = local(tmp_path, now=NOW + timedelta(minutes=10, seconds=1))
    with pytest.raises(BadSignature):
        later.verify("get", KEY, q)


def test_local_other_secret_rejects(tmp_path):
    q = query(local(tmp_path).view_url(KEY).url)
    other = LocalStorage(tmp_path, b"z" * 32, 3600, 600, now=lambda: NOW)
    with pytest.raises(BadSignature):
        other.verify("get", KEY, q)


def test_local_write_head_read_delete(tmp_path):
    store = local(tmp_path)
    assert store.head(KEY) is None
    assert store.read_head(KEY, 4) == b""
    store.write(KEY, "video/mp4", [b"\x00\x00\x00\x18ftyp", b"mp42"])
    info = store.head(KEY)
    assert info is not None and info.size == 12 and info.content_type == "video/mp4"
    assert store.read_head(KEY, 8) == b"\x00\x00\x00\x18ftyp"
    assert store.path(KEY).is_relative_to(tmp_path)
    store.delete(KEY)
    assert store.head(KEY) is None
    store.delete(KEY)  # deleting twice is fine


# --- S3 / R2 ---------------------------------------------------------------------------------


def s3() -> tuple[S3Storage, Stubber]:
    client = botocore.session.get_session().create_client(
        "s3",
        region_name="auto",
        endpoint_url="https://account.r2.example.com",
        aws_access_key_id="test-key",
        aws_secret_access_key="test-secret",
    )
    return S3Storage(client, "videos", 3600, 600, now=lambda: NOW), Stubber(client)


def test_s3_upload_url_signs_type_and_length():
    store, _ = s3()
    signed = store.upload_url(KEY, "video/mp4", 1234)
    parts = urlsplit(signed.url)
    assert parts.scheme == "https" and KEY in parts.path
    q = query(signed.url)
    assert q["X-Amz-Expires"] == "3600"
    assert set(q["X-Amz-SignedHeaders"].split(";")) >= {"content-type", "content-length", "host"}
    assert signed.headers == {"Content-Type": "video/mp4"}
    assert signed.expires_at == NOW + timedelta(hours=1)


def test_s3_view_url_is_a_ten_minute_get():
    store, _ = s3()
    signed = store.view_url(KEY)
    assert signed.method == "GET"
    assert query(signed.url)["X-Amz-Expires"] == "600"


def test_s3_head_read_delete():
    store, stub = s3()
    stub.add_response(
        "head_object",
        {"ContentLength": 12, "ContentType": "video/mp4"},
        {"Bucket": "videos", "Key": KEY},
    )
    stub.add_client_error("head_object", "404", http_status_code=404)
    stub.add_response(
        "get_object",
        {"Body": _Body(b"\x1a\x45\xdf\xa3")},
        {"Bucket": "videos", "Key": KEY, "Range": "bytes=0-3"},
    )
    stub.add_client_error("get_object", "NoSuchKey", http_status_code=404)
    stub.add_response("delete_object", {}, {"Bucket": "videos", "Key": KEY})
    with stub:
        info = store.head(KEY)
        assert info is not None and info.size == 12 and info.content_type == "video/mp4"
        assert store.head(KEY) is None
        assert store.read_head(KEY, 4) == b"\x1a\x45\xdf\xa3"
        assert store.read_head(KEY, 4) == b""
        store.delete(KEY)
    stub.assert_no_pending_responses()


def test_s3_other_errors_are_raised():
    store, stub = s3()
    stub.add_client_error("head_object", "AccessDenied", http_status_code=403)
    with stub, pytest.raises(storage.StorageError):
        store.head(KEY)


class _Body:
    def __init__(self, data: bytes):
        self.data = data

    def read(self) -> bytes:
        return self.data

    def close(self) -> None:
        pass


# --- configuration ---------------------------------------------------------------------------


def test_make_storage_local_by_default(tmp_path):
    store = make_storage(Settings(video_local_dir=str(tmp_path), video_signing_key="x" * 32))
    assert isinstance(store, LocalStorage)


def test_make_storage_local_without_a_key_uses_a_random_one(tmp_path):
    a = make_storage(Settings(video_local_dir=str(tmp_path), video_signing_key=""))
    b = make_storage(Settings(video_local_dir=str(tmp_path), video_signing_key=""))
    assert isinstance(a, LocalStorage) and isinstance(b, LocalStorage)
    with pytest.raises(BadSignature):
        b.verify("get", KEY, query(a.view_url(KEY).url))


def test_make_storage_s3_needs_its_settings():
    with pytest.raises(ValueError, match="ORITANK_S3_BUCKET"):
        make_storage(Settings(video_storage="s3"))
    store = make_storage(
        Settings(
            video_storage="s3",
            s3_endpoint_url="https://account.r2.example.com",
            s3_bucket="videos",
            s3_access_key_id="test-key",
            s3_secret_access_key="test-secret",
        )
    )
    assert isinstance(store, S3Storage)
