"""Network model ("rede", spec 2026-12-07 §6.3–6.5): training rows in, the nightly model and per-rep corrections out.

The devices compute the features (apps/web/src/lib/ml/rede/) and send one row per timed rep; the server trains every
night on the rows of the clubs that take part (teams.ml_rede) and keeps the model in ml_rede_models.
Privacy boundary: a club only writes rows for its own reps, and only gets back its own corrections and its own
conformal factor (or the network's global one), never another club's. RLS (migration 021) holds the same for the rows.
"""

from __future__ import annotations

import math
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import case, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from .commands import _now, _precision_cs
from .models import Athlete, MlRedeModel, MlRedeRow, TimeLog, Workout
from .predictions import _iso_day, _positive
from .privacy import consent_state
from .serializers import as_uuid

REDE_FEATURE_VERSION = "1"  # apps/web/src/lib/ml/rede/features.ts
REDE_BASE_VERSION = "1.0.1+p1"
FEATURES = 31  # REDE_GENERAL
HEALTH = 3  # REDE_HEALTH: sleep and recovery, cleared when health consent is withdrawn
# apps/web/src/lib/ml/rede/features.ts: REDE_GENERAL, then REDE_HEALTH (the order of `features` and `health`).
COLUMNS = (
    "repInSet", "plannedRestS", "restOverPredicted", "reserveDeficit",
    "f_structural", "f_form", "f_returnDeficit", "f_day", "f_session", "f_set",
    "loadBeforeKm", "weeklyKm", "consecutiveDays", "groupKm7", "groupHardFrac3",
    "afternoon", "secondSession", "gymBefore", "gymAfter", "gymType", "gymYesterday",
    "daysSinceLastRep", "ageYears", "sex", "seasonPhase", "daysToNextCompetition", "daysSinceLastRace",
    "grpPrev", "clubWeeklyKmPerAthlete28", "clubSessionsPerWeek28", "clubActiveAthletes",
    "sleepDelta", "sleepPrevDelta", "recoveryDelta",
)
assert len(COLUMNS) == FEATURES + HEALTH
# The day's inputs of a stored row, as predict.ts `entradasOf` reads them on the device (features.ts `NO_GYM` = 3: a
# wellness day with no gym logged). Derived from COLUMNS, so the indices live in one place.
GYM_TYPE = COLUMNS.index("gymType")
# The gym features, from the wellness entry like sleep and recovery: cleared with them (privacy.purge_health_data).
GYM = tuple(COLUMNS.index(name) for name in ("gymBefore", "gymAfter", "gymType", "gymYesterday"))
SLEEP = COLUMNS.index("sleepDelta") - FEATURES
RECOVERY = COLUMNS.index("recoveryDelta") - FEATURES
NO_GYM = 3
FEATURE_LIMIT = 1e9  # sanity bound, well inside float4; the meaning of each column is the device's
MAX_ITEMS = 500
MAX_CORRECTIONS = 20000
UPSERTED = ("team_id", "athlete_id", "workout_id", "rep_date", "base_mean", "base_lo", "base_hi", "features", "health",
            "time_mid", "precision_cs", "updated_at")
OOS = ("oos_correction", "oos_porque", "oos_at")


def _numbers(values, size: int, field: str) -> list[float]:
    """JSON has no NaN, so the device sends null for a missing value: stored as NaN, never 0."""
    if not isinstance(values, list) or len(values) != size:
        raise HTTPException(status_code=400, detail=f"{field} inválidas.")
    out = [math.nan if value is None else value for value in values]
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and (math.isnan(v) or abs(v) <= FEATURE_LIMIT) for v in out):
        raise HTTPException(status_code=400, detail=f"{field} inválidas.")
    return [float(v) for v in out]


