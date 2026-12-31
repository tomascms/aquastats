"""GDPR: consent to health data, accepted terms, data export and retention.

Health and wellbeing data (sleep, recovery, heart rate) is special-category data (RGPD art. 9.º):
* under 13, it is only stored once someone with parental responsibility has authorised it through a signed
  link (Lei 58/2019, art. 16.º);
* from 13, an athlete with an account gives their own explicit consent, separate from the terms;
* with no known birth date, nothing is stored;
* an athlete created by the club, with no account and 13 or older, relies on the club's basis (to be reviewed
  by a lawyer).
Withdrawing a consent deletes what was stored on it. Accounts inactive for 3 years are deleted, after a
warning by email 30 days before; so are club athletes with no account, after warning the team owner.
"""
from __future__ import annotations

import logging
import math
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from sqlalchemy import DateTime, Text, cast, delete, func, or_, select, text, update
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from ..core.config import get_settings
from ..core.google_oauth import read_oauth_state, sign_oauth_state
from ..core.http_security import compare, new_token
from ..core.idempotency import forget_answers
from ..core.mail import (
    send_athlete_inactivity_notice,
    send_guardian_confirmation,
    send_guardian_request,
    send_inactivity_notice,
)
from ..core.passwords import valid_email
from .models import (
    Athlete,
    AttendanceSession,
    AuditLog,
    EmailVerificationToken,
    Goal,
    HrSession,
    IdempotencyKey,
    MeetEntry,
    MeetResult,
    MlRedeRow,
    OAuthAccount,
    ParentalConsent,
    PasswordResetToken,
    PersonalRecord,
    PolarLink,
    PredictionLedger,
    Profile,
    RaceSession,
    RefreshToken,
    Team,
    TeamMember,
    TimeLog,
    User,
)

log = logging.getLogger("aquastats.privacy")

CONSENT_AGE = 13  # Lei 58/2019, art. 16.º
# Date of the terms and privacy policy in force (apps/web/src/app/termos, /privacidade). Bump all together, with the
# summary of what changed in components/shells/new-terms.tsx: every account that accepted another version is asked again.
TERMS_VERSION = "2027-01-01"
# Date of the health-data consent text (apps/web: settings/my-data.tsx, auth/consent-fields.tsx).
HEALTH_CONSENT_VERSION = "2026-11-22"
# Date of the text about sleep, gym and recovery in the model every team shares (same files, and responsavel/[token]).
MODEL_HEALTH_VERSION = "2027-01-01"
GRANT_LINK_TTL = timedelta(days=7)
REQUEST_COOLDOWN = timedelta(minutes=5)
INACTIVE_AFTER = timedelta(days=3 * 365 + 1)
NOTICE_BEFORE = timedelta(days=30)
TECHNICAL_KEPT = timedelta(days=30)  # expired tokens, IP addresses and browsers in the audit log

HEALTH_BLOCKED = (
    "Falta a autorização do responsável parental. Até lá, a Aquastats não guarda sono, recuperação "
    "nem frequência cardíaca."
)
HEALTH_NO_BIRTH = (
    "Falta a data de nascimento do atleta. Até lá, a Aquastats não guarda sono, recuperação nem frequência cardíaca."
)
HEALTH_NOT_AUTHORISED = (
    "O atleta ainda não autorizou o registo de sono, recuperação e frequência cardíaca. "
    "Pode fazê-lo nas definições da conta."
)
LINK_INVALID = "Este link já não é válido. Pede um novo ao atleta."


def _now() -> datetime:
    return datetime.now(timezone.utc)


def age_on(birth: date, today: date) -> int:
    return today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))


def needs_guardian(birth: date | None, today: date | None = None) -> bool:
    return birth is not None and age_on(birth, today or date.today()) < CONSENT_AGE


def parse_birth_date(raw) -> date:
    try:
        birth = date.fromisoformat(str(raw or "")[:10])
    except ValueError:
        raise HTTPException(status_code=400, detail="Indica uma data de nascimento válida.")
    today = date.today()
    if birth > today or age_on(birth, today) > 100 or age_on(birth, today) < 3:
        raise HTTPException(status_code=400, detail="Indica uma data de nascimento válida.")
    return birth


