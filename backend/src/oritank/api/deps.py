from datetime import timedelta
from functools import lru_cache
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank import security
from oritank.config import get_settings
from oritank.db import get_db, utcnow
from oritank.models import Athlete, AuthSession
from oritank.videos.storage import VideoStorage, make_storage

Db = Annotated[Session, Depends(get_db)]


def current_session(request: Request, db: Db) -> AuthSession:
    settings = get_settings()
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    now = utcnow()
    session = db.scalars(
        select(AuthSession).where(
            AuthSession.token_hash == security.hash_token(token), AuthSession.expires_at > now
        )
    ).first()
    if session is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    # Sliding expiry: a phone in regular use stays signed in.
    session.expires_at = now + timedelta(days=settings.session_days)
    session.last_seen_at = now
    db.commit()
    return session


CurrentSession = Annotated[AuthSession, Depends(current_session)]


def current_athlete(session: CurrentSession, db: Db) -> Athlete:
    return db.scalars(select(Athlete).where(Athlete.account_id == session.account_id)).one()


CurrentAthlete = Annotated[Athlete, Depends(current_athlete)]


@lru_cache
def get_storage() -> VideoStorage:
    """The Lift Video store chosen by the settings (local folder, or S3/R2)."""
    return make_storage(get_settings())


VideoStore = Annotated[VideoStorage, Depends(get_storage)]
