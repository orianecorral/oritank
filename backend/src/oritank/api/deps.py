from datetime import timedelta
from functools import lru_cache
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank import security
from oritank.config import get_settings
from oritank.db import get_db, utcnow
from oritank.models import Account, Athlete, AuthSession
from oritank.videos.storage import VideoStorage, make_storage

Db = Annotated[Session, Depends(get_db)]


def current_session(request: Request, db: Db) -> AuthSession:
    settings = get_settings()
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    now = utcnow()
    found = db.execute(
        select(AuthSession, Account.guest_expires_at)
        .join(Account, Account.id == AuthSession.account_id)
        .where(AuthSession.token_hash == security.hash_token(token), AuthSession.expires_at > now)
    ).first()
    if found is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    session, guest_expires_at = found
    # Sliding expiry: a phone in regular use stays signed in. A guest's end does not move.
    session.expires_at = guest_expires_at or now + timedelta(days=settings.session_days)
    session.last_seen_at = now
    db.commit()
    return session


CurrentSession = Annotated[AuthSession, Depends(current_session)]


def current_account(session: CurrentSession, db: Db) -> Account:
    return db.get(Account, session.account_id)


CurrentAccount = Annotated[Account, Depends(current_account)]


def same_origin(request: Request) -> None:
    """Refuse a request another site made the browser send. For routes that sign someone in:
    otherwise a page elsewhere could silently swap the Account this phone is signed in to."""
    if request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "cross-site request")


def current_athlete(session: CurrentSession, db: Db) -> Athlete:
    return db.scalars(select(Athlete).where(Athlete.account_id == session.account_id)).one()


CurrentAthlete = Annotated[Athlete, Depends(current_athlete)]


@lru_cache
def get_storage() -> VideoStorage:
    """The Lift Video store chosen by the settings (local folder, or S3/R2)."""
    return make_storage(get_settings())


VideoStore = Annotated[VideoStorage, Depends(get_storage)]