def _thirteenth_birthday(birth: date) -> date:
    try:
        return birth.replace(year=birth.year + CONSENT_AGE)
    except ValueError:  # 29 February
        return date(birth.year + CONSENT_AGE, 3, 1)


# ── Consent state and the gate on health data ────────────────────────────────


def _effective_birth(session: Session, user_id: UUID | None, birth: date | None) -> tuple[date | None, ParentalConsent | None]:
    """The birth date declared when the guardian was asked wins over the profile's, so editing the profile does
    not lift the block; with none given, the account's profile is used."""
    row = session.get(ParentalConsent, user_id) if user_id else None
    if row:
        return row.birth_date, row
    if birth is None and user_id:
        profile = session.get(Profile, user_id)
        birth = profile.date_of_birth if profile else None
    return birth, None


def consent_state(session: Session, user_id: UUID | None, birth: date | None, user: User | None = None) -> str:
    """"not_required", "missing" (unknown birth date, or under 13 and never asked), "pending", "granted",
    "withdrawn" or "health_missing" (13 or older with an account, own consent not given).

    Turning 13 swaps the guardian's consent for the athlete's own."""
    birth, row = _effective_birth(session, user_id, birth)
    if birth is None:
        return "missing"
    if needs_guardian(birth):
        return row.status if row else "missing"
    if not user_id:
        return "not_required"  # created by the club, no account: the club's basis (legal review pending)
    user = user or session.get(User, user_id)
    return "granted" if user and user.health_consent_at else "health_missing"


def require_health_consent(session: Session, user_id: UUID | None, birth: date | None, user: User | None = None) -> None:
    state = consent_state(session, user_id, birth, user)
    if state in {"not_required", "granted"}:
        return
    if state == "health_missing":
        detail = HEALTH_NOT_AUTHORISED
    elif _effective_birth(session, user_id, birth)[0] is None:
        detail = HEALTH_NO_BIRTH
    else:
        detail = HEALTH_BLOCKED
    raise HTTPException(status_code=403, detail=detail)


def require_athlete_health_consent(session: Session, athlete: Athlete) -> None:
    user = session.get(User, athlete.user_id) if athlete.user_id else None
    require_health_consent(session, athlete.user_id, athlete.date_of_birth, user)


def set_health_consent(session: Session, user: User, grant: bool) -> str:
    """From 13: the athlete's own consent. Withdrawing deletes the health data stored so far."""
    stamp = _now()
    if grant:
        user.health_consent_version = HEALTH_CONSENT_VERSION
        user.health_consent_at = stamp
    else:
        user.health_consent_version = None
        user.health_consent_at = None
        user.model_health_version = user.model_health_at = None  # nothing left for the shared model to use
        purge_health_data(session, user.id)
    _decision(session, user.id, "consent.health.grant" if grant else "consent.health.withdraw", stamp)
    session.flush()
    return "granted" if grant else "withdrawn"


def _decision(session: Session, user_id: UUID, action: str, stamp: datetime) -> None:
    session.add(AuditLog(user_id=user_id, action=action, resource_type="user", resource_id=user_id, created_at=stamp))


def set_model_health(session: Session, user: User, grant: bool) -> None:
    """From 13: sleep, gym and recovery may (or may no longer) train the model every team shares. Only on top of the
    consent to keep them. The nightly training reads it, so withdrawing counts from the next night."""
    if grant and not user.health_consent_at:
        raise HTTPException(status_code=409, detail="Primeiro autoriza o registo do sono, recuperação e frequência cardíaca.")
    stamp = _now()
    user.model_health_version, user.model_health_at = (MODEL_HEALTH_VERSION, stamp) if grant else (None, None)
    _decision(session, user.id, "consent.model_health.grant" if grant else "consent.model_health.withdraw", stamp)
    session.flush()


def set_model_use(session: Session, user: User, use: bool) -> None:
    """The right to object (GDPR art. 21): the athlete's times and training leave the shared model's training, or come
    back to it. Their own predictions stay."""
    stamp = _now()
    user.model_out_at = None if use else stamp
    _decision(session, user.id, "model.use" if use else "model.object", stamp)
    session.flush()


