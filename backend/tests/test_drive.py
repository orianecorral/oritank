"""The spreadsheet in Google Drive. Google is played by a fake; every value is invented."""

import httpx
import pytest
from sqlalchemy import func, select

from oritank.api.drive import get_drive
from oritank.config import Settings
from oritank.programs.drive import GOOGLE_SHEET, XLSX, DriveClient
from oritank.programs.models import Program
from tests.import_fixtures import template_workbook

FILE = "file_0123456789-abc"
TOKEN = "1//refresh"
MODIFIED = "2026-12-23T10:00:00.000Z"


class FakeGoogle:
    def __init__(self):
        self.asked: list[str] = []
        self.forms: list[dict[str, str]] = []
        self.answers: dict[str, httpx.Response] = {}
        self.mime = GOOGLE_SHEET
        self.content = template_workbook()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        name = request.url.path.rsplit("/", 1)[-1]
        if request.url.params.get("alt") == "media":
            name = "media"
        self.asked.append(name)
        if request.method == "POST":
            assert request.url.host == "oauth2.googleapis.com"
            self.forms.append(dict(httpx.QueryParams(request.content.decode())))
        else:
            assert request.url.host == "www.googleapis.com"
            assert request.headers["authorization"] == "Bearer access"
        if name in self.answers:
            return self.answers[name]
        if name == "token":
            return httpx.Response(200, json={"access_token": "access", "refresh_token": TOKEN})
        if name == "revoke":
            return httpx.Response(200, json={})
        if name in ("export", "media"):
            return httpx.Response(200, content=self.content)
        body = {"id": FILE, "name": "Mon bloc", "mimeType": self.mime, "modifiedTime": MODIFIED}
        return httpx.Response(200, json=body)


@pytest.fixture
def google(app) -> FakeGoogle:
    fake = FakeGoogle()
    app.dependency_overrides[get_drive] = lambda: (
        lambda: DriveClient("app-id", "app-secret", httpx.MockTransport(fake))
    )
    return fake


def read(client, **body):
    return client.post("/api/drive/read", json={"refresh_token": TOKEN, "file_id": FILE, **body})


def test_it_needs_a_session(client, google):
    assert read(client).status_code == 401
    assert client.get("/api/drive/config").status_code == 401
    assert google.asked == []


def test_it_is_off_until_the_server_has_its_google_client(me, monkeypatch):
    monkeypatch.setattr("oritank.api.drive.get_settings", lambda: Settings(google_client_id="x"))
    assert me.get("/api/drive/config").json() == {"client_id": None}
    response = read(me)
    assert (response.status_code, response.json()["detail"]) == (503, {"code": "drive_off"})
    both = Settings(google_client_id="x", google_client_secret="y")
    monkeypatch.setattr("oritank.api.drive.get_settings", lambda: both)
    assert me.get("/api/drive/config").json() == {"client_id": "x"}


def test_a_sign_in_gives_the_phone_its_token(me, google):
    body = {"code": "one-time", "redirect_uri": "https://app.example.com/drive"}
    response = me.post("/api/drive/connect", json=body)
    assert response.json() == {"refresh_token": TOKEN}
    assert google.forms == [
        {
            "client_id": "app-id",
            "client_secret": "app-secret",
            "grant_type": "authorization_code",
            **body,
        }
    ]


@pytest.mark.parametrize(("mime", "last"), [(GOOGLE_SHEET, "export"), (XLSX, "media")])
def test_it_reads_a_google_sheet_and_an_excel_file(me, google, db, mime, last):
    google.mime = mime
    before = db.scalar(select(func.count()).select_from(Program))
    body = read(me).json()
    assert (body["name"], body["modified"]) == ("Mon bloc", MODIFIED)
    assert [w["number"] for w in body["draft"]["weeks"]] == [1, 2]
    assert google.asked == ["token", FILE, last]
    assert db.scalar(select(func.count()).select_from(Program)) == before


def test_a_version_the_phone_has_is_not_fetched_again(me, google):
    assert read(me, known=MODIFIED).json()["draft"] is None
    assert google.asked == ["token", FILE]
    assert read(me, known="2026-01-01T00:00:00.000Z").json()["draft"] is not None


def google_error(status, reason):
    return httpx.Response(status, json={"error": {"errors": [{"reason": reason}]}})


@pytest.mark.parametrize(
    ("where", "answer", "status", "code"),
    [
        ("token", httpx.Response(400, json={"error": "invalid_grant"}), 422, "drive_expired"),
        ("token", httpx.Response(401, json={"error": "invalid_client"}), 422, "drive_setup"),
        ("token", httpx.Response(200, text="<html>"), 502, "drive_down"),
        (FILE, google_error(401, "authError"), 422, "drive_expired"),
        (FILE, google_error(404, "notFound"), 422, "drive_missing"),
        (FILE, google_error(403, "forbidden"), 422, "drive_missing"),
        (FILE, google_error(403, "accessNotConfigured"), 422, "drive_setup"),
        (FILE, google_error(403, "userRateLimitExceeded"), 503, "drive_busy"),
        ("export", httpx.Response(429), 503, "drive_busy"),
        ("export", httpx.Response(500), 502, "drive_down"),
        ("export", httpx.Response(200, content=b"x" * (2 * 1024 * 1024 + 1)), 413, "too_large"),
        ("export", httpx.Response(200, content=b"<html>"), 422, "not_xlsx"),
    ],
)
def test_google_saying_no(me, google, where, answer, status, code):
    google.answers[where] = answer
    response = read(me)
    assert (response.status_code, response.json()["detail"]) == (status, {"code": code})


def test_another_kind_of_file_is_refused(me, google):
    google.mime = "application/pdf"
    assert read(me).json()["detail"] == {"code": "not_xlsx"}


def test_no_network_is_reported_and_no_token_is_logged(me, app, caplog):
    def broken(request):
        raise httpx.ConnectError(f"no route {TOKEN}")

    app.dependency_overrides[get_drive] = lambda: (
        lambda: DriveClient("app-id", "app-secret", httpx.MockTransport(broken))
    )
    response = read(me)
    assert (response.status_code, response.json()["detail"]) == (502, {"code": "drive_down"})
    assert TOKEN not in caplog.text
    assert "app-secret" not in caplog.text


@pytest.mark.parametrize("file_id", ["short", "../../../secrets", "a" * 129, "abcdefghij?alt=x"])
def test_a_file_id_is_only_ever_an_id(me, google, file_id):
    assert read(me, file_id=file_id).status_code == 422
    assert google.asked == []


def test_disconnecting_revokes_the_permission(me, google):
    assert me.post("/api/drive/disconnect", json={"refresh_token": TOKEN}).status_code == 204
    assert google.forms == [{"token": TOKEN}]
