"""Invitations: the owner makes a link, and one person creates their own Account with it.

The link carries its token after the ``#``, so it never reaches a server log. It is shown once:
only its SHA-256 is stored. Everyone keeps their own training; being invited shares nothing.
"""

import uuid
from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import func, or_, select, update

from oritank import accounts, security
from oritank.api.auth import PhoneSettings, sign_in
from oritank.api.deps import CurrentAccount, Db, same_origin
from oritank.config import get_settings
from oritank.db import utcnow
from oritank.models import Account, Invitation
from oritank.ownership import NotFound

router = APIRouter(prefix="/invitations", tags=["invitations"])


def current_owner(account: CurrentAccount) -> Account:
    if not account.can_invite:
        raise HTTPException(status.HTTP_403_FORBIDDEN, {"code": "not_owner"})
    return account


Owner = Annotated[Account, Depends(current_owner)]


class InvitationBody(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class TokenBody(BaseModel):
    token: str = Field(max_length=200)


class JoinBody(PhoneSettings):
    token: str = Field(max_length=200)
    email: str = Field(max_length=320)
    password: str = Field(max_length=1024)


class InvitationOut(BaseModel):
    id: uuid.UUID
    name: str
    state: Literal["waiting", "expired", "joined", "left"]
    created_at: datetime
    expires_at: datetime


class InvitationsOut(BaseModel):
    invitations: list[InvitationOut]
    left: int


class NewInvitation(InvitationOut):
    token: str


def _refused(code: str) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, {"code": code})


def _state(row: Invitation) -> str:
    if row.used_at is not None:
        return "joined" if row.used_by is not None else "left"
    return "waiting" if row.expires_at > utcnow() else "expired"


def _out(row: Invitation) -> InvitationOut:
    return InvitationOut(
        id=row.id,
        name=row.name,
        state=_state(row),
        created_at=row.created_at,
        expires_at=row.expires_at,
    )


def _places_left(db: Db, owner: Account) -> int:
    """Links still open and people who joined take a place; the rest give it back."""
    taken = db.scalar(
        select(func.count())
        .select_from(Invitation)
        .where(
            Invitation.created_by == owner.id,
            or_(
                Invitation.used_by.is_not(None),
                Invitation.used_at.is_(None) & (Invitation.expires_at > utcnow()),
            ),
        )
    )
    return max(0, get_settings().invite_max - taken)


@router.get("")
def list_invitations(owner: Owner, db: Db) -> InvitationsOut:
    rows = db.scalars(
        select(Invitation)
        .where(Invitation.created_by == owner.id)
        .order_by(Invitation.created_at.desc(), Invitation.id)
    )
    return InvitationsOut(invitations=[_out(r) for r in rows], left=_places_left(db, owner))


@router.post("", status_code=status.HTTP_201_CREATED)
def create_invitation(body: InvitationBody, owner: Owner, db: Db) -> NewInvitation:
    # One at a time per owner, so two requests can't both take the last place.
    db.execute(select(Account.id).where(Account.id == owner.id).with_for_update())
    if _places_left(db, owner) == 0:
        raise _refused("invite_limit")
    token = security.new_session_token()
    now = utcnow()
    row = Invitation(
        created_by=owner.id,
        name=body.name,
        token_hash=security.hash_token(token),
        created_at=now,
        expires_at=now + timedelta(days=get_settings().invite_days),
    )
    db.add(row)
    db.commit()
    return NewInvitation(**_out(row).model_dump(), token=token)


@router.delete("/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_invitation(row_id: uuid.UUID, owner: Owner, db: Db) -> Response:
    """Cancel a link nobody used. Someone who joined keeps their Account and their place."""
    row = db.get(Invitation, row_id)
    if row is None or row.created_by != owner.id:
        raise NotFound
    if row.used_by is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "already_used"})
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _open(token: str) -> tuple:
    return (
        Invitation.token_hash == security.hash_token(token),
        Invitation.used_at.is_(None),
        Invitation.expires_at > utcnow(),
    )


@router.post("/check", status_code=status.HTTP_204_NO_CONTENT)
def check_invitation(body: TokenBody, db: Db) -> Response:
    if db.scalar(select(Invitation.id).where(*_open(body.token))) is None:
        raise _refused("invalid_link")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/join", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(same_origin)])
def join(body: JoinBody, db: Db) -> Response:
    """Create the invited person's Account and sign them in."""
    # Marking the link used is what claims it, so two requests can't both succeed. A refused
    # e-mail or password rolls it back, and the link still works.
    invitation = db.scalar(
        update(Invitation)
        .where(*_open(body.token))
        .values(used_at=utcnow())
        .returning(Invitation.id)
    )
    if invitation is None:
        raise _refused("invalid_link")
    try:
        account = accounts.create_account(db, body.email, body.password)
    except accounts.AccountError as error:
        db.rollback()
        codes = {
            accounts.EmailTaken: "email_taken",
            accounts.InvalidEmail: "invalid_email",
            accounts.WeakPassword: "weak_password",
        }
        raise _refused(codes[type(error)]) from None
    account.athlete.language = body.language
    account.athlete.timezone = body.timezone
    db.execute(update(Invitation).where(Invitation.id == invitation).values(used_by=account.id))
    return sign_in(db, account)