# ── Asking, granting, withdrawing ────────────────────────────────────────────


def guardian_token(row: ParentalConsent, expires: datetime) -> str:
    return sign_oauth_state({"p": "guardian", "u": str(row.user_id), "n": row.nonce, "exp": int(expires.timestamp())})


def _read_token(session: Session, token: str) -> ParentalConsent:
    data = read_oauth_state(token)
    if not data or data.get("p") != "guardian":
        raise HTTPException(status_code=400, detail=LINK_INVALID)
    try:
        row = session.get(ParentalConsent, UUID(str(data.get("u"))))
    except ValueError:
        row = None
    if not row or not compare(row.nonce, str(data.get("n") or "")):
        raise HTTPException(status_code=400, detail=LINK_INVALID)
    return row


def _child_name(session: Session, user_id: UUID) -> str:
    profile = session.get(Profile, user_id)
    return (profile.full_name if profile else "") or "o atleta"


def request_consent(session: Session, user: User, birth: date, guardian_email: str) -> str | None:
    """Asks the guardian by email. Outside production the link is returned instead of sent."""
    email = (guardian_email or "").strip().lower()
    if not valid_email(email):
        raise HTTPException(status_code=400, detail="Indica o email de um responsável parental.")
    if email == (user.email or "").lower():
        raise HTTPException(status_code=400, detail="O email do responsável parental tem de ser diferente do teu.")
    stamp = _now()
    row = session.get(ParentalConsent, user.id)
    if row and row.guardian_email == email and row.status == "granted":
        return None
    if row and row.guardian_email == email and row.status == "pending" and stamp - row.requested_at < REQUEST_COOLDOWN:
        raise HTTPException(status_code=429, detail="Já enviámos o pedido. Aguarda alguns minutos antes de reenviar.")
    if not row:
        row = ParentalConsent(user_id=user.id, created_at=stamp)
        session.add(row)
    row.birth_date = birth
    row.guardian_email = email
    row.status = "pending"
    row.model_health = False
    row.nonce = new_token(16)
    row.requested_at = stamp
    row.decided_at = None
    row.updated_at = stamp
    session.flush()
    path = f"/responsavel/{guardian_token(row, stamp + GRANT_LINK_TTL)}"
    if not get_settings().is_production:
        return path
    send_guardian_request(email, _child_name(session, user.id), f"{get_settings().app_url.rstrip('/')}{path}")
    return None


def declare_birth(session: Session, user: User, raw_birth, guardian_email: str = "") -> str | None:
    """The birth date given at signup or when joining a team; under 13 it starts the guardian's consent."""
    birth = parse_birth_date(raw_birth)
    profile = session.get(Profile, user.id)
    if profile:
        profile.date_of_birth = birth
    if needs_guardian(birth):
        return request_consent(session, user, birth, guardian_email)
    return None


def guardian_view(session: Session, token: str) -> dict:
    row = _read_token(session, token)
    return {"name": _child_name(session, row.user_id), "status": row.status, "modelHealth": bool(row.model_health)}


