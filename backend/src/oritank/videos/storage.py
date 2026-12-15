"""Where Lift Video originals live (decision V1).

The server never streams videos itself in production: the phone PUTs the original straight
to a **private** bucket through a presigned URL, and plays it back through a presigned GET that
the API issues only after an ownership check. Nothing here ever makes a bucket or object public.

* ``S3Storage`` talks to any S3-compatible store (Cloudflare R2 in production) with botocore.
  The upload link signs ``Content-Type`` and ``Content-Length``, so the store refuses any other
  type or size.
* ``LocalStorage`` is for development and tests: files on disk, served by ``/api/video-blobs``
  behind links signed with an HMAC, with the same shape (op, expiry, type and size) as S3's.

Object keys are built here from two UUIDs (``athletes/<athlete>/videos/<file>``) and checked
against one pattern before they touch a path, so a key can never leave the Athlete's prefix.
"""

import hashlib
import hmac
import re
import secrets
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import quote, urlencode

from botocore.exceptions import ClientError

from oritank.config import Settings
from oritank.db import utcnow

_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
KEY_PATTERN = re.compile(rf"athletes/{_UUID}/videos/{_UUID}")
LOCAL_URL = "/api/video-blobs"


class BadKey(ValueError):
    pass


class BadSignature(ValueError):
    pass


class StorageError(RuntimeError):
    """The store failed in a way that is not "no such object"."""


def object_key(athlete_id: uuid.UUID, file_id: uuid.UUID) -> str:
    return f"athletes/{athlete_id}/videos/{file_id}"


def check_key(key: str) -> str:
    if not KEY_PATTERN.fullmatch(key):
        raise BadKey(key)
    return key


@dataclass(frozen=True)
class SignedUrl:
    url: str
    method: str
    headers: dict[str, str]
    expires_at: datetime


@dataclass(frozen=True)
class ObjectInfo:
    size: int
    content_type: str | None


class VideoStorage(Protocol):
    def upload_url(self, key: str, content_type: str, size: int) -> SignedUrl: ...
    def view_url(self, key: str) -> SignedUrl: ...
    def head(self, key: str) -> ObjectInfo | None: ...
    def read_head(self, key: str, n: int) -> bytes: ...
    def delete(self, key: str) -> None: ...


Clock = Callable[[], datetime]


class LocalStorage:
    def __init__(
        self,
        root: Path | str,
        secret: bytes,
        upload_seconds: int,
        view_seconds: int,
        now: Clock = utcnow,
    ):
        self.root = Path(root).resolve()
        self.secret = secret
        self.upload_seconds = upload_seconds
        self.view_seconds = view_seconds
        self.now = now

    # --- links -------------------------------------------------------------------------------

    def _sign(self, op: str, key: str, exp: str, ct: str, size: str) -> str:
        message = "\n".join((op, key, exp, ct, size)).encode()
        return hmac.new(self.secret, message, hashlib.sha256).hexdigest()

    def _link(self, op: str, key: str, seconds: int, ct: str = "", size: str = "") -> SignedUrl:
        check_key(key)
        expires_at = self.now() + timedelta(seconds=seconds)
        exp = str(int(expires_at.timestamp()))
        params = {"op": op, "exp": exp, "ct": ct, "size": size}
        params["sig"] = self._sign(op, key, exp, ct, size)
        url = f"{LOCAL_URL}/{quote(key)}?{urlencode(params)}"
        headers = {"Content-Type": ct} if op == "put" else {}
        return SignedUrl(url, op.upper(), headers, expires_at)

    def upload_url(self, key: str, content_type: str, size: int) -> SignedUrl:
        return self._link("put", key, self.upload_seconds, content_type, str(size))

    def view_url(self, key: str) -> SignedUrl:
        return self._link("get", key, self.view_seconds)

    def verify(self, op: str, key: str, params: dict[str, str]) -> None:
        """Raise ``BadSignature`` unless ``params`` is an unexpired ``op`` link to ``key``."""
        check_key(key)
        exp, ct, size = params.get("exp", ""), params.get("ct", ""), params.get("size", "")
        expected = self._sign(op, key, exp, ct, size)
        if not hmac.compare_digest(expected, params.get("sig", "")) or params.get("op") != op:
            raise BadSignature
        if not exp.isdigit() or int(exp) < self.now().timestamp():
            raise BadSignature

    # --- objects -----------------------------------------------------------------------------

    def path(self, key: str) -> Path:
        path = (self.root / check_key(key)).resolve()
        if not path.is_relative_to(self.root):  # pragma: no cover - the pattern already forbids it
            raise BadKey(key)
        return path

    def write(self, key: str, content_type: str, chunks: Iterable[bytes]) -> int:
        path = self.path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        size = 0
        with path.open("wb") as out:
            for chunk in chunks:
                size += len(chunk)
                out.write(chunk)
        path.with_suffix(".type").write_text(content_type)
        return size

    def head(self, key: str) -> ObjectInfo | None:
        path = self.path(key)
        if not path.is_file():
            return None
        type_file = path.with_suffix(".type")
        content_type = type_file.read_text() if type_file.is_file() else None
        return ObjectInfo(path.stat().st_size, content_type)

    def read_head(self, key: str, n: int) -> bytes:
        path = self.path(key)
        if not path.is_file():
            return b""
        with path.open("rb") as f:
            return f.read(n)

    def delete(self, key: str) -> None:
        path = self.path(key)
        path.unlink(missing_ok=True)
        path.with_suffix(".type").unlink(missing_ok=True)