def _item(raw) -> dict:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="Linha inválida.")
    # Only the versions the server trains: a hand-made request can't open a series of rows of its own.
    if raw.get("featureVersion") != REDE_FEATURE_VERSION or raw.get("baseVersion") != REDE_BASE_VERSION:
        raise HTTPException(status_code=400, detail="Versão inválida.")
    try:
        day = date.fromisoformat(str(raw.get("date") or ""))
    except ValueError:
        raise HTTPException(status_code=400, detail="Data inválida.")
    mean = _positive(raw.get("baseMeanDay"), "Base")
    lo = _positive(raw.get("baseLoDay"), "Base")
    hi = _positive(raw.get("baseHiDay"), "Base")
    if not lo <= mean <= hi:
        raise HTTPException(status_code=400, detail="Intervalo inválido.")
    health = raw.get("health")
    return {
        "rep_id": as_uuid(raw.get("repId"), "repId"),
        "athlete_id": as_uuid(raw.get("athleteId"), "athleteId"),
        "workout_id": as_uuid(raw.get("workoutId"), "workoutId"),
        "feature_version": REDE_FEATURE_VERSION,
        "base_version": REDE_BASE_VERSION,
        "rep_date": day,
        "base_mean": mean,
        "base_lo": lo,
        "base_hi": hi,
        "features": _numbers(raw.get("features"), FEATURES, "Features"),
        "health": None if health is None else _numbers(health, HEALTH, "Dados de saúde"),
        "time_mid": _positive(raw.get("timeMid"), "Tempo"),
        "precision_cs": _precision_cs(raw.get("precision")),
    }


def _health_allowed(session: Session, athlete_id) -> bool:
    """As for wellness itself: no consent, no health data (a device with an old copy can't bring it back)."""
    athlete = session.get(Athlete, athlete_id)
    return athlete is not None and consent_state(session, athlete.user_id, athlete.date_of_birth) in {"not_required", "granted"}


def record_rows(session: Session, payload: dict, body: dict) -> dict:
    team_id = payload["team_uuid"]
    raw_items = body.get("items") if isinstance(body, dict) else None
    if not isinstance(raw_items, list) or not raw_items or len(raw_items) > MAX_ITEMS:
        raise HTTPException(status_code=400, detail="Linhas inválidas.")
    items = [_item(raw) for raw in raw_items]

    # The rep must be a time of this team, for that athlete and workout. RLS already hides other teams' times;
    # the team is checked here too.
    reps = {
        rep.id: rep
        for rep in session.execute(
            select(TimeLog.id, TimeLog.athlete_id, TimeLog.workout_id, Workout.team_id, Workout.deleted_at)
            .join(Workout, Workout.id == TimeLog.workout_id)
            .where(TimeLog.id.in_({item["rep_id"] for item in items}))
        ).all()
    }
    valid = [
        item for item in items
        if (rep := reps.get(item["rep_id"])) is not None and rep.team_id == team_id and rep.deleted_at is None
        and (rep.athlete_id, rep.workout_id) == (item["athlete_id"], item["workout_id"])
    ]
    health_ok = {athlete: _health_allowed(session, athlete) for athlete in {item["athlete_id"] for item in valid}}
    now = _now()
    rows: dict[tuple, dict] = {}  # one per key, the last wins: ON CONFLICT can't touch a row twice in one statement
    for item in valid:
        health = item["health"] if health_ok[item["athlete_id"]] else None
        rows[(item["rep_id"], item["feature_version"], item["base_version"])] = {**item, "health": health, "team_id": team_id, "updated_at": now}
    if rows:
        insert = pg_insert(MlRedeRow).values(list(rows.values()))
        # Other features or health (sleep, gym added late): the nightly correction was built on the old ones, so it goes
        # until the next training and the screen falls back to the ledger. The same row again keeps it (NaN = NaN in SQL).
        changed = or_(MlRedeRow.features.is_distinct_from(insert.excluded.features),
                      MlRedeRow.health.is_distinct_from(insert.excluded.health))
        stale = {column: case((changed, None), else_=getattr(MlRedeRow, column)) for column in OOS}
        session.execute(insert.on_conflict_do_update(
            index_elements=["rep_id", "feature_version", "base_version"],
            set_={**{column: insert.excluded[column] for column in UPSERTED}, **stale},
        ))
    return {"stored": len(rows), "skippedInvalid": len(items) - len(valid)}


