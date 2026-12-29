"""Nightly training of the network model (domain/rede_train.py) on synthetic numpy data, no database."""
from __future__ import annotations

import json

import numpy as np

from app.domain.rede_train import CATEGORICAL, COLUMNS, NODE_KEYS, RedeData, _fit, slim_node, train_rede, weights

DAY0 = 739_000  # date ordinals, as the endpoint passes them
SLEEP = COLUMNS.index("sleepDelta")
HEALTH = ("sleepDelta", "sleepPrevDelta", "recoveryDelta")


def _data(n: int = 600, days: int = 84, teams=("A", "B"), seed: int = 1, effect: float = 0.0, day=None) -> RedeData:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, len(COLUMNS))).astype(np.float32)
    X[:, [COLUMNS.index(c) for c in CATEGORICAL]] = rng.integers(0, 3, size=(n, len(CATEGORICAL)))
    X[rng.random(X.shape) < 0.05] = np.nan
    base = rng.uniform(30, 120, n)
    y = effect * np.nan_to_num(X[:, SLEEP]) + rng.normal(0, 0.005, n)
    return RedeData(
        rep_id=[f"r{i}" for i in range(n)],
        team_id=[teams[i % len(teams)] for i in range(n)],
        day=DAY0 + (np.sort(rng.integers(0, days, n)) if day is None else np.asarray(day)),
        X=X,
        time_mid=base * np.exp(y),
        base_mean=base,
        base_lo=base * 0.97,
        base_hi=base * 1.03,
        precision_cs=np.ones(n, dtype=int),
    )


def test_below_min_returns_none():
    assert train_rede(_data(n=199), DAY0 + 90) is None


def test_learns_planted_effect():
    data = _data(effect=0.02)
    result = train_rede(data, DAY0 + 90)
    assert result is not None and result.n == 600 and result.corrections
    row = {rep: i for i, rep in enumerate(data.rep_id)}
    signed = []
    for rep, _, porque in result.corrections:
        contrib = dict(porque).get("sleepDelta", 0.0)
        x = data.X[row[rep], SLEEP]
        if np.isfinite(x) and x != 0:
            signed.append(contrib * np.sign(x))
    assert np.mean(signed) > 0  # more sleep than usual → slower here, by construction
    assert sum(dict(p).get("sleepDelta") is not None for _, _, p in result.corrections) > len(result.corrections) / 2
    assert result.conformal["global"] != 1.0 and set(result.conformal["teams"]) == {"A", "B"}


def test_no_leak_in_corrections():
    data = _data()
    last = data.day >= data.day.min() + 56  # blocks start at the first day: +0, +28, +56
    before = {rep: (c, p) for rep, c, p in train_rede(data, DAY0 + 90).corrections}
    changed = _data()
    changed.time_mid = np.where(last, changed.time_mid * np.exp(np.random.default_rng(7).normal(0, 0.05, len(last))), changed.time_mid)
    after = {rep: (c, p) for rep, c, p in train_rede(changed, DAY0 + 90).corrections}
    in_last = [rep for rep, is_last in zip(data.rep_id, last) if is_last]
    assert in_last and all(rep in before for rep in in_last)
    assert after == before  # every block: no block is trained on later days


def test_imprecise_rows_weigh_less():
    rng = np.random.default_rng(3)
    y = rng.normal(0, 0.01, 400)
    time_mid = rng.uniform(25, 35, 400)
    precision = np.where(np.arange(400) % 2 == 0, 1, 100)
    w = weights(y, time_mid, precision)
    assert np.all(w[precision == 1] == 1.0)
    assert np.all((w[precision == 100] < 1.0) & (w[precision == 100] > 0.0))


def test_all_health_nan_ok():
    data = _data()
    data.X[:, [COLUMNS.index(c) for c in HEALTH]] = np.nan
    result = train_rede(data, DAY0 + 90)
    assert result is not None and result.corrections
    assert not any(name in HEALTH for _, _, porque in result.corrections for name, _ in porque)


def test_conformal_fallback():
    # 400 rows in the first block (no past, no correction), then 5 of team B and 10 of team A corrected in the window
    day = [0] * 400 + [40] * 15
    teams = ["A"] * 400 + ["B"] * 5 + ["A"] * 10
    data = _data(n=415, day=day)
    data.team_id = teams
    result = train_rede(data, DAY0 + 60)
    assert result is not None and len(result.corrections) == 15
    assert result.conformal == {"global": 1.0, "teams": {}}


def test_deterministic():
    a, b = train_rede(_data(), DAY0 + 90), train_rede(_data(), DAY0 + 90)
    assert a.dump == b.dump and a.corrections == b.corrections and a.conformal == b.conformal
    assert "feature_infos" not in a.dump  # per-feature min/max over every club's reps (ruling 20)
    assert a.dump["feature_names"] == list(COLUMNS)
    json.dumps(a.dump, allow_nan=False)  # stored as jsonb and served as JSON



def _keys(node: dict, seen: set) -> set:
    seen.update(node)
    for side in ("left_child", "right_child"):
        if side in node:
            _keys(node[side], seen)
    return seen


def test_the_stored_model_has_only_what_the_device_reads():
    """Audit 2026-12 (F6 M6): a leaf can hold a single swimmer's reps, and the model goes to every club's coaches. The
    counts per leaf and node (and hessian sums, split gains) told how many reps that swimmer did; the device reads none
    of them. Stripping them changes no prediction: every field the device reads is kept, value for value."""
    from pathlib import Path
    import re

    data = _data()
    stored = train_rede(data, DAY0 + 90).dump
    keys = set()
    for tree in stored["tree_info"]:
        _keys(tree["tree_structure"], keys)
    assert keys <= NODE_KEYS
    assert not keys & {"leaf_count", "internal_count", "leaf_weight", "internal_weight", "split_gain"}

    # The same trees, field for field, as LightGBM's full dump restricted to what the device reads.
    y = np.log(data.time_mid) - np.log(data.base_mean)
    full = _fit(data.X, y, data.time_mid, data.precision_cs).dump_model()
    assert [slim_node(t["tree_structure"]) for t in full["tree_info"]] == [t["tree_structure"] for t in stored["tree_info"]]

    # NODE_KEYS follows the device: every field of trees.ts's LgbNode is kept.
    source = (Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "ml" / "rede" / "trees.ts").read_text(encoding="utf-8")
    node_type = re.search(r"export type LgbNode = \{(.*?)\};", source, re.S).group(1)
    device = set(re.findall(r"^\s*(\w+)\?:", node_type, re.M))
    assert device and device <= NODE_KEYS, device - NODE_KEYS
