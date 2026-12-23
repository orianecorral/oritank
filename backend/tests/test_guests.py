"""Guest Accounts: private, on invented training, erased after a day. And deleting an Account."""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from oritank import accounts, demo
from oritank.catalog.seeding import load_packaged_seed, seed_catalog
from oritank.config import get_settings
from oritank.db import Base, utcnow
from oritank.models import Account, Athlete, AuthSession
from oritank.programs.models import Program, ProgramSession
from oritank.videos.storage import object_key
from oritank.workouts.models import Workout, WorkoutSet
from tests.api_helpers import PASSWORD, custom_exercise, sign_in
from tests.test_videos_api import MP4, clip_body, file_body, log_sets, new_id

NOW = datetime(2026, 5, 13, 9, 0, tzinfo=UTC)  # a Wednesday


@pytest.fixture
def catalog(db):
    seed_catalog(db, load_packaged_seed())
    db.commit()


def try_app(app, **body) -> TestClient:
    client = TestClient(app, base_url="https://testserver")
    client.answer = client.post("/api/auth/guest", json=body)  # type: ignore[attr-defined]
    return client


def pull(client) -> dict:
    return client.get("/api/sync/changes").json()["changes"]


def owned_rows(db, athlete_id) -> dict[str, int]:
    """Rows of every table that points at this Athlete."""
    counts = {}
    for table in Base.metadata.sorted_tables:
        if "athlete_id" in table.c:
            stmt = select(func.count()).where(table.c.athlete_id == athlete_id)
            if n := db.scalar(stmt.select_from(table)):
                counts[table.name] = n
    return counts


# --- guests ------------------------------------------------------------------------------------


def test_a_guest_gets_their_own_training(app, db, catalog):
    client = try_app(app, language="en", timezone="America/Montreal")
    assert client.answer.status_code == 204
    me = client.get("/api/auth/me").json()
    assert me["email"].endswith("@guest.invalid") and me["can_invite"] is False
    ends = datetime.fromisoformat(me["guest_expires_at"])
    assert timedelta(hours=23) < ends - utcnow() <= timedelta(hours=24)
    settings = client.get("/api/athlete/settings").json()
    assert (settings["language"], settings["timezone"]) == ("en", "America/Montreal")
    rows = pull(client)
    assert [p["name"] for p in rows["programs"]] == ["Demo block"]
    assert len(rows["program_sessions"]) == 16
    for name in ("workouts", "workout_sets", "weigh_ins", "reference_maxes", "exercise_notes"):
        assert rows[name], name
    assert len(rows["workout_hearts"]) == len(rows["workouts"])
    for night in rows["health_days"]:
        assert 5 * 3600 < night["sleep_s"] < 9 * 3600 and 40 < night["sleep_score"] <= 100


def test_two_guests_share_nothing(app, db, catalog):
    first, second = try_app(app), try_app(app)
    mine = pull(first)["workouts"][0]["id"]
    assert mine not in {w["id"] for w in pull(second)["workouts"]}
    assert second.get(f"/api/workouts/{mine}").status_code == 404


def test_a_guest_can_log(app, catalog):
    client = try_app(app)
    body = {"started_at": utcnow().isoformat(), "updated_at": utcnow().isoformat()}
    assert client.put(f"/api/workouts/{new_id()}", json=body).is_success


def test_a_guest_session_never_outlives_the_guest(app, db, catalog):
    client = try_app(app)
    account = db.scalars(select(Account).where(Account.guest_expires_at.is_not(None))).one()
    client.get("/api/auth/me")
    session = db.scalars(select(AuthSession)).one()
    db.refresh(session)
    assert session.expires_at == account.guest_expires_at


def test_expired_guests_are_erased_and_nobody_else(app, db, catalog):
    me = sign_in(app, db, "me@example.com")
    workout = {"started_at": utcnow().isoformat(), "updated_at": utcnow().isoformat()}
    assert me.put(f"/api/workouts/{new_id()}", json=workout).is_success
    client = try_app(app)
    guest = db.scalars(select(Account).where(Account.guest_expires_at.is_not(None))).one()
    gone, athlete_id = guest.id, guest.athlete.id
    assert owned_rows(db, athlete_id)["workout_sets"] > 100
    guest.guest_expires_at = utcnow() - timedelta(minutes=1)
    db.scalars(
        select(AuthSession).where(AuthSession.account_id == gone)
    ).one().expires_at = guest.guest_expires_at
    db.commit()
    assert client.get("/api/auth/me").status_code == 401

    before = owned_rows(db, me.athlete.id)
    assert try_app(app).answer.status_code == 204
    db.expire_all()
    assert db.scalar(select(Account.id).where(Account.id == gone)) is None
    assert owned_rows(db, athlete_id) == {}
    assert owned_rows(db, me.athlete.id) == before


def test_signing_out_erases_the_guest(app, db, catalog):
    client = try_app(app)
    assert client.post("/api/auth/logout").status_code == 204
    assert db.scalar(select(func.count()).select_from(Account)) == 0


def test_signing_out_keeps_a_real_account(me, db):
    assert me.post("/api/auth/logout").status_code == 204
    assert db.scalar(select(func.count()).select_from(Account)) == 1


@pytest.mark.parametrize("cap", ["guest_max_live", "guest_max_per_hour"])
def test_guests_are_limited(app, db, catalog, monkeypatch, cap):
    monkeypatch.setattr(get_settings(), cap, 1)
    assert try_app(app).answer.status_code == 204
    refused = try_app(app).answer
    assert refused.status_code == 429
    assert refused.json() == {"detail": {"code": "guests_full"}}