def guardian_decide(session: Session, token: str, decision: str, model_health: bool = False) -> dict:
    """`model_health`: the separate question, whether the child's sleep, gym and recovery may train the shared model.
    "model" changes only that answer, once the rest is authorised."""
    row = _read_token(session, token)
    stamp = _now()
    if decision == "model":
        if row.status != "granted" or not needs_guardian(row.birth_date):
            raise HTTPException(status_code=409, detail=LINK_INVALID)
        row.model_health = model_health
        row.updated_at = stamp
        _decision(session, row.user_id, "consent.model_health.grant" if model_health else "consent.model_health.withdraw", stamp)
        return {"status": row.status, "name": _child_name(session, row.user_id), "modelHealth": model_health}
    if decision == "grant":
        if row.status == "withdrawn":
            raise HTTPException(status_code=400, detail=LINK_INVALID)  # a new request is needed
        row.status = "granted"
        row.model_health = model_health
        row.nonce = new_token(16)  # the request link is used up: a copy of it can no longer decide anything
        # The confirmation carries a link to withdraw, valid until the athlete turns 13.
        until = datetime.combine(_thirteenth_birthday(row.birth_date), datetime.min.time(), tzinfo=timezone.utc)
        manage_token = guardian_token(row, max(until, stamp + GRANT_LINK_TTL))
        manage = f"{get_settings().app_url.rstrip('/')}/responsavel/{manage_token}"
        if get_settings().is_production:
            send_guardian_confirmation(row.guardian_email, _child_name(session, row.user_id), manage)
    elif decision == "withdraw":
        if not needs_guardian(row.birth_date):  # from 13 the health data rests on the athlete's own consent
            raise HTTPException(status_code=409, detail="A partir dos 13 anos é o atleta quem decide sobre os dados de saúde.")
        row.status = "withdrawn"
        row.model_health = False
        purge_health_data(session, row.user_id)
    else:
        raise HTTPException(status_code=400, detail="Decisão inválida.")
    row.decided_at = stamp
    row.updated_at = stamp
    _decision(session, row.user_id, f"consent.{decision}", stamp)
    if row.model_health:
        _decision(session, row.user_id, "consent.model_health.grant", stamp)
    result = {"status": row.status, "name": _child_name(session, row.user_id), "modelHealth": bool(row.model_health)}
    if decision == "grant":
        result["token"] = manage_token  # the page that granted can still withdraw
    return result


def purge_health_data(session: Session, user_id: UUID) -> None:
    """What was stored on the guardian's consent: wellness (sleep, recovery, gym), heart rate, and the features of the
    network model's training rows that came from it (sleep, recovery and gym; NaN = missing, never 0) with the
    corrections computed from them (the other features stay)."""
    from .rede import GYM  # rede imports this module

    athletes = session.scalars(select(Athlete).where(Athlete.user_id == user_id)).all()
    for athlete in athletes:
        if "wellness" in (athlete.extra or {}):
            athlete.extra = {k: v for k, v in athlete.extra.items() if k != "wellness"}
            flag_modified(athlete, "extra")
        session.execute(delete(HrSession).where(HrSession.athlete_id == athlete.id))
        session.execute(delete(PolarLink).where(PolarLink.athlete_id == athlete.id))
        # The nightly corrections were inferred partly from that sleep, recovery and gym: health data too. updated_at
        # moves so a training that read the rows before this skips them when it writes (rede_train.run).
        session.execute(
            update(MlRedeRow).where(MlRedeRow.athlete_id == athlete.id)
            .values({
                **{MlRedeRow.features[i + 1]: math.nan for i in GYM},  # Postgres arrays count from 1
                MlRedeRow.health: None, MlRedeRow.oos_correction: None, MlRedeRow.oos_porque: None,
                MlRedeRow.oos_at: None, MlRedeRow.updated_at: func.now(),
            })
        )
    profile = session.get(Profile, user_id)
    if profile and "wellness" in (profile.extra or {}):
        profile.extra = {k: v for k, v in profile.extra.items() if k != "wellness"}
        flag_modified(profile, "extra")
    # The answers kept for retries carried it too: their own (a profile without a team names no athlete) and their
    # coaches' (an edit of the athlete, a heart-rate upload).
    session.execute(delete(IdempotencyKey).where(IdempotencyKey.user_id == user_id))
    forget_answers(session, *(athlete.id for athlete in athletes))
    session.flush()


def accept_terms(user: User) -> None:
    user.terms_version = TERMS_VERSION
    user.terms_accepted_at = _now()


# ── Right of access / portability ────────────────────────────────────────────


def _row(obj, *skip: str) -> dict:
    """Column name → value. Reads through the mapped attribute: a column can live under another attribute name
    (AuditLog's "metadata" is `metadata_`, because `metadata` is SQLAlchemy's own)."""
    out = {}
    for attr in sa_inspect(obj).mapper.column_attrs:
        name = attr.columns[0].name
        if name not in skip and attr.key not in skip:
            out[name] = getattr(obj, attr.key)
    return out


REDE_EXPORT = ("rep_date", "feature_version", "base_version", "features", "health", "time_mid", "precision_cs",
               "oos_correction", "oos_porque")