class S3Storage:
    def __init__(
        self, client: Any, bucket: str, upload_seconds: int, view_seconds: int, now: Clock = utcnow
    ):
        self.client = client
        self.bucket = bucket
        self.upload_seconds = upload_seconds
        self.view_seconds = view_seconds
        self.now = now

    def upload_url(self, key: str, content_type: str, size: int) -> SignedUrl:
        url = self.client.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self.bucket,
                "Key": check_key(key),
                "ContentType": content_type,
                "ContentLength": size,
            },
            ExpiresIn=self.upload_seconds,
        )
        expires_at = self.now() + timedelta(seconds=self.upload_seconds)
        return SignedUrl(url, "PUT", {"Content-Type": content_type}, expires_at)

    def view_url(self, key: str) -> SignedUrl:
        url = self.client.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.bucket, "Key": check_key(key)},
            ExpiresIn=self.view_seconds,
        )
        return SignedUrl(url, "GET", {}, self.now() + timedelta(seconds=self.view_seconds))

    def _missing(self, error: ClientError) -> bool:
        code = str(error.response.get("Error", {}).get("Code", ""))
        status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        return code in {"404", "NoSuchKey", "NotFound"} or status == 404

    def head(self, key: str) -> ObjectInfo | None:
        try:
            meta = self.client.head_object(Bucket=self.bucket, Key=check_key(key))
        except ClientError as error:
            if self._missing(error):
                return None
            raise StorageError(str(error)) from None
        return ObjectInfo(int(meta["ContentLength"]), meta.get("ContentType"))

    def read_head(self, key: str, n: int) -> bytes:
        try:
            got = self.client.get_object(
                Bucket=self.bucket, Key=check_key(key), Range=f"bytes=0-{n - 1}"
            )
        except ClientError as error:
            if self._missing(error):
                return b""
            raise StorageError(str(error)) from None  # pragma: no cover
        body = got["Body"]
        try:
            return body.read()[:n]
        finally:
            body.close()

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=check_key(key))


def make_storage(settings: Settings) -> VideoStorage:
    if settings.video_storage == "s3":
        required = {
            "ORITANK_S3_ENDPOINT_URL": settings.s3_endpoint_url,
            "ORITANK_S3_BUCKET": settings.s3_bucket,
            "ORITANK_S3_ACCESS_KEY_ID": settings.s3_access_key_id,
            "ORITANK_S3_SECRET_ACCESS_KEY": settings.s3_secret_access_key,
        }
        missing = [name for name, value in required.items() if not value]
        if missing:
            raise ValueError(f"video storage 's3' needs {', '.join(missing)}")
        import botocore.session
        from botocore.config import Config

        client = botocore.session.get_session().create_client(
            "s3",
            region_name=settings.s3_region,
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key_id,
            aws_secret_access_key=settings.s3_secret_access_key,
            config=Config(signature_version="s3v4"),
        )
        return S3Storage(
            client, settings.s3_bucket, settings.video_upload_seconds, settings.video_view_seconds
        )
    secret = settings.video_signing_key.encode() or secrets.token_bytes(32)
    return LocalStorage(
        settings.video_local_dir,
        secret,
        settings.video_upload_seconds,
        settings.video_view_seconds,
    )
