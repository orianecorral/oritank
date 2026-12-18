import logging
import time
import uuid
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select

from oritank import accounts, mail, security
from oritank.api.deps import CurrentAthlete, CurrentSession, Db
from oritank.config import get_settings
from oritank.db import utcnow
from oritank.models import Account, AuthSession, LoginFailure, PasswordReset

router = APIRouter(prefix="/auth", tags=["auth"])

log = logging.getLogger(__name__)

INVALID = "Invalid email or password"


class LoginBody(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=1024)


class ForgotBody(BaseModel):
    email: str = Field(max_length=320)


class ResetBody(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(max_length=1024)


class ChangePasswordBody(BaseModel):
    current_password: str = Field(max_length=1024)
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


def _record_failure(db: Db, email: str) -> None:
    # Prune expired failures so unknown-email spraying can't grow the table forever.
    window = timedelta(minutes=get_settings().login_window_minutes)
    db.execute(delete(LoginFailure).where(LoginFailure.at <= utcnow() - window))
    db.add(LoginFailure(email=email))
    db.commit()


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
        _record_failure(db, email)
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


def _refused(code: str) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, {"code": code})


def _set_password(db: Db, account: Account, password: str, keep: AuthSession | None = None) -> None:
    """Change the password, and sign out every device but `keep`. The caller commits."""
    try:
        accounts.check_password(password)
    except accounts.WeakPassword:
        raise _refused("weak_password") from None
    account.password_hash = security.hash_password(password)
    sessions = delete(AuthSession).where(AuthSession.account_id == account.id)
    if keep is not None:
        sessions = sessions.where(AuthSession.id != keep.id)
    db.execute(sessions)
    db.execute(delete(PasswordReset).where(PasswordReset.account_id == account.id))
    db.execute(delete(LoginFailure).where(LoginFailure.email == account.email))


def _new_reset(db: Db, account: Account) -> str | None:
    """A fresh reset token, or None when this Account already asked too often."""
    settings = get_settings()
    now = utcnow()
    db.execute(delete(PasswordReset).where(PasswordReset.created_at <= now - timedelta(hours=1)))
    recent = db.scalar(
        select(func.count())
        .select_from(PasswordReset)
        .where(PasswordReset.account_id == account.id)
    )
    token = None
    if recent < settings.reset_max_per_hour:
        token = security.new_session_token()
        db.add(PasswordReset(account_id=account.id, token_hash=security.hash_token(token)))
    db.commit()
    return token


@router.post("/forgot-password", status_code=status.HTTP_204_NO_CONTENT)
def forgot_password(body: ForgotBody, db: Db) -> Response:
    """E-mail a reset link. The answer never says whether the Account exists."""
    settings = get_settings()
    if not mail.is_configured(settings):
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, {"code": "mail_not_configured"})
    started = time.monotonic()
    account = accounts.find_account(db, body.email)
    if account is not None and (token := _new_reset(db, account)):
        try:
            mail.send_password_reset(settings, account.email, account.athlete.language, token)
        except OSError:  # smtplib's errors included
            log.exception("password reset e-mail not sent")
    time.sleep(max(0.0, settings.reset_min_seconds - (time.monotonic() - started)))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/reset-password", status_code=status.HTTP_204_NO_CONTENT)
def reset_password(body: ResetBody, db: Db) -> Response:
    since = utcnow() - timedelta(minutes=get_settings().reset_minutes)
    # Deleting is what uses the link up, so two requests can't both succeed. A refused
    # password rolls it back, and the link still works.
    account_id = db.scalar(
        delete(PasswordReset)
        .where(
            PasswordReset.token_hash == security.hash_token(body.token),
            PasswordReset.created_at > since,
        )
        .returning(PasswordReset.account_id)
    )
    if account_id is None:
        raise _refused("invalid_link")
    try:
        _set_password(db, db.get(Account, account_id), body.password)
    except HTTPException:
        db.rollback()
        raise
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: ChangePasswordBody, session: CurrentSession, db: Db) -> Response:
    account = db.get(Account, session.account_id)
    if _recent_failures(db, account.email) >= get_settings().login_max_failures:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts, try later")
    if not security.verify_password(account.password_hash, body.current_password):
        _record_failure(db, account.email)
        # Not a 401: the phone reads that as "signed out".
        raise _refused("wrong_password")
    _set_password(db, account, body.password, keep=session)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