def _rede_row(row) -> dict:
    """A training row of the network model. Missing values are stored as NaN; JSON has none, so they go out as null."""
    def clean(value):
        if isinstance(value, list):
            return [clean(item) for item in value]
        return None if isinstance(value, float) and not math.isfinite(value) else value
    return {key: clean(getattr(row, key)) for key in REDE_EXPORT}


def _attendance(session: Session, ids: list) -> list[dict]:
    """Their marks in their teams' attendance sheets (deleted sheets too: still stored), with the sheet's date."""
    if not ids:
        return []
    wanted = {str(athlete_id) for athlete_id in ids}
    teams = select(Athlete.team_id).where(Athlete.id.in_(ids))
    sheets = session.scalars(
        select(AttendanceSession).where(AttendanceSession.team_id.in_(teams)).order_by(AttendanceSession.session_date)
    ).all()
    return [
        {"date": sheet.session_date, "workoutId": sheet.workout_id, "groupName": sheet.group_name, "deletedAt": sheet.deleted_at, **mark}
        for sheet in sheets
        for mark in (sheet.marks or [])
        if isinstance(mark, dict) and str(mark.get("athleteId")) in wanted
    ]


def export_user_data(session: Session, user: User) -> dict:
    """Everything that is the user's own, as JSON, including what was left in teams they left (formerUserId).
    Team plans (workouts, meets) are the club's, not here; the swimmer's part in them (times, entries, results,
    attendance) is. tests/postgres/test_export_complete.py fails when a table holding their data is in neither."""
    athletes = session.scalars(
        select(Athlete).where((Athlete.user_id == user.id) | (Athlete.extra["formerUserId"].astext == str(user.id)))
    ).all()
    ids = [athlete.id for athlete in athletes]
    entries = session.scalars(select(MeetEntry).where(MeetEntry.athlete_id.in_(ids))).all() if ids else []
    members = session.scalars(select(TeamMember).where(TeamMember.user_id == user.id)).all()
    consent = session.get(ParentalConsent, user.id)
    settings = {k: v for k, v in (user.settings or {}).items() if k != "login_lock_ips"}

    def by_athlete(model, *skip: str) -> list[dict]:
        return [_row(row, *skip) for row in session.scalars(select(model).where(model.athlete_id.in_(ids))).all()] if ids else []

    data = {
        "exportedAt": _now(),
        "account": {**_row(user, "password_hash", "settings", "failed_login_count", "locked_until"), "settings": settings},
        "profile": _row(session.get(Profile, user.id)) if session.get(Profile, user.id) else None,
        "signInMethods": [{"provider": a.provider, "email": a.email, "createdAt": a.created_at} for a in session.scalars(select(OAuthAccount).where(OAuthAccount.user_id == user.id)).all()],
        "teams": [{"team": (session.get(Team, m.team_id).name if session.get(Team, m.team_id) else None), "status": m.status, "since": m.created_at} for m in members],
        "parentalConsent": _row(consent, "nonce") if consent else None,
        "athletes": [_row(athlete) for athlete in athletes],
        "times": by_athlete(TimeLog),
        "meetEntries": [_row(entry) for entry in entries],
        "meetResults": [_row(r) for r in session.scalars(select(MeetResult).where(MeetResult.entry_id.in_([e.id for e in entries]))).all()] if entries else [],
        "personalRecords": by_athlete(PersonalRecord),
        "raceSessions": by_athlete(RaceSession),
        "goals": by_athlete(Goal),
        "heartRate": by_athlete(HrSession),
        "polar": by_athlete(PolarLink, "token"),
        "predictions": by_athlete(PredictionLedger),
        "redeRows": [_rede_row(r) for r in session.scalars(select(MlRedeRow).where(MlRedeRow.athlete_id.in_(ids))).all()] if ids else [],
        "attendance": _attendance(session, ids),
        # Signed-in devices: when, from which address and browser (the token itself stays out).
        "sessions": [_row(t, "token_hash", "family_id") for t in session.scalars(select(RefreshToken).where(RefreshToken.user_id == user.id).order_by(RefreshToken.created_at)).all()],
        "activityLog": [_row(a) for a in session.scalars(select(AuditLog).where(AuditLog.user_id == user.id).order_by(AuditLog.created_at)).all()],
    }
    return jsonable_encoder(data)


