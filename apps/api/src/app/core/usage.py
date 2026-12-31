"""Shared budgets for what the free plans ration (audit 2026-12, A-06): without them one account, or one stolen
session, could spend the day's emails, AI readings or processor time for every club.

Counted in Postgres (migration 025), in its own short transaction on its own connections: a request that fails later
still counts, and no counter row stays locked while an email or a reading is waited for. If the counter itself is
unavailable the request goes through: a budget must never be what takes the app down."""

from __future__ import annotations

import hashlib
import logging

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from . import db
from .rls import set_system_context

log = logging.getLogger("aquastats.usage")

# Resend's free plan sends 100 emails a day; 10 stay out for what does not pass here (a test, a resend by hand).
EMAILS_A_DAY = 90
# From here on only what someone needs to get in still goes out: confirm the account, a new password, a guardian.
OTHER_EMAILS_A_DAY = 60
EMAILS_TO_ONE_ADDRESS = 5

# Workers AI gives 10 000 neurons a day to the whole app: about 55 batches of result lines (12 lines, ~180 neurons
# each) or 12 regulations (~800). One team can use about half.
AI_TEAM_A_DAY = 30
AI_REGULATION = 4  # one regulation costs about as much as 4 batches

# Files, pasted profiles and forced syncs, per person. A file takes a preview and a confirmation, so about 10 files a
# minute; a big meet has some 30 PDFs.
HEAVY_A_MINUTE = 30
HEAVY_A_DAY = 300

_TAKE = text("""
    INSERT INTO usage_counters AS c (window_start, kind, scope, n)
    VALUES (date_trunc(:window, now() AT TIME ZONE 'utc'), :kind, :scope, :amount)
    ON CONFLICT (window_start, kind, scope) DO UPDATE SET n = c.n + excluded.n WHERE c.n + excluded.n <= :limit
    RETURNING n
""")


def take(kind: str, scope: str, limit: int, *, window: str = "day", amount: int = 1) -> bool:
    """Spends `amount` of the window's budget; False, and nothing spent, when it does not fit. Atomic: requests at the
    same time never pass the limit together. `kind` names one window: the same kind is never both a day and a minute."""
    if amount > limit:
        return False
    if db.UsageSessionLocal is None:
        return True
    try:
        with db.UsageSessionLocal() as session:
            set_system_context(session)
            row = session.execute(_TAKE, {"window": window, "kind": kind, "scope": scope, "amount": amount, "limit": limit}).first()
            session.commit()
            return row is not None
    except SQLAlchemyError as exc:
        log.warning("usage counter unavailable (%s): %s goes through", type(exc).__name__, kind)
        return True


def email_allowed(to: str, *, essential: bool, inbox_of_ours: bool = False) -> bool:
    """One address first, so a flood to it does not eat into everyone's day."""
    address = hashlib.sha256(to.strip().lower().encode()).hexdigest()[:32]
    if not inbox_of_ours and not take("email_address", address, EMAILS_TO_ONE_ADDRESS):
        log.warning("email not sent: this address already had %d today", EMAILS_TO_ONE_ADDRESS)
        return False
    if not take("email", "all", EMAILS_A_DAY if essential else OTHER_EMAILS_A_DAY):
        log.error("email not sent: the day's budget is spent (%s)", "essential" if essential else "other")
        return False
    return True


class AiBudgetSpent(Exception):
    """The team has used its AI readings of the day. The callers fall back to the local reading when there is one."""


AI_SPENT = ("A tua equipa já usou as leituras automáticas de PDF de hoje. Amanhã há mais; o ficheiro Lenex (.lxf) da "
            "prova não tem este limite.")


def spend_ai(team_id, units: int) -> None:
    if not take("ai", f"team:{team_id}", AI_TEAM_A_DAY, amount=units):
        raise AiBudgetSpent


def spend_heavy(user_id) -> None:
    """Refuses with a 429 the request over the person's minute or day."""
    scope = f"user:{user_id}"
    if not take("heavy_minute", scope, HEAVY_A_MINUTE, window="minute"):
        raise HTTPException(status_code=429, detail="Muitos ficheiros seguidos. Espera um minuto e continua.", headers={"Retry-After": "60"})
    if not take("heavy_day", scope, HEAVY_A_DAY):
        raise HTTPException(status_code=429, detail="Chegaste ao limite de importações de hoje. Continua amanhã.", headers={"Retry-After": "3600"})