def active_model_id(session: Session) -> int | None:
    return session.scalar(select(MlRedeModel.id).order_by(MlRedeModel.trained_at.desc(), MlRedeModel.id.desc()).limit(1))


def model_etag(model_id: int, team_id) -> str:
    """The club is part of it: the same model carries a different conformal factor for each club."""
    return f'W/"rede-{model_id}-{team_id}"'


def etag_matches(if_none_match: str, etag: str) -> bool:
    return etag in [item.strip() for item in (if_none_match or "").split(",")]


def conformal_factor(conformal, team_id) -> float:
    """The club's own factor if it has one, else the network's; never another club's. 1.0 when neither."""
    conformal = conformal if isinstance(conformal, dict) else {}
    teams = conformal.get("teams") if isinstance(conformal.get("teams"), dict) else {}
    for value in (teams.get(str(team_id)), conformal.get("global")):
        if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0:
            return float(value)
    return 1.0


def model_out(row, team_id) -> dict:
    model = row.model if isinstance(row.model, dict) else {}
    return {
        "modelo": row.trained_at.isoformat(),
        "featureVersion": row.feature_version,
        "baseVersion": row.base_version,
        "columns": model.get("columns"),
        "categorical": model.get("categorical"),
        "dump": model.get("dump"),
        "conformal": conformal_factor(row.conformal, team_id),
    }


def _finite(values, i: int) -> bool:
    value = values[i] if values is not None and i < len(values) else None
    return value is not None and math.isfinite(value)


def entradas_of(features, health) -> list[str]:
    """predict.ts `entradasOf` on a stored row: sleep and recovery when present, a gym only when logged."""
    out = []
    if _finite(health, SLEEP):
        out.append("sono")
    if _finite(health, RECOVERY):
        out.append("recuperacao")
    if _finite(features, GYM_TYPE) and features[GYM_TYPE] != NO_GYM:
        out.append("ginasio")
    return out


def correction_out(row) -> dict | None:
    """`entradas`: the inputs the correction saw. A re-sent row with other inputs clears its correction in the same upsert,
    so a correction present was made from the row as stored; the screen revises only with inputs it saw (spec §6.7)."""
    if row.oos_correction is None or not math.isfinite(row.oos_correction):
        return None
    return {"repId": str(row.rep_id), "correction": row.oos_correction, "porque": row.oos_porque or [],
            "entradas": entradas_of(row.features, row.health)}


def list_corrections(session: Session, payload: dict, since: str | None = None, until: str | None = None,
                     athlete_id: str | None = None) -> list[dict]:
    """`until` (inclusive) and `athleteId`: a screen asks for exactly the dates and athlete it shows, so the cap never cuts
    an old session."""
    start = _iso_day(since) or date.today() - timedelta(days=120)
    end = _iso_day(until)
    athlete = as_uuid(athlete_id, "athleteId") if athlete_id else None
    rows = session.execute(
        select(MlRedeRow.rep_id, MlRedeRow.oos_correction, MlRedeRow.oos_porque, MlRedeRow.features, MlRedeRow.health)
        .where(
            MlRedeRow.team_id == payload["team_uuid"],
            MlRedeRow.feature_version == REDE_FEATURE_VERSION,
            MlRedeRow.base_version == REDE_BASE_VERSION,
            MlRedeRow.rep_date >= start,
            *([MlRedeRow.rep_date <= end] if end else []),
            *([MlRedeRow.athlete_id == athlete] if athlete else []),
            MlRedeRow.oos_correction.is_not(None),
        )
        .order_by(MlRedeRow.rep_date.desc())
        .limit(MAX_CORRECTIONS)  # ponytail: newest first under the cap; page by date if a club ever passes it
    ).all()
    return [out for out in map(correction_out, rows) if out]