# ── Retention: inactive for 3 years → warning → deleted 30 days later ────────


def _last_seen():
    refreshed = select(func.max(RefreshToken.created_at)).where(RefreshToken.user_id == User.id).scalar_subquery()
    return func.greatest(User.created_at, User.last_login_at, refreshed)  # greatest() skips NULLs


def run_retention(session: Session, stamp: datetime | None = None, limit: int = 200, dry_run: bool = False) -> dict:
    """dry_run: sends no email, lists the account ids it would warn or delete, and rolls everything back."""
    from .identity import delete_user_account

    stamp = stamp or _now()
    last_seen = _last_seen()
    counts = {"reactivated": 0, "warned": 0, "deleted": 0, "skipped": 0}
    # Signed in after the warning: the clock starts again.
    for user in session.scalars(select(User).where(User.inactivity_notice_at.is_not(None), last_seen > User.inactivity_notice_at)).all():
        user.inactivity_notice_at = None
        counts["reactivated"] += 1
    session.flush()

    # An account without an email can't be warned, so it is never picked (never deleted unwarned).
    due = session.scalars(
        select(User)
        .where(
            User.deleted_at.is_(None),
            User.inactivity_notice_at.is_(None),
            func.coalesce(User.email, "") != "",
            last_seen < stamp - INACTIVE_AFTER + NOTICE_BEFORE,
        )
        .order_by(last_seen)
        .limit(limit)
    ).all()
    listed: dict[str, list[str]] = {"warn": [str(u.id) for u in due]}
    for user in due:
        when = (stamp + NOTICE_BEFORE).date()
        if not dry_run and not send_inactivity_notice(user.email, when.strftime("%d/%m/%Y")) and get_settings().is_production:
            continue  # mail down: warn on the next run, never delete unwarned
        user.inactivity_notice_at = stamp
        counts["warned"] += 1
    session.flush()

    expired = session.scalars(
        select(User)
        .where(User.inactivity_notice_at <= stamp - NOTICE_BEFORE, last_seen <= User.inactivity_notice_at)
        .order_by(last_seen)
        .limit(limit)
    ).all()
    listed["delete"] = [str(u.id) for u in expired]
    for user in expired:
        try:
            with session.begin_nested():
                delete_user_account(session, user, None)
            counts["deleted"] += 1
        except HTTPException as exc:  # e.g. a coach whose team still has athletes
            log.warning("retention: account %s kept: %s", user.id, exc.detail)
            counts["skipped"] += 1
            # Tried again in 30 days, not every day: a kept account no longer fills the batch (no new email,
            # the warning step only picks accounts without a notice).
            user.inactivity_notice_at = stamp
    counts.update(_athlete_retention(session, stamp, limit, dry_run))
    counts["technical"] = _technical_cleanup(session, stamp)
    if dry_run:
        session.rollback()
        return {**counts, "dryRun": True, "accounts": listed}
    return counts


def _last_activity():
    """A club athlete's last trace: their row edited, a time recorded, an attendance mark."""
    logged = select(func.max(TimeLog.recorded_at)).where(TimeLog.athlete_id == Athlete.id).scalar_subquery()
    mark = func.jsonb_build_array(func.jsonb_build_object("athleteId", cast(Athlete.id, Text)))
    marked = (
        select(func.max(AttendanceSession.session_date))
        .where(AttendanceSession.team_id == Athlete.team_id, AttendanceSession.marks.contains(mark))
        .scalar_subquery()
    )
    return func.greatest(Athlete.updated_at, logged, cast(marked, DateTime(timezone=True)))


