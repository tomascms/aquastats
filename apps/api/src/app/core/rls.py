from __future__ import annotations

from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from .config import get_settings

# Every key the RLS policies read. Each call below sets all of them at once, so nothing left by an earlier call in the
# same transaction survives: a key the call does not name becomes "".
RLS_KEYS = ("app.team_id", "app.user_id", "app.role", "app.athlete_id", "app.bypass_rls")
_SET_ALL = text("SELECT " + ", ".join(f"set_config('{key}', :v{i}, true)" for i, key in enumerate(RLS_KEYS)))


def _set_context(session: Session, **values: str) -> None:
    """One round trip for the whole context (it used to be one per key: 11 per request). set_config(..., true) stays
    transaction-local. The keys are the constants above; only the values travel, as parameters."""
    given = {f"app.{name}": value for name, value in values.items()}
    unknown = set(given) - set(RLS_KEYS)
    if unknown:
        raise ValueError(f"Unknown RLS keys: {sorted(unknown)}")
    session.execute(_SET_ALL, {f"v{i}": given.get(key, "") for i, key in enumerate(RLS_KEYS)})


def clear_rls_context(session: Session) -> None:
    _set_context(session)


def set_system_context(session: Session) -> None:
    """Auth/signup paths that must touch global tables (users, tokens). Only the auth role's sessions honour it
    (migration 012): set on an API-role session it changes nothing."""
    if not get_settings().database_enable_rls:
        return
    _set_context(session, bypass_rls="true")


def set_tenant_context(session: Session, *, team_id: UUID, user_id: UUID, role: str, athlete_id: UUID | None = None) -> None:
    """Swimmers carry their athlete id: the database then shows them only their own athlete rows (migration 011)."""
    if not get_settings().database_enable_rls:
        return
    _set_context(
        session,
        team_id=str(team_id),
        user_id=str(user_id),
        role=role,
        athlete_id=str(athlete_id) if athlete_id else "",
    )


def set_user_context(session: Session, user_id: UUID) -> None:
    """Before the team is known: the user may read their own account, memberships and athlete rows."""
    if not get_settings().database_enable_rls:
        return
    _set_context(session, user_id=str(user_id))
