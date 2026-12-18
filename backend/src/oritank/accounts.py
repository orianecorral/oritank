import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank import security
from oritank.models import Account, Athlete

MIN_PASSWORD_LENGTH = 12
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class AccountError(Exception):
    pass


class EmailTaken(AccountError):
    pass


class InvalidEmail(AccountError):
    pass


class WeakPassword(AccountError):
    pass


def normalise_email(email: str) -> str:
    return email.strip().lower()


def find_account(db: Session, email: str) -> Account | None:
    return db.scalars(select(Account).where(Account.email == normalise_email(email))).first()


def check_password(password: str) -> None:
    if len(password.strip()) < MIN_PASSWORD_LENGTH:
        raise WeakPassword(f"at least {MIN_PASSWORD_LENGTH} characters")


def create_account(db: Session, email: str, password: str) -> Account:
    """Create an Account and its Athlete. The caller commits."""
    email = normalise_email(email)
    if not _EMAIL.match(email) or len(email) > 320:
        raise InvalidEmail(email)
    check_password(password)
    if find_account(db, email):
        raise EmailTaken(email)
    account = Account(email=email, password_hash=security.hash_password(password))
    account.athlete = Athlete()
    db.add(account)
    db.flush()
    return account
