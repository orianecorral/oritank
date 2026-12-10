import uuid
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select

from oritank import accounts, security
from oritank.api.deps import CurrentAthlete, CurrentSession, Db
from oritank.config import get_settings
from oritank.db import utcnow
from oritank.models import Account, AuthSession, LoginFailure

router = APIRouter(prefix="/auth", tags=["auth"])

INVALID = "Invalid email or password"


class LoginBody(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=1024)


class Me(BaseModel):
    account_id: uuid.UUID
    email: str
    athlete_id: uuid.UUID


def _recent_failures(db: Db, email: str) -> int:
    since = utcnow() - timedelta(minutes=get_settings().login_window_minutes)
    return db.scalar(
        select(func.count())
        .select_from(LoginFailure)
        .where(LoginFailure.email == email, LoginFailure.at > since)
    )


@router.post("/login", status_code=status.HTTP_204_NO_CONTENT)
def login(body: LoginBody, db: Db) -> Response:
    settings = get_settings()
    email = accounts.normalise_email(body.email)
    if _recent_failures(db, email) >= settings.login_max_failures:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts, try later")

    account = accounts.find_account(db, email)
    if account is None:
        security.burn_verify_time(body.password)
        ok = False
    else:
        ok = security.verify_password(account.password_hash, body.password)
    if not ok:
        # Prune expired failures so unknown-email spraying can't grow the table forever.
        window = timedelta(minutes=settings.login_window_minutes)
        db.execute(delete(LoginFailure).where(LoginFailure.at <= utcnow() - window))
        db.add(LoginFailure(email=email))
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, INVALID)

    if security.needs_rehash(account.password_hash):
        account.password_hash = security.hash_password(body.password)
    db.execute(delete(LoginFailure).where(LoginFailure.email == email))
    db.execute(
        delete(AuthSession).where(
            AuthSession.account_id == account.id, AuthSession.expires_at <= utcnow()
        )
    )
    token = security.new_session_token()
    db.add(
        AuthSession(
            account_id=account.id,
            token_hash=security.hash_token(token),
            expires_at=utcnow() + timedelta(days=settings.session_days),
        )
    )
    db.commit()

    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=settings.session_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    return response


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, db: Db) -> Response:
    settings = get_settings()
    token = request.cookies.get(settings.cookie_name)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == security.hash_token(token)))
        db.commit()
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(
        settings.cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )
    return response


@router.get("/me")
def me(session: CurrentSession, athlete: CurrentAthlete, db: Db) -> Me:
    account = db.get(Account, session.account_id)
    return Me(account_id=account.id, email=account.email, athlete_id=athlete.id)
