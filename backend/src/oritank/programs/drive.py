"""One spreadsheet of the Athlete's Google Drive, read-only.

The Athlete signs in at Google and picks a file there. The ``drive.file`` permission covers
that file only, never the rest of their Drive. It leaves a refresh token, which the phone keeps
and sends with each request: nothing here stores or logs it. It is of no use without this app's
client secret, which stays on the server.
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx

TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
FILES_URL = "https://www.googleapis.com/drive/v3/files"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
GOOGLE_SHEET = "application/vnd.google-apps.spreadsheet"
TIMEOUT_S = 20

log = logging.getLogger(__name__)


class DriveError(Exception):
    """``code`` is for the phone's message."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class DriveFile:
    id: str
    name: str
    mime: str
    modified: str


class DriveClient:
    """One visit to Google as this app. Use as a context manager."""

    def __init__(
        self, client_id: str, client_secret: str, transport: httpx.BaseTransport | None = None
    ):
        self._app = {"client_id": client_id, "client_secret": client_secret}
        self._http = httpx.Client(timeout=TIMEOUT_S, transport=transport)

    def __enter__(self) -> "DriveClient":
        return self

    def __exit__(self, *_: object) -> None:
        self._http.close()

    def exchange(self, code: str, redirect_uri: str) -> str:
        """The refresh token a sign-in's code is worth. A code works once."""
        answer = self._token(grant_type="authorization_code", code=code, redirect_uri=redirect_uri)
        return _text(answer, "refresh_token")

    def access(self, refresh_token: str) -> str:
        return _text(
            self._token(grant_type="refresh_token", refresh_token=refresh_token), "access_token"
        )

    def file(self, access: str, file_id: str) -> DriveFile:
        response = self._read(access, f"/{file_id}", {"fields": "id,name,mimeType,modifiedTime"})
        body = _json(response)
        return DriveFile(
            id=file_id,
            name=_text(body, "name"),
            mime=_text(body, "mimeType"),
            modified=_text(body, "modifiedTime"),
        )

    def workbook(self, access: str, file: DriveFile, limit: int) -> bytes:
        """The file as an .xlsx: a Google Sheet is exported, an Excel file is taken as it is."""
        if file.mime == GOOGLE_SHEET:
            path, params = f"/{file.id}/export", {"mimeType": XLSX}
        elif file.mime == XLSX:
            path, params = f"/{file.id}", {"alt": "media"}
        else:
            raise DriveError("not_xlsx")
        return self._read(access, path, params, limit).content

    def revoke(self, refresh_token: str) -> None:
        self._send("POST", REVOKE_URL, data={"token": refresh_token})

    def _token(self, **fields: str) -> dict[str, Any]:
        response = self._send("POST", TOKEN_URL, data={**self._app, **fields})
        if response.status_code in (400, 401):
            error = _json(response).get("error")
            if error == "invalid_grant":
                raise DriveError("drive_expired")
            # invalid_client, redirect_uri_mismatch…: the app's own setup is wrong.
            log.warning("google token: %s", error if isinstance(error, str) else "refused")
            raise DriveError("drive_setup")
        self._check(response, "token")
        return _json(response)

    def _read(
        self, access: str, path: str, params: dict[str, str], limit: int | None = None
    ) -> httpx.Response:
        response = self._send(
            "GET",
            FILES_URL + path,
            headers={"Authorization": f"Bearer {access}"},
            params={**params, "supportsAllDrives": "true"},
            limit=limit,
        )
        if response.status_code == 401:
            raise DriveError("drive_expired")
        if response.status_code == 403 and "ateLimit" not in response.text:
            if "accessNotConfigured" in response.text:
                raise DriveError("drive_setup")
            raise DriveError("drive_missing")
        if response.status_code == 404:
            raise DriveError("drive_missing")
        self._check(response, "file")
        return response

    def _send(
        self, method: str, url: str, *, limit: int | None = None, **options: Any
    ) -> httpx.Response:
        try:
            with self._http.stream(method, url, **options) as response:
                chunks: list[bytes] = []
                size = 0
                for chunk in response.iter_bytes():
                    size += len(chunk)
                    if limit is not None and size > limit:
                        raise DriveError("too_large")
                    chunks.append(chunk)
                return httpx.Response(response.status_code, content=b"".join(chunks))
        except httpx.HTTPError as error:
            # The type only: a message could carry a token.
            log.warning("google: %s", type(error).__name__)
            raise DriveError("drive_down") from None

    @staticmethod
    def _check(response: httpx.Response, what: str) -> None:
        if response.is_success:
            return
        log.warning("google %s: HTTP %s", what, response.status_code)
        busy = response.status_code in (403, 429)
        raise DriveError("drive_busy" if busy else "drive_down")


DriveFactory = Callable[[], DriveClient]


def _json(response: httpx.Response) -> dict[str, Any]:
    try:
        body = response.json()
    except ValueError:
        body = None
    if not isinstance(body, dict):
        raise DriveError("drive_down")
    return body


def _text(body: dict[str, Any], name: str) -> str:
    value = body.get(name)
    if not isinstance(value, str) or not value:
        raise DriveError("drive_down")
    return value
