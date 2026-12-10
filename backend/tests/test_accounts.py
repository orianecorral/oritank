import pytest
from argon2 import PasswordHasher
from sqlalchemy import select

from oritank import accounts, cli, security
from oritank.models import Account, Athlete

GOOD = "correct horse battery"


def test_hash_verifies_and_rejects_wrong_password():
    hashed = security.hash_password(GOOD)
    assert hashed.startswith("$argon2id$")
    assert security.verify_password(hashed, GOOD)
    assert not security.verify_password(hashed, "wrong password!!")


def test_verify_tolerates_a_corrupt_hash():
    assert not security.verify_password("not-a-hash", GOOD)


def test_rehash_flagged_when_parameters_change():
    old = PasswordHasher(time_cost=1, memory_cost=8192).hash(GOOD)
    assert security.needs_rehash(old)
    assert not security.needs_rehash(security.hash_password(GOOD))


def test_session_tokens_are_random_and_hashed():
    a, b = security.new_session_token(), security.new_session_token()
    assert a != b and len(a) >= 43
    assert len(security.hash_token(a)) == 64
    assert security.hash_token(a) != a


def test_create_account_creates_account_and_athlete(db):
    account = accounts.create_account(db, "  Me@Example.com ", GOOD)
    assert account.email == "me@example.com"
    athlete = db.scalars(select(Athlete).where(Athlete.account_id == account.id)).one()
    assert (athlete.language, athlete.units, athlete.timezone) == ("fr", "kg", "Europe/Paris")
    assert security.verify_password(account.password_hash, GOOD)


def test_duplicate_email_is_refused_whatever_the_case(db):
    accounts.create_account(db, "me@example.com", GOOD)
    with pytest.raises(accounts.EmailTaken):
        accounts.create_account(db, "ME@example.com", GOOD)


@pytest.mark.parametrize("password", ["short", "elevenchars", " " * 20])
def test_weak_password_is_refused(db, password):
    with pytest.raises(accounts.WeakPassword):
        accounts.create_account(db, "me@example.com", password)


@pytest.mark.parametrize("email", ["", "no-at-sign", "a@", "@b.c"])
def test_invalid_email_is_refused(db, email):
    with pytest.raises(accounts.InvalidEmail):
        accounts.create_account(db, email, GOOD)


def run_cli(db, argv, passwords):
    answers = iter(passwords)
    return cli.main(argv, read_password=lambda _prompt: next(answers), session_factory=lambda: db)


def test_cli_creates_an_account(db, capsys):
    assert run_cli(db, ["create-account", "--email", "me@example.com"], [GOOD, GOOD]) == 0
    assert db.scalars(select(Account).where(Account.email == "me@example.com")).one()
    assert "created" in capsys.readouterr().out


def test_cli_refuses_mismatched_passwords(db, capsys):
    assert run_cli(db, ["create-account", "--email", "me@example.com"], [GOOD, GOOD + "x"]) == 1
    assert db.scalars(select(Account)).first() is None
    assert "do not match" in capsys.readouterr().err


def test_cli_reports_a_taken_email(db, capsys):
    run_cli(db, ["create-account", "--email", "me@example.com"], [GOOD, GOOD])
    assert run_cli(db, ["create-account", "--email", "me@example.com"], [GOOD, GOOD]) == 1
    assert "already" in capsys.readouterr().err


def test_password_comes_from_stdin_when_it_is_not_a_terminal(monkeypatch):
    import io

    monkeypatch.setattr("sys.stdin", io.StringIO("first line\nsecond line\n"))
    assert cli.read_password("Password: ") == "first line"
    assert cli.read_password("Repeat password: ") == "second line"


def test_password_uses_getpass_on_a_terminal(monkeypatch):
    class Tty:
        def isatty(self):
            return True

    monkeypatch.setattr("sys.stdin", Tty())
    monkeypatch.setattr(cli.getpass, "getpass", lambda prompt: f"typed at {prompt}")
    assert cli.read_password("Password: ") == "typed at Password: "


def test_cli_explains_an_invalid_email(db, capsys):
    assert run_cli(db, ["create-account", "--email", "nope"], [GOOD, GOOD]) == 1
    assert "not valid" in capsys.readouterr().err


def test_cli_explains_a_weak_password(db, capsys):
    assert run_cli(db, ["create-account", "--email", "me@example.com"], ["short", "short"]) == 1
    assert "at least 12" in capsys.readouterr().err
