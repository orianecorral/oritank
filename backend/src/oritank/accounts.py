import re
import uuid
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from oritank import demo, security
from oritank.config import Settings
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


class TooManyGuests(AccountError):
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


def has_owner(db: Session) -> bool:
    return db.scalar(select(Account.id).where(Account.can_invite).limit(1)) is not None


def create_guest(
    db: Session, settings: Settings, language: str, timezone: str, now: datetime
) -> Account:
    """A throwaway Account with invented training. The caller commits.

    Guests past their time are erased here, so no scheduled job is needed.
    """
    db.execute(delete(Account).where(Account.guest_expires_at <= now))
    guests = select(func.count()).select_from(Account).where(Account.guest_expires_at.is_not(None))
    recent = guests.where(Account.created_at > now - timedelta(hours=1))
    if (
        db.scalar(guests) >= settings.guest_max_live
        or db.scalar(recent) >= settings.guest_max_per_hour
    ):
        raise TooManyGuests
    account = Account(
        email=f"guest-{uuid.uuid4().hex}@guest.invalid",
        password_hash="!",  # noqa: S106 (matches no password: only its session opens it)
        created_at=now,
        guest_expires_at=now + timedelta(hours=settings.guest_hours),
    )
    account.athlete = Athlete(language=language, timezone=timezone)
    db.add(account)
    db.flush()
    demo.fill(db, account.athlete, now)
    return account