@pytest.mark.parametrize("body", [{"language": "de"}, {"timezone": "Mars/Olympus"}])
def test_guest_settings_are_checked(app, body):
    assert try_app(app, **body).answer.status_code == 422


@pytest.mark.parametrize("path", ["/api/auth/guest", "/api/invitations/join"])
def test_another_site_cannot_sign_the_phone_in(client, path):
    response = client.post(path, json={}, headers={"sec-fetch-site": "cross-site"})
    assert response.status_code in (403, 422) and "set-cookie" not in response.headers
    if path.endswith("guest"):
        assert response.status_code == 403


def test_a_guest_cannot_store_a_video(app, catalog):
    client = try_app(app)
    file_id = new_id()
    assert client.put(f"/api/video-files/{file_id}", json=file_body()).is_success
    refused = client.post(f"/api/video-files/{file_id}/upload-url")
    assert refused.status_code == 403 and refused.json() == {"detail": {"code": "guest"}}


def test_no_password_opens_a_guest(app, client, catalog):
    email = try_app(app).get("/api/auth/me").json()["email"]
    for password in ("!", "", "correct horse battery"):
        response = client.post("/api/auth/login", json={"email": email, "password": password})
        assert response.status_code == 401


# --- the demo training --------------------------------------------------------------------------


def demo_athlete(db, now=NOW, language="fr") -> Athlete:
    account = accounts.create_guest(db, get_settings(), language, "Europe/Paris", now)
    return account.athlete


@pytest.mark.parametrize("shift", range(7))
def test_every_day_of_the_week_has_a_session_to_start(db, catalog, shift):
    now = NOW + timedelta(days=shift)
    athlete = demo_athlete(db, now)
    today = now.astimezone(ZoneInfo("Europe/Paris")).date()
    sessions = db.scalars(
        select(ProgramSession).where(ProgramSession.athlete_id == athlete.id)
    ).all()
    done = set(db.scalars(select(Workout.session_id).where(Workout.athlete_id == athlete.id)))
    assert [s.id not in done for s in sessions if s.planned_on == today] == [True]
    missed = [s for s in sessions if s.planned_on < today and s.id not in done]
    assert len(missed) == 1
    latest = db.scalar(select(func.max(Workout.started_at)).where(Workout.athlete_id == athlete.id))
    assert latest < now
    program = db.scalars(select(Program).where(Program.athlete_id == athlete.id)).one()
    assert program.competition_date > max(s.planned_on for s in sessions) > date(2026, 5, 1)


def test_the_demo_loads_follow_the_reference_maxes(db, catalog):
    athlete = demo_athlete(db)
    sets = db.scalars(select(WorkoutSet).where(WorkoutSet.athlete_id == athlete.id)).all()
    for exercise, best in demo.MAXES.items():
        loads = [s.load_kg for s in sets if s.exercise_id == exercise]
        assert loads and 0 < min(loads) < max(loads) < best


def test_the_demo_needs_no_catalog(db):
    athlete = demo_athlete(db, language="en")
    assert "workout_sets" not in owned_rows(db, athlete.id)
    assert owned_rows(db, athlete.id)["program_sessions"] == 16


# --- deleting an Account --------------------------------------------------------------------------


def delete_account(client, password=PASSWORD):
    return client.post("/api/auth/delete-account", json={"password": password})


def test_deleting_an_account_erases_everything_it_owns(me, other, db, video_store):
    custom_exercise(db, me.athlete)
    rows = log_sets(me)
    theirs = log_sets(other)
    file_id = new_id()
    me.put(f"/api/video-files/{file_id}", json=file_body())
    me.put(f"/api/lift-videos/{new_id()}", json=clip_body(file_id, rows["sets"][0]))
    key = object_key(me.athlete.id, file_id)
    video_store.path(key).parent.mkdir(parents=True, exist_ok=True)
    video_store.path(key).write_bytes(MP4)
    athlete_id = me.athlete.id

    assert delete_account(me).status_code == 204
    assert me.get("/api/auth/me").status_code == 401
    assert owned_rows(db, athlete_id) == {}
    assert not video_store.path(key).exists()
    assert other.get(f"/api/workouts/{theirs['workout']}").status_code == 200


def test_a_whole_program_goes_with_its_account(db, catalog):
    athlete = demo_athlete(db)
    athlete_id = athlete.id
    assert len(owned_rows(db, athlete_id)) >= 10
    from sqlalchemy import delete

    db.execute(delete(Account).where(Account.id == athlete.account_id))
    assert owned_rows(db, athlete_id) == {}


def test_deleting_needs_the_password(me, db):
    refused = delete_account(me, "wrong password!!")
    assert refused.status_code == 400 and refused.json() == {"detail": {"code": "wrong_password"}}
    assert me.get("/api/auth/me").status_code == 200


def test_the_owner_account_stays(me, db):
    db.get(Account, me.athlete.account_id).can_invite = True
    db.commit()
    refused = delete_account(me)
    assert refused.json() == {"detail": {"code": "owner_account"}}
    assert me.get("/api/auth/me").status_code == 200


def test_the_account_stays_when_the_video_store_fails(me, video_store, monkeypatch):
    me.put(f"/api/video-files/{new_id()}", json=file_body())

    def down(_key):
        raise OSError("store down")

    monkeypatch.setattr(video_store, "delete", down)
    assert delete_account(me).status_code == 503
    assert me.get("/api/auth/me").status_code == 200
