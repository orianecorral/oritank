import smtplib
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from oritank import accounts, mail, security
from oritank.config import Settings, get_settings
from oritank.db import utcnow
from oritank.models import AuthSession, LoginFailure, PasswordReset

PASSWORD = "correct horse battery"
NEW = "another fine password"


@pytest.fixture
def account(db):
    acc = accounts.create_account(db, "me@example.com", PASSWORD)
    db.commit()
    return acc


@pytest.fixture
def settings(monkeypatch):
    """The live settings, with mail configured and no padding."""
    s = get_settings()
    values = {
        "public_url": "https://app.example.com/",
        "smtp_host": "smtp.example.com",
        "mail_from": "oritank <app@example.com>",
        "reset_min_seconds": 0,
    }
    for name, value in values.items():
        monkeypatch.setattr(s, name, value)
    return s


@pytest.fixture
def outbox(settings, monkeypatch):
    sent = []
    monkeypatch.setattr(
        mail, "send", lambda _s, to, subject, text: sent.append((to, subject, text))
    )
    return sent


def login(client, password=PASSWORD):
    return client.post("/api/auth/login", json={"email": "me@example.com", "password": password})


def forgot(client, email="me@example.com"):
    return client.post("/api/auth/forgot-password", json={"email": email})


def reset(client, token, password=NEW):
    return client.post("/api/auth/reset-password", json={"token": token, "password": password})


def token_in(message) -> str:
    line = next(x for x in message[2].splitlines() if x.startswith("https://"))
    base, _, token = line.partition("#")
    assert base == "https://app.example.com/reset-password"
    return token


def test_the_link_sets_a_new_password_once_and_signs_every_device_out(client, account, db, outbox):
    login(client)
    assert forgot(client, " ME@example.com").status_code == 204
    assert [(m[0], m[1]) for m in outbox] == [("me@example.com", "oritank : nouveau mot de passe")]
    token = token_in(outbox[0])
    assert db.scalars(select(PasswordReset.token_hash)).one() == security.hash_token(token)

    assert reset(client, token).status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    assert login(client).status_code == 401
    assert login(client, NEW).status_code == 204
    again = reset(client, token, "yet another password")
    assert (again.status_code, again.json()) == (400, {"detail": {"code": "invalid_link"}})


def test_the_email_follows_the_athletes_language(client, account, db, outbox):
    account.athlete.language = "en"
    db.commit()
    forgot(client)
    assert outbox[0][1] == "oritank: new password"


def test_an_unknown_email_gets_the_same_answer_and_no_mail(client, account, outbox):
    known, unknown = forgot(client), forgot(client, "nobody@example.com")
    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)
    assert len(outbox) == 1


def test_every_request_is_padded_to_the_same_time(client, outbox, settings, monkeypatch):
    slept = []
    monkeypatch.setattr(settings, "reset_min_seconds", 3.0)
    monkeypatch.setattr("oritank.api.auth.time.sleep", slept.append)
    forgot(client, "nobody@example.com")
    assert 2 < slept[0] <= 3


def test_too_many_requests_send_nothing_more(client, account, db, outbox, settings):
    for _ in range(settings.reset_max_per_hour + 2):
        assert forgot(client).status_code == 204
    assert len(outbox) == settings.reset_max_per_hour
    for row in db.scalars(select(PasswordReset)):
        row.created_at = utcnow() - timedelta(hours=1, seconds=1)
    db.commit()
    forgot(client)
    assert len(outbox) == settings.reset_max_per_hour + 1
    assert db.scalar(select(func.count()).select_from(PasswordReset)) == 1


def test_an_expired_or_made_up_link_is_refused(client, account, db, outbox, settings):
    assert reset(client, "made-up").json() == {"detail": {"code": "invalid_link"}}
    forgot(client)
    row = db.scalars(select(PasswordReset)).one()
    row.created_at = utcnow() - timedelta(minutes=settings.reset_minutes, seconds=1)
    db.commit()
    assert reset(client, token_in(outbox[0])).status_code == 400
    assert login(client).status_code == 204


