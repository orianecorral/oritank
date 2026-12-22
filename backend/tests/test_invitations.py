"""Invitations: only the owner makes them, each opens one Account, once."""

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from oritank import cli, security
from oritank.config import get_settings
from oritank.db import utcnow
from oritank.models import Account, Invitation
from tests.api_helpers import PASSWORD, sign_in


@pytest.fixture
def owner(app, db):
    client = sign_in(app, db, "owner@example.com")
    client.athlete.account.can_invite = True
    db.commit()
    return client


def invite(owner, name="Sam") -> dict:
    response = owner.post("/api/invitations", json={"name": name})
    assert response.status_code == 201
    return response.json()


def join(app, token, email="sam@example.com", password=PASSWORD, **extra) -> TestClient:
    client = TestClient(app, base_url="https://testserver")
    body = {"token": token, "email": email, "password": password, **extra}
    client.answer = client.post("/api/invitations/join", json=body)  # type: ignore[attr-defined]
    return client


def code(response) -> str:
    return response.json()["detail"]["code"]


def test_an_invited_person_gets_their_own_account(app, owner, db):
    made = invite(owner, "  Sam ")
    assert made["name"] == "Sam" and made["state"] == "waiting"
    stored = db.scalars(select(Invitation)).one()
    assert stored.token_hash == security.hash_token(made["token"]) != made["token"]

    sam = join(app, made["token"], language="en", timezone="America/Montreal")
    assert sam.answer.status_code == 204
    me = sam.get("/api/auth/me").json()
    assert me["email"] == "sam@example.com"
    assert me["can_invite"] is False and me["guest_expires_at"] is None
    assert sam.get("/api/athlete/settings").json()["language"] == "en"
    listed = owner.get("/api/invitations").json()
    assert [i["state"] for i in listed["invitations"]] == ["joined"]
    assert listed["left"] == get_settings().invite_max - 1
    assert "token" not in listed["invitations"][0]


def test_a_link_works_once(app, owner, client):
    token = invite(owner)["token"]
    assert client.post("/api/invitations/check", json={"token": token}).status_code == 204
    assert join(app, token).answer.status_code == 204
    assert code(join(app, token, "second@example.com").answer) == "invalid_link"
    assert code(client.post("/api/invitations/check", json={"token": token})) == "invalid_link"


def test_an_expired_or_unknown_link_is_refused(app, owner, db):
    token = invite(owner)["token"]
    db.scalars(select(Invitation)).one().expires_at = utcnow() - timedelta(seconds=1)
    db.commit()
    assert code(join(app, token).answer) == "invalid_link"
    assert code(join(app, "nonsense").answer) == "invalid_link"
    listed = owner.get("/api/invitations").json()
    assert listed["invitations"][0]["state"] == "expired"
    assert listed["left"] == get_settings().invite_max


@pytest.mark.parametrize(
    "email,password,expected",
    [
        ("owner@example.com", PASSWORD, "email_taken"),
        ("nope", PASSWORD, "invalid_email"),
        ("sam@example.com", "short", "weak_password"),
    ],
)
def test_a_refused_sign_up_keeps_the_link(app, owner, email, password, expected):
    token = invite(owner)["token"]
    refused = join(app, token, email, password)
    assert refused.answer.status_code == 400 and code(refused.answer) == expected
    assert join(app, token).answer.status_code == 204


def test_only_the_owner_invites(me, client):
    for person, status in ((me, 403), (client, 401)):
        assert person.get("/api/invitations").status_code == status
        assert person.post("/api/invitations", json={"name": "Sam"}).status_code == status


def test_places_are_limited_and_given_back(app, owner, monkeypatch, db):
    monkeypatch.setattr(get_settings(), "invite_max", 1)
    made = invite(owner)
    refused = owner.post("/api/invitations", json={"name": "Alex"})
    assert refused.status_code == 400 and code(refused) == "invite_limit"
    assert owner.delete(f"/api/invitations/{made['id']}").status_code == 204
    assert code(join(app, made["token"]).answer) == "invalid_link"

    sam = join(app, invite(owner)["token"])
    row = db.scalars(select(Invitation)).one()
    assert owner.delete(f"/api/invitations/{row.id}").status_code == 409
    assert owner.get("/api/invitations").json()["left"] == 0
    body = {"password": PASSWORD}
    assert sam.post("/api/auth/delete-account", json=body).status_code == 204
    db.expire_all()
    listed = owner.get("/api/invitations").json()
    assert (listed["invitations"][0]["state"], listed["left"]) == ("left", 1)


def test_another_owners_invitation_is_not_found(app, owner, db):
    made = invite(owner)
    second = sign_in(app, db, "second@example.com")
    second.athlete.account.can_invite = True
    db.commit()
    assert second.get("/api/invitations").json()["invitations"] == []
    assert second.delete(f"/api/invitations/{made['id']}").status_code == 404


@pytest.mark.parametrize("name", ["", "   ", "x" * 61])
def test_a_name_is_needed(owner, name):
    assert owner.post("/api/invitations", json={"name": name}).status_code == 422


def test_the_first_account_made_by_hand_is_the_owner(db):
    for email in ("first@example.com", "second@example.com"):
        argv = ["create-account", "--email", email]
        assert cli.main(argv, read_password=lambda _: PASSWORD, session_factory=lambda: db) == 0
    owners = db.scalars(select(Account.email).where(Account.can_invite)).all()
    assert owners == ["first@example.com"]
