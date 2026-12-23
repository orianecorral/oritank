"""The Program's spreadsheet in Google Drive: sign in once, then read what changed.

Like an upload (``api/program_import.py``) this answers a draft and stores nothing: the phone
compares it with the Program and the Athlete decides. The refresh token stays on the phone.
Absent (503) until ``ORITANK_GOOGLE_CLIENT_ID`` and ``_SECRET`` are set.
"""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, SecretStr

from oritank.api.deps import CurrentAthlete, Db
from oritank.api.program_import import read_draft
from oritank.config import get_settings
from oritank.programs import importer
from oritank.programs.drive import DriveClient, DriveError, DriveFactory

router = APIRouter(prefix="/drive", tags=["drive"])

STATUS = {
    "drive_off": status.HTTP_503_SERVICE_UNAVAILABLE,
    "drive_busy": status.HTTP_503_SERVICE_UNAVAILABLE,
    "drive_down": status.HTTP_502_BAD_GATEWAY,
    "too_large": status.HTTP_413_CONTENT_TOO_LARGE,
}


def _refused(error: DriveError) -> HTTPException:
    # Never a 401: the phone would take it for its own session and sign out.
    code = STATUS.get(error.code, status.HTTP_422_UNPROCESSABLE_CONTENT)
    return HTTPException(code, {"code": error.code})


def get_drive() -> DriveFactory:
    settings = get_settings()
    if not (settings.google_client_id and settings.google_client_secret):
        raise _refused(DriveError("drive_off"))
    return lambda: DriveClient(settings.google_client_id, settings.google_client_secret)


Drive = Annotated[DriveFactory, Depends(get_drive)]


class ConfigOut(BaseModel):
    client_id: str | None


class ConnectBody(BaseModel):
    code: SecretStr = Field(min_length=1, max_length=2048)
    redirect_uri: str = Field(min_length=1, max_length=300)


class ConnectOut(BaseModel):
    refresh_token: str


class TokenBody(BaseModel):
    refresh_token: SecretStr = Field(min_length=1, max_length=2048)


class ReadBody(TokenBody):
    file_id: str = Field(pattern=r"^[A-Za-z0-9_-]{10,128}$")
    # The version the phone already has: the file is not fetched again.
    known: str | None = Field(default=None, max_length=64)


@router.get("/config")
def config(_: CurrentAthlete) -> ConfigOut:
    """Public by design: the client id is in the address of Google's sign-in page."""
    settings = get_settings()
    ready = settings.google_client_id and settings.google_client_secret
    return ConfigOut(client_id=settings.google_client_id if ready else None)


@router.post("/connect")
def connect(body: ConnectBody, _: CurrentAthlete, drive: Drive) -> ConnectOut:
    try:
        with drive() as google:
            token = google.exchange(body.code.get_secret_value(), body.redirect_uri)
    except DriveError as error:
        raise _refused(error) from None
    return ConnectOut(refresh_token=token)


@router.post("/read")
def read(body: ReadBody, athlete: CurrentAthlete, db: Db, drive: Drive) -> dict[str, Any]:
    """The file's name and version, and its draft unless the phone has this version."""
    db.commit()  # hold no connection while waiting for Google
    try:
        with drive() as google:
            access = google.access(body.refresh_token.get_secret_value())
            file = google.file(access, body.file_id)
            out: dict[str, Any] = {"name": file.name, "modified": file.modified, "draft": None}
            if file.modified == body.known:
                return out
            data = google.workbook(access, file, importer.MAX_UPLOAD_BYTES)
    except DriveError as error:
        raise _refused(error) from None
    out["draft"] = read_draft(data, file.name, athlete, db)
    return out


@router.post("/disconnect", status_code=status.HTTP_204_NO_CONTENT)
def disconnect(body: TokenBody, _: CurrentAthlete, drive: Drive) -> Response:
    try:
        with drive() as google:
            google.revoke(body.refresh_token.get_secret_value())
    except DriveError as error:
        raise _refused(error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
