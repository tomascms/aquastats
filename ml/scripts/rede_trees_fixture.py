"""Fixture for apps/web/src/lib/ml/rede/trees.ts: a LightGBM dump and LightGBM's own predictions.

SYNTHETIC data (random, no athlete's): it only has to make LightGBM grow the same tree shapes production does.
Same recipe as apps/api/src/app/domain/rede_train.py (LGB_PARAMS, seed 0, categorical gymType/sex/seasonPhase,
feature_infos removed), with 40 trees. Local only, never in CI:  cd ml && uv run python scripts/rede_trees_fixture.py
"""

import json
from pathlib import Path

import lightgbm as lgb
import numpy as np

COLUMNS = (
    "repInSet", "plannedRestS", "restOverPredicted", "reserveDeficit",
    "f_structural", "f_form", "f_returnDeficit", "f_day", "f_session", "f_set",
    "loadBeforeKm", "weeklyKm", "consecutiveDays", "groupKm7", "groupHardFrac3",
    "afternoon", "secondSession", "gymBefore", "gymAfter", "gymType", "gymYesterday",
    "daysSinceLastRep", "ageYears", "sex", "seasonPhase", "daysToNextCompetition", "daysSinceLastRace",
    "grpPrev", "clubWeeklyKmPerAthlete28", "clubSessionsPerWeek28", "clubActiveAthletes",
    "sleepDelta", "sleepPrevDelta", "recoveryDelta",
)
CATEGORICAL = ("gymType", "sex", "seasonPhase")
LGB_PARAMS = dict(
    objective="regression", n_estimators=200, learning_rate=0.025, num_leaves=15, min_child_samples=20,
    subsample=0.8, subsample_freq=1, colsample_bytree=0.5, reg_lambda=100.0,
    n_jobs=1, deterministic=True, force_row_wise=True, verbose=-1,
)
TREES, N_TRAIN, N_TEST = 40, 800, 50
col = COLUMNS.index

rng = np.random.default_rng(0)
n, d = N_TRAIN + N_TEST, len(COLUMNS)
X = rng.normal(size=(n, d))
X[:, col("repInSet")] = rng.integers(1, 9, n)
X[:, col("consecutiveDays")] = rng.integers(0, 6, n)  # many exact zeros
for name, k in (("gymType", 4), ("sex", 2), ("seasonPhase", 5)):
    X[:, col(name)] = rng.integers(0, k, n)
NAN_FREE_TRAIN = ("repInSet", "consecutiveDays", "sex")  # LightGBM gives these missing_type None (no NaN seen in training)
for j in range(d):  # ~15 % missing, health columns ~50 %
    miss = rng.random(n) < (0.5 if j >= 31 else 0.15)
    if COLUMNS[j] in NAN_FREE_TRAIN:
        miss[:N_TRAIN] = False  # ...but the test rows keep their NaN
    X[miss, j] = np.nan
X = X.astype(np.float32)
z = lambda name: np.nan_to_num(X[:, col(name)])  # noqa: E731
y = (0.02 * z("f_form") - 0.015 * z("loadBeforeKm") + 0.01 * (z("gymType") == 2) - 0.01 * (z("seasonPhase") == 3)
     + 0.01 * z("sex") + 0.01 * z("sleepDelta") + rng.normal(scale=0.01, size=n))

# Test rows: every categorical code, NaN in numeric and categorical columns, an all-NaN row, a row of zeros.
T = X[N_TRAIN:]
for i in range(4):
    T[i, col("gymType")] = i
for i in range(2):
    T[4 + i, col("sex")] = i
for i in range(5):
    T[6 + i, col("seasonPhase")] = i
T[11, [col(c) for c in CATEGORICAL]] = np.nan
T[12, :] = np.nan
T[13, :] = 0.0
T[14, col("gymType")] = -1
T[15, col("gymType")] = 7  # a code the training never saw

w = rng.uniform(0.5, 1.0, N_TRAIN)
ds = lgb.Dataset(X[:N_TRAIN], label=y[:N_TRAIN], weight=w, feature_name=list(COLUMNS),
                 categorical_feature=[col(c) for c in CATEGORICAL])
booster = lgb.train({**LGB_PARAMS, "n_estimators": TREES, "random_state": 0}, ds)
dump = booster.dump_model()
dump.pop("feature_infos", None)
assert len(dump["tree_info"]) == TREES

num = lambda v: None if np.isnan(v) else float(v)  # noqa: E731  (float32 -> exact double; NaN -> null)
out = {
    "synthetic": True,
    "columns": list(COLUMNS),
    "categorical": list(CATEGORICAL),
    "dump": dump,
    "X": [[num(v) for v in row] for row in T],
    "predictions": [float(p) for p in booster.predict(T)],
}
path = Path(__file__).resolve().parents[2] / "apps/web/src/lib/ml/rede/trees.fixture.json"
path.write_text(json.dumps(out, separators=(",", ":"), allow_nan=False))

kinds = set()


def walk(t):
    if "split_index" in t:
        kinds.add((t["decision_type"], t["missing_type"], t["default_left"]))
        walk(t["left_child"])
        walk(t["right_child"])


for t in dump["tree_info"]:
    walk(t["tree_structure"])
assert any(k[1] == "None" for k in kinds), "no missing_type None split grown"
print(path,path.stat().st_size, "bytes; kinds:", sorted(kinds))
