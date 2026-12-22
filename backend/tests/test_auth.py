import uuid
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import String, func, select
from sqlalchemy.orm import Mapped, mapped_column

from oritank import accounts, security
from oritank.config import get_settings
from oritank.db import Base, SyncMixin, utcnow
from oritank.main import create_app
from oritank.models import AuthSession, LoginFailure
from oritank.ownership import NotFound, OwnedMixin, get_owned, scoped

PASSWORD = "correct horse battery"
COOKIE = get_settings().cookie_name


@pytest.fixture
def account(db):
    acc = accounts.create_account(db, "me@example.com", PASSWORD)
    db.commit()
    return acc


def login(client, email="me@example.com", password=PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def test_login_sets_a_secure_session_cookie(client, account, db):
    response = login(client)
    assert response.status_code == 204
    cookie = response.headers["set-cookie"]
    assert f"{COOKIE}=" in cookie
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie and "Secure" in cookie
    token = response.cookies[COOKIE]
    stored = db.scalars(select(AuthSession)).one()
    assert stored.token_hash == security.hash_token(token) != token


def test_login_is_case_insensitive_on_email(client, account):
    assert login(client, email=" ME@Example.com").status_code == 204


@pytest.mark.parametrize(
    "email,password", [("me@example.com", "wrong password!!"), ("nobody@example.com", PASSWORD)]
)
def test_bad_credentials_get_the_same_401(client, account, email, password):
    response = login(client, email, password)
    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid email or password"}
    assert COOKIE not in response.cookies


def test_unknown_email_still_spends_hashing_time(client, account, monkeypatch):
    calls = []
    monkeypatch.setattr(security, "burn_verify_time", lambda pw: calls.append(pw))
    login(client, "nobody@example.com", PASSWORD)
    assert calls == [PASSWORD]


def test_me_requires_a_session(client):
    assert client.get("/api/auth/me").status_code == 401


def test_me_returns_the_account_and_athlete(client, account):
    login(client)
    body = client.get("/api/auth/me").json()
    assert body == {
        "account_id": str(account.id),
        "email": "me@example.com",
        "athlete_id": str(account.athlete.id),
        "guest_expires_at": None,
        "can_invite": False,
    }


def test_a_forged_cookie_is_rejected(client, account):
    client.cookies.set(COOKIE, security.new_session_token())
    assert client.get("/api/auth/me").status_code == 401


def test_logout_invalidates_the_session(client, account, db):
    login(client)
    token = client.cookies[COOKIE]
    assert client.post("/api/auth/logout").status_code == 204
    assert db.scalars(select(AuthSession)).first() is None
    client.cookies.set(COOKIE, token)
    assert client.get("/api/auth/me").status_code == 401


def test_logout_without_a_session_is_harmless(client):
    assert client.post("/api/auth/logout").status_code == 204


def test_expired_session_is_rejected(client, account, db):
    login(client)
    stored = db.scalars(select(AuthSession)).one()
    stored.expires_at = utcnow() - timedelta(seconds=1)
    db.commit()
    assert client.get("/api/auth/me").status_code == 401


def test_session_expiry_slides_on_use(client, account, db):
    login(client)
    stored = db.scalars(select(AuthSession)).one()
    stored.expires_at = utcnow() + timedelta(days=1)
    db.commit()
    client.get("/api/auth/me")
    db.refresh(stored)
    assert stored.expires_at > utcnow() + timedelta(days=get_settings().session_days - 1)


def test_session_survives_an_app_restart(client, account, db):
    login(client)
    restarted = create_app()
    from oritank.db import get_db

    restarted.dependency_overrides[get_db] = lambda: db
    fresh = TestClient(restarted, base_url="https://testserver")
    fresh.cookies.set(COOKIE, client.cookies[COOKIE])
    assert fresh.get("/api/auth/me").status_code == 200


def test_login_validates_the_body(client):
    assert client.post("/api/auth/login", json={"email": "x"}).status_code == 422
    too_long = {"email": "a@b.co", "password": "x" * 2000}
    assert client.post("/api/auth/login", json=too_long).status_code == 422


# --- rate limiting ---------------------------------------------------------


def test_too_many_failures_lock_the_email(client, account):
    for _ in range(get_settings().login_max_failures):
        assert login(client, password="wrong password!!").status_code == 401
    assert login(client).status_code == 429


def test_failures_for_unknown_emails_are_limited_too(client):
    for _ in range(get_settings().login_max_failures):
        login(client, email="ghost@example.com")
    assert login(client, email="ghost@example.com").status_code == 429


def test_success_clears_earlier_failures(client, account, db):
    for _ in range(get_settings().login_max_failures - 1):
        login(client, password="wrong password!!")
    assert login(client).status_code == 204
    assert db.scalar(select(func.count()).select_from(LoginFailure)) == 0


def test_old_failures_do_not_count(client, account, db):
    old = utcnow() - timedelta(minutes=get_settings().login_window_minutes + 1)
    db.add_all(
        LoginFailure(email="me@example.com", at=old)
        for _ in range(get_settings().login_max_failures)
    )
    db.commit()
    assert login(client).status_code == 204


# --- ownership ---------------------------------------------------------------


class Probe(SyncMixin, OwnedMixin, Base):
    """A throwaway owned table, created only inside the test transaction."""

    __tablename__ = "test_probe"
    label: Mapped[str] = mapped_column(String(20))


# Keep it out of the real schema (and out of the migration drift check).
Base.metadata.remove(Probe.__table__)


@pytest.fixture
def two_athletes(db):
    Probe.__table__.create(db.connection())
    a = accounts.create_account(db, "a@example.com", PASSWORD).athlete
    b = accounts.create_account(db, "b@example.com", PASSWORD).athlete
    db.add_all(
        [
            Probe(athlete_id=a.id, label="mine"),
            Probe(athlete_id=b.id, label="theirs"),
            Probe(athlete_id=a.id, label="deleted", deleted_at=utcnow()),
        ]
    )
    db.flush()
    return a, b


def test_scoped_lists_only_the_athletes_live_rows(db, two_athletes):
    a, _ = two_athletes
    labels = db.scalars(scoped(select(Probe), Probe, a)).all()
    assert [p.label for p in labels] == ["mine"]


def test_another_athletes_row_is_not_found(db, two_athletes):
    a, b = two_athletes
    theirs = db.scalars(select(Probe).where(Probe.label == "theirs")).one()
    with pytest.raises(NotFound):
        get_owned(db, Probe, theirs.id, a)
    assert get_owned(db, Probe, theirs.id, b).label == "theirs"


def test_deleted_and_missing_rows_are_not_found(db, two_athletes):
    a, _ = two_athletes
    deleted = db.scalars(select(Probe).where(Probe.label == "deleted")).one()
    with pytest.raises(NotFound):
        get_owned(db, Probe, deleted.id, a)
    with pytest.raises(NotFound):
        get_owned(db, Probe, uuid.uuid4(), a)


def test_not_found_becomes_a_plain_404(app):
    @app.get("/_probe/{probe_id}")
    def probe(probe_id: uuid.UUID):
        raise NotFound

    response = TestClient(app, base_url="https://testserver").get(f"/_probe/{uuid.uuid4()}")
    assert response.status_code == 404
    assert response.json() == {"detail": "Not found"}


# --- Athlete settings --------------------------------------------------------


def test_settings_require_a_session(client):
    assert client.get("/api/athlete/settings").status_code == 401
    assert client.patch("/api/athlete/settings", json={"language": "en"}).status_code == 401


def test_settings_defaults(client, account):
    login(client)
    assert client.get("/api/athlete/settings").json() == {
        "language": "fr",
        "units": "kg",
        "timezone": "Europe/Paris",
    }


def test_settings_update(client, account):
    login(client)
    response = client.patch(
        "/api/athlete/settings", json={"language": "en", "timezone": "America/Montreal"}
    )
    assert response.status_code == 200
    assert response.json() == {"language": "en", "units": "kg", "timezone": "America/Montreal"}


@pytest.mark.parametrize(
    "body", [{"language": "de"}, {"units": "lb"}, {"timezone": "Mars/Olympus"}, {"x": 1}]
)
def test_settings_validation(client, account, body):
    login(client)
    assert client.patch("/api/athlete/settings", json=body).status_code == 422


def test_settings_only_touch_the_signed_in_athlete(client, account, db):
    other = accounts.create_account(db, "other@example.com", PASSWORD).athlete
    db.commit()
    login(client)
    client.patch("/api/athlete/settings", json={"language": "en"})
    db.refresh(other)
    assert other.language == "fr"


# --- security pass: pruning ----------------------------------------------------


def test_failed_logins_prune_failures_older_than_the_window(client, db):
    old = utcnow() - timedelta(minutes=get_settings().login_window_minutes + 1)
    db.add_all(LoginFailure(email=f"spray{i}@example.com", at=old) for i in range(50))
    db.commit()
    login(client, email="someone@example.com")
    assert db.scalar(select(func.count()).select_from(LoginFailure)) == 1


def test_login_prunes_the_accounts_expired_sessions(client, account, db):
    db.add(
        AuthSession(
            account_id=account.id,
            token_hash=security.hash_token("stale"),
            expires_at=utcnow() - timedelta(days=1),
        )
    )
    db.commit()
    login(client)
    hashes = db.scalars(select(AuthSession.token_hash)).all()
    assert security.hash_token("stale") not in hashes and len(hashes) == 1


def test_login_upgrades_an_outdated_password_hash(client, db):
    from argon2 import PasswordHasher

    acc = accounts.create_account(db, "old@example.com", PASSWORD)
    acc.password_hash = PasswordHasher(time_cost=1, memory_cost=8192).hash(PASSWORD)
    db.commit()
    assert login(client, email="old@example.com").status_code == 204
    db.refresh(acc)
    assert not security.needs_rehash(acc.password_hash)
    assert security.verify_password(acc.password_hash, PASSWORD)


def test_settings_ignore_an_explicit_null(client, account):
    login(client)
    response = client.patch("/api/athlete/settings", json={"timezone": None})
    assert response.status_code == 200
    assert response.json()["timezone"] == "Europe/Paris"
