from __future__ import annotations

from uuid import UUID

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_auth_session, get_session
from .rls import set_tenant_context, set_user_context
from .sessions import current_user_payload, token_is_current
from ..domain.models import Athlete, Team, TeamMember, User


def require_user(request: Request, session: Session = Depends(get_session, scope="function")) -> User:
    payload = current_user_payload(request)
    try:
        user_id = UUID(str(payload["sub"]))
    except (KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Sessão inválida.")
    # The signed session names the user; the database then shows only their own account and memberships.
    set_user_context(session, user_id)
    user = session.get(User, user_id)
    if not user or not user.is_active or user.deleted_at or not token_is_current(payload, user):
        raise HTTPException(status_code=401, detail="Sessão inválida.")
    if user.password_hash and not user.is_verified:
        raise HTTPException(status_code=403, detail="Confirma o email antes de continuar.")
    return user


def require_account(request: Request, session: Session = Depends(get_auth_session, scope="function")) -> User:
    """require_user on the auth connection, for account routes that change the user's own row (join, leave).

    Since migration 018 the API role cannot UPDATE users: a User loaded by require_user lives in the API session,
    whose commit then fails after the answer was sent, and the change (role, terms, consent) is silently lost. The
    route's own `Depends(get_auth_session, scope="function")` is this same session (FastAPI caches it per request)."""
    payload = current_user_payload(request)
    try:
        user_id = UUID(str(payload["sub"]))
    except (KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Sessão inválida.")
    user = session.get(User, user_id)
    if not user or not user.is_active or user.deleted_at or not token_is_current(payload, user):
        raise HTTPException(status_code=401, detail="Sessão inválida.")
    if user.password_hash and not user.is_verified:
        raise HTTPException(status_code=403, detail="Confirma o email antes de continuar.")
    return user


def _load_member(session: Session, user: User, role: str) -> tuple[TeamMember, Team]:
    member = session.scalar(select(TeamMember).where(TeamMember.user_id == user.id))
    if not member:
        raise HTTPException(status_code=403, detail="Entra numa equipa primeiro.")
    # From here on the request sees its team (and, for a swimmer, only their own athlete rows).
    set_tenant_context(session, team_id=member.team_id, user_id=user.id, role=role)
    team = session.get(Team, member.team_id)
    if not team:
        raise HTTPException(status_code=403, detail="Entra numa equipa primeiro.")
    return member, team


def require_coach(request: Request, session: Session = Depends(get_session, scope="function")) -> dict:
    user = require_user(request, session)
    if user.role == "pending":
        raise HTTPException(status_code=403, detail="Escolhe se és treinador ou atleta.")
    if user.role != "coach":
        raise HTTPException(status_code=403, detail="Só o treinador entra nesta área.")
    member, team = _load_member(session, user, "coach")
    if member.status not in {"owner", "coach"}:
        raise HTTPException(status_code=403, detail="Sem acesso a esta equipa.")
    return {
        **current_user_payload(request),
        "role": "coach",
        "user_id": user.id,
        "team_uuid": team.id,
        "org_uuid": team.organization_id,
    }


def require_member(request: Request, session: Session = Depends(get_session, scope="function")) -> dict:
    user = require_user(request, session)
    if user.role == "pending":
        raise HTTPException(status_code=403, detail="Escolhe se és treinador ou atleta.")
    if user.role not in {"coach", "swimmer"}:
        raise HTTPException(status_code=403, detail="Sem acesso.")
    member, team = _load_member(session, user, user.role)
    payload = {
        **current_user_payload(request),
        "role": user.role,
        "user_id": user.id,
        "team_uuid": team.id,
        "org_uuid": team.organization_id,
    }
    if user.role == "coach":
        if member.status not in {"owner", "coach"}:
            raise HTTPException(status_code=403, detail="Sem acesso a esta equipa.")
        return payload
    if member.status != "swimmer":
        raise HTTPException(status_code=403, detail="Só o atleta entra nesta área.")
    athlete = session.scalar(
        select(Athlete).where(Athlete.user_id == user.id, Athlete.team_id == team.id, Athlete.deleted_at.is_(None))
    )
    payload["athlete_uuid"] = athlete.id if athlete else None
    set_tenant_context(session, team_id=team.id, user_id=user.id, role="swimmer", athlete_id=athlete.id if athlete else None)
    return payload