def _athlete_retention(session: Session, stamp: datetime, limit: int, dry_run: bool) -> dict:
    """Athletes without an account: 3 years without activity → the team owner is warned → deleted 30 days later."""
    from . import commands

    activity = _last_activity()
    no_account = (Athlete.user_id.is_(None), Athlete.deleted_at.is_(None))
    # Written with the database's now(): the updated_at trigger stamps the same instant, so the notice itself
    # does not count as activity (greatest(updated_at, ...) > retention_notice_at stays false).
    session.execute(
        update(Athlete)
        .where(*no_account, Athlete.retention_notice_at.is_not(None), activity > Athlete.retention_notice_at)
        .values(retention_notice_at=None)
        .execution_options(synchronize_session=False)
    )
    counts = {"athletesWarned": 0, "athletesDeleted": 0, "athletesSkipped": 0}
    due = session.scalars(
        select(Athlete)
        .where(*no_account, Athlete.retention_notice_at.is_(None), activity < stamp - INACTIVE_AFTER + NOTICE_BEFORE)
        .order_by(activity)
        .limit(limit)
    ).all()
    warned: list[UUID] = []
    when = (stamp + NOTICE_BEFORE).date().strftime("%d/%m/%Y")
    for athlete in due:
        owner = session.scalar(
            select(User.email)
            .join(TeamMember, TeamMember.user_id == User.id)
            .where(TeamMember.team_id == athlete.team_id, TeamMember.status == "owner")
        )
        if not owner:
            log.warning("retention: athlete %s not warned (team without an owner)", athlete.id)
            continue  # never delete unwarned
        if not dry_run and not send_athlete_inactivity_notice(owner, athlete.name, when) and get_settings().is_production:
            log.warning("retention: athlete %s not warned (mail down)", athlete.id)
            continue  # never delete unwarned
        warned.append(athlete.id)
    if warned:
        session.execute(
            update(Athlete).where(Athlete.id.in_(warned)).values(retention_notice_at=func.now()).execution_options(synchronize_session=False)
        )
    counts["athletesWarned"] = len(warned)

    expired = session.scalars(
        select(Athlete)
        .where(*no_account, Athlete.retention_notice_at <= stamp - NOTICE_BEFORE, activity <= Athlete.retention_notice_at)
        .order_by(activity)
        .limit(limit)
    ).all()
    kept: list[UUID] = []
    for athlete in expired:
        try:
            with session.begin_nested():
                commands._purge_athlete(session, athlete.team_id, athlete)
            counts["athletesDeleted"] += 1
        except Exception:  # one bad row must not stop the daily run
            log.warning("retention: athlete %s kept (purge failed)", athlete.id)
            counts["athletesSkipped"] += 1
            kept.append(athlete.id)
    if kept:  # tried again in 30 days, like a kept account: a failing row no longer fills the batch every day
        session.execute(
            update(Athlete).where(Athlete.id.in_(kept)).values(retention_notice_at=func.now()).execution_options(synchronize_session=False)
        )
    return counts


def _technical_cleanup(session: Session, stamp: datetime) -> dict:
    """Expired tokens, and the IP address and browser in the audit log, kept 30 days; answers kept for retries, once
    expired."""
    before = stamp - TECHNICAL_KEPT
    removed = {
        name: session.execute(delete(model).where(model.expires_at < before)).rowcount
        for name, model in (
            ("refreshTokens", RefreshToken),
            ("resetTokens", PasswordResetToken),
            ("emailTokens", EmailVerificationToken),
        )
    }
    # They hold other people's data (an athlete's name, birth date, wellness) and serve only retries within 24 h.
    removed["idempotencyKeys"] = session.execute(delete(IdempotencyKey).where(IdempotencyKey.expires_at < stamp)).rowcount
    # Budgets of past days (core/usage.py): they hold the ids of people and teams.
    removed["usageCounters"] = session.execute(
        text("DELETE FROM usage_counters WHERE window_start < CAST(:before AS timestamp)"),
        {"before": (stamp.astimezone(timezone.utc) - timedelta(days=2)).replace(tzinfo=None)},
    ).rowcount
    # The browser goes with the address (audit 2026-12, A-17): it was kept for as long as the account.
    removed["auditIpsCleared"] = session.execute(
        update(AuditLog)
        .where(AuditLog.created_at < before, or_(AuditLog.ip_address.is_not(None), AuditLog.user_agent.is_not(None)))
        .values(ip_address=None, user_agent=None)
    ).rowcount
    return removed


def cron_allowed(presented: str | None) -> bool:
    secret = get_settings().cron_secret.strip()
    return len(secret) >= 32 and compare(presented or "", secret)