def test_a_weak_password_is_refused_and_the_link_still_works(client, account, outbox):
    forgot(client)
    token = token_in(outbox[0])
    weak = reset(client, token, "short")
    assert (weak.status_code, weak.json()) == (400, {"detail": {"code": "weak_password"}})
    assert reset(client, token).status_code == 204


def test_a_reset_lifts_the_lockout(client, account, db, outbox):
    db.add_all(
        LoginFailure(email="me@example.com") for _ in range(get_settings().login_max_failures)
    )
    db.commit()
    assert login(client).status_code == 429
    forgot(client)
    reset(client, token_in(outbox[0]))
    assert login(client, NEW).status_code == 204


def test_a_failed_send_is_logged_without_the_address(
    client, account, settings, monkeypatch, caplog
):
    def refuse(*_args):
        raise smtplib.SMTPServerDisconnected("gone")

    monkeypatch.setattr(mail, "send", refuse)
    assert forgot(client).status_code == 204
    assert "not sent" in caplog.text and "me@example.com" not in caplog.text


def test_without_mail_settings_the_answer_says_so(client, settings, monkeypatch):
    monkeypatch.setattr(settings, "smtp_host", "")
    response = forgot(client)
    assert response.status_code == 503
    assert response.json() == {"detail": {"code": "mail_not_configured"}}


# --- changing it while signed in ---------------------------------------------


def change(client, current=PASSWORD, new=NEW):
    body = {"current_password": current, "password": new}
    return client.post("/api/auth/password", json=body)


def test_changing_the_password_keeps_this_device_only(client, account, db):
    login(client)
    db.add(
        AuthSession(
            account_id=account.id,
            token_hash=security.hash_token("other phone"),
            expires_at=utcnow() + timedelta(days=1),
        )
    )
    db.commit()
    assert change(client).status_code == 204
    assert client.get("/api/auth/me").status_code == 200
    assert db.scalar(select(func.count()).select_from(AuthSession)) == 1
    assert login(client, NEW).status_code == 204


def test_changing_the_password_needs_the_current_one(client, account, settings):
    assert change(client).status_code == 401
    login(client)
    assert change(client, new="short").json() == {"detail": {"code": "weak_password"}}
    for _ in range(settings.login_max_failures):
        wrong = change(client, current="not my password")
        assert (wrong.status_code, wrong.json()) == (400, {"detail": {"code": "wrong_password"}})
    assert change(client).status_code == 429


# --- SMTP --------------------------------------------------------------------


class FakeSmtp:
    def __init__(self, host, port, **kwargs):
        self.calls = [(type(self).__name__, host, port, "context" in kwargs)]
        FakeSmtp.last = self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.calls.append("quit")

    def starttls(self, context):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, message):
        self.calls.append((message["From"], message["To"], message["Subject"]))


class FakeSmtpSsl(FakeSmtp):
    pass


@pytest.mark.parametrize(
    "port,user,expected",
    [
        (465, "u", [("FakeSmtpSsl", "h", 465, True), ("login", "u", "p")]),
        (587, "u", [("FakeSmtp", "h", 587, False), "starttls", ("login", "u", "p")]),
        (587, "", [("FakeSmtp", "h", 587, False), "starttls"]),
    ],
)
def test_mail_is_always_sent_over_tls(monkeypatch, port, user, expected):
    monkeypatch.setattr(smtplib, "SMTP", FakeSmtp)
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSmtpSsl)
    settings = Settings(
        smtp_host="h", smtp_port=port, smtp_user=user, smtp_password="p", mail_from="a@example.com"
    )
    mail.send(settings, "b@example.com", "Hi", "Text")
    assert FakeSmtp.last.calls == [*expected, ("a@example.com", "b@example.com", "Hi"), "quit"]
