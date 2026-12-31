"""Nightly training of the network model ("rede", spec 2026-12-07 §6.3), from ml/src/aquastats_ml/v4_b.py.

A LightGBM residual over the device's day base, trained on the rows of every club that takes part. Out of sample:
a rolling origin in 28-day blocks, each block predicted by a model of earlier days only; those corrections (and their
3 largest contributions) go back to each row, and their residuals give the conformal factor. The final model, on
every row with a target, is what the devices download. Imported only by the cron route: numpy and lightgbm stay out
of every other request's cold start.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import date

import numpy as np
from sqlalchemy import insert, text
from sqlalchemy.orm import Session

from ..core.rls import set_system_context
from .commands import _now
from .models import MlRedeModel
from .rede import COLUMNS, FEATURES, GYM, HEALTH, REDE_BASE_VERSION, REDE_FEATURE_VERSION

CATEGORICAL = ("gymType", "sex", "seasonPhase")  # REDE_CATEGORICAL

# As in v4_b.py (tuned in tune7); random_state = 0.
LGB_PARAMS = dict(
    objective="regression", n_estimators=200, learning_rate=0.025, num_leaves=15, min_child_samples=20,
    subsample=0.8, subsample_freq=1, colsample_bytree=0.5, reg_lambda=100.0,
    n_jobs=1, deterministic=True, force_row_wise=True, verbose=-1,
)
SEED = 0
MIN_TREINO = 200
PASSO_DIAS = 28
JANELA_CONFORMAL = 56
MIN_CONFORMAL = 20
QUANTIL_CONFORMAL = 0.8
PORQUE = 3
WIDTH_S = {1: 0.0, 10: 0.1, 100: 1.0}  # precision_cs → width of the time's interval, in seconds

# One model learns from every club (owner, 2026-12-31), so no club may spoil it for the others and nothing in it may
# speak of one swimmer. Measured on simulated clubs before use: docs/ml/experiments.md §6.
#
# How far one time can pull the model (log: about 10 %). 97 % of honest residuals are smaller; beyond it are mostly
# typing slips (a time without its minutes) and made-up rows. Without it, 10 000 absurd rows of one club cost the others
# 2.4 pp of error; with it, 0.03.
MAX_RESIDUAL = 0.10
# A leaf of the model the devices download stands for at least this many swimmers, none with more than this share of its
# reps: a leaf of one swimmer would tell every club's coaches how that swimmer swims under those conditions.
MIN_SWIMMERS = 3
MAX_SHARE = 0.9
# Whole years: a split at 14.35 years would tell a swimmer's birth month.
AGE = COLUMNS.index("ageYears")
# Sleep, recovery and gym, from the athlete's wellness entries: only of those who gave the separate permission for them
# to train the model of every team (users.model_health_at, or the guardian's under 13; migration 026), and only while
# one club trains it: with more, they gave no gain and one club got 0.104 pp worse, over the limit of 0.10
# (docs/ml/experiments.md §6.5).
WELLNESS = (*GYM, *range(FEATURES, FEATURES + HEALTH))
MAX_MODEL_BYTES = 3_000_000  # the model goes out whole in one response; Vercel's limit is 4.5 MB
KEEP_MODELS = 7
# What the device reads from a node (apps/web/src/lib/ml/rede/trees.ts, LgbNode). The rest of LightGBM's dump is training
# bookkeeping that changes no prediction yet describes the clubs' reps: how many reached each leaf and node (leaf_count,
# internal_count), their hessian sums and the split gains. A leaf can hold one swimmer's reps alone (audit 2026-12, F6 M6:
# 40 of 3000 leaves on the synthetic club), and the model goes to every club's coaches: its counts would tell them how
# many reps that swimmer did under those conditions. Like feature_infos (ruling 20), they stay out of what is stored.
NODE_KEYS = frozenset({"split_index", "split_feature", "threshold", "decision_type", "default_left", "missing_type",
                       "internal_value", "left_child", "right_child", "leaf_value"})
UPDATE_CHUNK = 20_000  # corrections per UPDATE (~3.5 MB of JSON)


@dataclass
class RedeData:
    rep_id: list[str]
    team_id: list[str]
    athlete_id: list[str]
    day: np.ndarray  # int (date ordinal)
    X: np.ndarray  # float32, n × 34, NaN = missing
    time_mid: np.ndarray
    base_mean: np.ndarray
    base_lo: np.ndarray
    base_hi: np.ndarray
    precision_cs: np.ndarray


@dataclass
class RedeResult:
    dump: dict  # booster.dump_model() without feature_infos
    conformal: dict  # {"global": x, "teams": {"<team_id>": x}}
    corrections: list[tuple[str, float, list[tuple[str, float]]]]  # (rep_id, correction, [(column, contribution)])
    n: int


def weights(y: np.ndarray, time_mid: np.ndarray, precision_cs: np.ndarray) -> np.ndarray:
    """w = s²/(s² + v_p): v_p the log variance of a uniform over the time's interval, s² the median y² of the exact
    reps (of all when there are none). Computed on the training rows only, so no later rep reaches a model."""
    exact = precision_cs == 1
    s2 = float(np.median(np.square(y[exact] if exact.any() else y)))
    width = np.array([WIDTH_S[int(p)] for p in precision_cs], dtype=float)
    v_p = np.square(width / np.sqrt(12) / time_mid)
    return np.where(v_p > 0, s2 / (s2 + v_p), 1.0)


def inputs(data: RedeData) -> np.ndarray:
    """What the model may learn from: whole years of age (half down, so a split at 14.5 sends 14.5 the same way here and
    on the device, which has the exact age), and no wellness once there is more than one club."""
    X = data.X.copy()
    X[:, AGE] = np.ceil(X[:, AGE] - 0.5)
    if len(set(data.team_id)) > 1:
        X[:, WELLNESS] = np.nan
    return X


def _fit(X, y, time_mid, precision_cs):
    import lightgbm as lgb

    y = np.clip(y, -MAX_RESIDUAL, MAX_RESIDUAL)
    dataset = lgb.Dataset(X, label=y, weight=weights(y, time_mid, precision_cs), feature_name=list(COLUMNS),
                          categorical_feature=[COLUMNS.index(c) for c in CATEGORICAL])
    return lgb.train({**LGB_PARAMS, "random_state": SEED}, dataset)


def slim_node(node: dict) -> dict:
    """The node with only what the device reads (NODE_KEYS), its children likewise."""
    out = {key: value for key, value in node.items() if key in NODE_KEYS}
    for side in ("left_child", "right_child"):
        if side in out:
            out[side] = slim_node(out[side])
    return out


def _enough_swimmers(reps: np.ndarray) -> bool:
    return int((reps > 0).sum()) >= MIN_SWIMMERS and reps.max() <= MAX_SHARE * reps.sum()


def _pruned(node: dict, reps: np.ndarray) -> tuple[dict, np.ndarray]:
    """The node, and the reps of each swimmer that reach it. A split with a leaf of too few swimmers becomes a leaf
    itself, with the value it has as a node; that new leaf is checked in turn by the split above."""
    if "split_feature" not in node:
        return node, reps[node.get("leaf_index", 0)]
    left, n_left = _pruned(node["left_child"], reps)
    right, n_right = _pruned(node["right_child"], reps)
    if any("split_feature" not in child and not _enough_swimmers(n) for child, n in ((left, n_left), (right, n_right))):
        return {"leaf_value": node["internal_value"]}, n_left + n_right
    return {**node, "left_child": left, "right_child": right}, n_left + n_right


def published(booster, X: np.ndarray, athlete_id: list[str], step: int = 10) -> dict:
    """The model as the devices get it: no leaf of fewer than MIN_SWIMMERS (or almost only one), and only the keys the
    device reads."""
    swimmers, code = np.unique(np.asarray(athlete_id), return_inverse=True)
    dump = booster.dump_model()
    dump.pop("feature_infos", None)  # min/max (and category lists) of every feature over every club's reps
    trees = dump["tree_info"]
    for start in range(0, len(trees), step):  # some trees at a time: the leaf of every rep in every tree is a big matrix
        leaves = booster.predict(X, pred_leaf=True, start_iteration=start, num_iteration=step).reshape(len(X), -1).astype(np.int64)
        for tree, leaf in zip(trees[start:start + step], leaves.T):
            size = max(int(tree["num_leaves"]), 1)
            reps = np.bincount(leaf * len(swimmers) + code, minlength=size * len(swimmers)).reshape(size, len(swimmers))
            tree["tree_structure"] = slim_node(_pruned(tree["tree_structure"], reps)[0])
    return dump


def _factor(residuals: np.ndarray) -> float | None:
    return float(np.quantile(residuals, QUANTIL_CONFORMAL)) if len(residuals) >= MIN_CONFORMAL else None


def train_rede(data: RedeData, today: int) -> RedeResult | None:
    day = np.asarray(data.day)
    y = np.log(data.time_mid) - np.log(data.base_mean)
    ok = np.isfinite(y)
    if ok.sum() < MIN_TREINO:
        return None
    X, tm, prec = inputs(data), np.asarray(data.time_mid), np.asarray(data.precision_cs)

    yh = np.full(len(y), np.nan)
    corrections = []
    for origin in range(int(day.min()), int(day.max()) + 1, PASSO_DIAS):
        te = np.flatnonzero((day >= origin) & (day < origin + PASSO_DIAS))
        tr = ok & (day < origin)
        if not len(te) or tr.sum() < MIN_TREINO:
            continue
        booster = _fit(X[tr], y[tr], tm[tr], prec[tr])
        yh[te] = booster.predict(X[te])
        contrib = booster.predict(X[te], pred_contrib=True)[:, :-1]  # last column: the expected value
        top = np.argsort(-np.abs(contrib), axis=1, kind="stable")[:, :PORQUE]
        for k, i in enumerate(te):
            porque = [(COLUMNS[j], round(float(contrib[k, j]), 6)) for j in top[k] if contrib[k, j] != 0]
            corrections.append((data.rep_id[i], float(yh[i]), porque))

    with np.errstate(divide="ignore", invalid="ignore"):
        hw = (np.log(data.base_mean / data.base_lo) + np.log(data.base_hi / data.base_mean)) / 2
        score = np.abs(y - yh) / hw
    window = ok & np.isfinite(yh) & (hw > 0) & (day >= today - JANELA_CONFORMAL) & (day < today)
    team = np.asarray(data.team_id, dtype=object)
    teams = {}
    for t in sorted(set(team[window])):
        factor = _factor(score[window & (team == t)])
        if factor is not None:
            teams[str(t)] = factor
    overall = _factor(score[window])

    dump = published(_fit(X[ok], y[ok], tm[ok], prec[ok]), X[ok], [a for a, keep in zip(data.athlete_id, ok) if keep])
    return RedeResult(dump=dump, conformal={"global": 1.0 if overall is None else overall, "teams": teams},
                      corrections=corrections, n=int(ok.sum()))


# ── Database (system context: the rows of every club taking part) ─────────────────────────────────────────────────

_IN_TRAINING = "t.ml_rede AND t.deleted_at IS NULL"


def load(session: Session) -> tuple[RedeData, list]:
    """The rows at the current versions of the clubs taking part, with each row's updated_at (to skip, when writing,
    a row its device re-sent while this ran: its correction was cleared and belongs to the next night). Not the reps
    marked skipped after they were timed (spec §6.3): their time and their row stay, so only the time log says so
    (the test as in queries._TIME_LOGS_JSON)."""
    rows = session.execute(text(f"""
        SELECT r.rep_id, r.team_id, r.athlete_id, r.rep_date, r.features, r.health, r.time_mid, r.base_mean, r.base_lo, r.base_hi,
               r.precision_cs, r.updated_at,
               u.model_out_at IS NOT NULL OR COALESCE(a.extra ->> 'modelOut', '') = 'true' AS objected,
               u.model_health_at IS NOT NULL
                 OR (p.status = 'granted' AND p.model_health AND p.birth_date > current_date - interval '13 years') IS TRUE AS wellness
        FROM ml_rede_rows r JOIN teams t ON t.id = r.team_id JOIN time_logs l ON l.id = r.rep_id
             JOIN athletes a ON a.id = r.athlete_id LEFT JOIN users u ON u.id = a.user_id
             LEFT JOIN parental_consents p ON p.user_id = a.user_id
        WHERE {_IN_TRAINING} AND r.feature_version = :fv AND r.base_version = :bv
          AND NOT jsonb_path_exists(l.splits, '$[*] ? (@.skipped == true)')
        ORDER BY r.rep_date, r.rep_id
    """), {"fv": REDE_FEATURE_VERSION, "bv": REDE_BASE_VERSION}).all()
    # ponytail: the whole network in memory (~2.5 KB of Python objects per row, 240k rows ≈ 0.6 GB of the function's
    # 2 GB; docs/ml/rede-limites-gratis.md); stream it into X with yield_per if the network grows past that
    no_health = [np.nan] * HEALTH
    X = np.array([list(r.features) + list(r.health if r.health is not None else no_health) for r in rows],
                 dtype=np.float32).reshape(len(rows), FEATURES + HEALTH)
    X[np.ix_([not r.wellness for r in rows], WELLNESS)] = np.nan
    column = lambda name, dtype=float: np.array([getattr(r, name) for r in rows], dtype=dtype)  # noqa: E731
    # An athlete who objected teaches the model nothing (no target), but still gets its corrections.
    time_mid = np.where(column("objected", bool), np.nan, column("time_mid"))
    data = RedeData(
        rep_id=[str(r.rep_id) for r in rows], team_id=[str(r.team_id) for r in rows], athlete_id=[str(r.athlete_id) for r in rows],
        day=np.array([r.rep_date.toordinal() for r in rows], dtype=int), X=X,
        time_mid=time_mid, base_mean=column("base_mean"), base_lo=column("base_lo"),
        base_hi=column("base_hi"), precision_cs=column("precision_cs", int),
    )
    return data, [r.updated_at for r in rows]


def run(session: Session, today: date | None = None) -> dict:
    """The cron job. Everything is written in one transaction, after the training: if anything raises, the previous
    model and every oos_* stay as they were."""
    started = time.monotonic()
    data, updated_at = load(session)
    # The read ends here: the training may outlast the 60 s idle-in-transaction limit (db.py, migration 012). A row
    # re-sent in between is skipped below by its updated_at.
    session.commit()
    result = train_rede(data, (today or _now().date()).toordinal())

    def out(trained: bool, n: int, reason: str | None = None) -> dict:
        return {"trained": trained, "n": n, "seconds": round(time.monotonic() - started, 1), **({"reason": reason} if reason else {})}

    if result is None:
        return out(False, len(data.rep_id), "Menos de 200 reps com alvo; fica o modelo anterior.")
    model = {"columns": list(COLUMNS), "categorical": list(CATEGORICAL), "dump": result.dump}
    size = len(json.dumps(model, separators=(",", ":"), allow_nan=False).encode())
    if size > MAX_MODEL_BYTES:
        return out(False, result.n, f"Modelo com {size} bytes (máximo {MAX_MODEL_BYTES}); fica o anterior.")

    set_system_context(session)  # transaction-local, and this is a new transaction
    now = _now()
    corrected = {rep: (c, [list(item) for item in porque]) for rep, c, porque in result.corrections}
    payload = []
    for rep, at in zip(data.rep_id, updated_at):
        c, p = corrected.get(rep, (None, None))
        payload.append({"rep_id": rep, "at": at.isoformat(), "c": c, "p": p})
    # Every row read gets this night's correction, or none (its block had < 200 earlier rows); only changed rows
    # are written (the same data gives the same corrections, and Neon keeps every rewrite in its history). In
    # chunks, each well inside the statement timeout.
    for i in range(0, len(payload), UPDATE_CHUNK):
        session.execute(text("""
            UPDATE ml_rede_rows r
            SET oos_correction = u.c, oos_porque = u.p, oos_at = CASE WHEN u.c IS NULL THEN NULL ELSE :now END
            FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS u(rep_id uuid, at timestamptz, c real, p jsonb)
            WHERE r.rep_id = u.rep_id AND r.feature_version = :fv AND r.base_version = :bv AND r.updated_at = u.at
              AND (r.oos_correction IS DISTINCT FROM u.c OR r.oos_porque IS DISTINCT FROM u.p)
        """), {"rows": json.dumps(payload[i:i + UPDATE_CHUNK], allow_nan=False), "now": now,
               "fv": REDE_FEATURE_VERSION, "bv": REDE_BASE_VERSION})
    # Clubs out of the training keep no correction from a night they were in.
    session.execute(text(f"""
        UPDATE ml_rede_rows r SET oos_correction = NULL, oos_porque = NULL, oos_at = NULL
        FROM teams t WHERE t.id = r.team_id AND NOT ({_IN_TRAINING}) AND r.oos_at IS NOT NULL
    """))
    session.execute(insert(MlRedeModel).values(
        trained_at=now, feature_version=REDE_FEATURE_VERSION, base_version=REDE_BASE_VERSION, n_rows=result.n,
        model=model, conformal=result.conformal,
    ))
    session.execute(text(
        "DELETE FROM ml_rede_models WHERE id NOT IN (SELECT id FROM ml_rede_models ORDER BY trained_at DESC, id DESC LIMIT :keep)"
    ), {"keep": KEEP_MODELS})
    return out(True, result.n)
