"""Nightly training of the network model (domain/rede_train.py) on synthetic numpy data, no database."""
from __future__ import annotations

import json

import numpy as np

from app.domain.rede_train import (
    AGE, CATEGORICAL, COLUMNS, MAX_RESIDUAL, MAX_SHARE, MIN_SWIMMERS, NODE_KEYS, WELLNESS, RedeData, _fit, _pruned, inputs, train_rede, weights,
)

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
        athlete_id=[f"{teams[i % len(teams)]}{rng.integers(0, 8)}" for i in range(n)],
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
    data = _data(effect=0.02, teams=("A",))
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
    assert result.conformal["global"] != 1.0 and set(result.conformal["teams"]) == {"A"}
    assert set(train_rede(_data(), DAY0 + 90).conformal["teams"]) == {"A", "B"}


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



def _nodes(node: dict):
    yield node
    for side in ("left_child", "right_child"):
        if side in node:
            yield from _nodes(node[side])


def _splits(dump: dict) -> list[tuple[str, object]]:
    return [(COLUMNS[n["split_feature"]], n["threshold"]) for t in dump["tree_info"] for n in _nodes(t["tree_structure"]) if "split_feature" in n]


def test_what_one_team_shows_about_sleep_helps_the_others():
    """One model for every team: club A shows the effect of sleep, club B has only a few reps, and its corrections
    already follow it. `load` leaves out the wellness of who did not allow it (tests/postgres/test_model_consent.py)."""
    data = _data(n=1200, effect=0.02)
    b = np.array(data.team_id) == "B"
    data.time_mid = np.where(b, np.nan, data.time_mid)  # nothing of B's own to learn from
    row = {rep: i for i, rep in enumerate(data.rep_id)}
    pairs = [(c, data.X[row[rep], SLEEP]) for rep, c, _ in train_rede(data, DAY0 + 90).corrections if b[row[rep]]]
    c, x = np.array([p for p in pairs if np.isfinite(p[1])]).T
    assert np.corrcoef(c, x)[0, 1] > 0.5
    assert {COLUMNS[i] for i in WELLNESS} == {"sleepDelta", "sleepPrevDelta", "recoveryDelta", "gymBefore", "gymAfter", "gymType", "gymYesterday"}


def _worst_correction(residual: float | None) -> float:
    """The largest correction for club A's reps when club B, half of the rows, sends every time off by `residual`."""
    data = _data(n=1200)
    bad = np.array(data.team_id) == "B"
    if residual is not None:
        data.time_mid = np.where(bad, data.base_mean * np.exp(residual), data.time_mid)
    result = train_rede(data, DAY0 + 90)
    return max(abs(c) for rep, c, _ in result.corrections if data.team_id[data.rep_id.index(rep)] == "A")


def test_one_clubs_absurd_times_pull_the_others_no_more_than_plausible_ones():
    """Audit 2026-12, A-07: times 2.7× the expected (y = +1) weigh as the largest plausible residual, and no more."""
    absurd, largest = _worst_correction(1.0), _worst_correction(MAX_RESIDUAL)
    assert absurd == largest < MAX_RESIDUAL
    assert _worst_correction(None) < absurd  # and there is something to limit


def test_no_leaf_of_the_published_model_speaks_of_one_swimmer():
    """Audit 2026-12, A-14 (F6 M6): each rep walked down the published trees, as the device does; every leaf reached is
    reached by enough swimmers."""
    data = _data(n=500, teams=("A",))
    lone = np.array([i % 5 == 0 for i in range(500)])  # one swimmer with reps no one else has
    data.X[lone, COLUMNS.index("weeklyKm")] = 9 + np.arange(lone.sum()) / 100
    data.time_mid = np.where(lone, data.base_mean * 1.1, data.time_mid)
    data.athlete_id = ["sozinha" if one else a for one, a in zip(lone, data.athlete_id)]
    dump, X = train_rede(data, DAY0 + 90).dump, inputs(data)

    def leaf_of(node: dict, x) -> int:
        while "split_feature" in node:
            v = x[node["split_feature"]]
            if node["decision_type"] == "==":
                left = np.isfinite(v) and str(int(v)) in str(node["threshold"]).split("||")
            elif np.isnan(v):
                left = node["default_left"] if node["missing_type"] == "NaN" else 0 <= node["threshold"]
            else:
                left = v <= node["threshold"]
            node = node["left_child" if left else "right_child"]
        return id(node)

    kept = 0
    for tree in dump["tree_info"]:
        root = tree["tree_structure"]
        reached: dict[int, list[str]] = {}
        for x, athlete in zip(X, data.athlete_id):
            reached.setdefault(leaf_of(root, x), []).append(athlete)
        kept += len(reached) > 1
        if "split_feature" not in root:
            continue
        for athletes in reached.values():
            most = max(athletes.count(a) for a in set(athletes))
            assert len(set(athletes)) >= MIN_SWIMMERS and most <= MAX_SHARE * len(athletes)
    assert kept > 20  # the model still says something


def test_a_leaf_of_too_few_swimmers_gives_way_to_its_split():
    def split(value, left, right):
        return {"split_feature": 0, "threshold": 0, "internal_value": value, "left_child": left, "right_child": right}

    tree = split(0.5, split(0.2, {"leaf_index": 0, "leaf_value": 1.0}, {"leaf_index": 1, "leaf_value": 2.0}), {"leaf_index": 2, "leaf_value": 3.0})
    many, two = [10, 10, 10, 10], [10, 10, 0, 0]
    assert _pruned(tree, np.array([many, many, many]))[0] == tree
    kept, reps = _pruned(tree, np.array([many, two, many]))
    assert kept == split(0.5, {"leaf_value": 0.2}, {"leaf_index": 2, "leaf_value": 3.0}) and reps.tolist() == [30, 30, 20, 20]
    # Neither half has enough, nor their split: up to the root, which keeps its own value.
    assert _pruned(tree, np.array([two, two, [0, 0, 0, 5]]))[0] == {"leaf_value": 0.5}
    # Many swimmers, but almost only one.
    assert _pruned(tree, np.array([many, [100, 1, 1, 1], many]))[0]["left_child"] == {"leaf_value": 0.2}


def test_ages_are_split_on_whole_years_that_the_exact_age_follows():
    """A split at 14.35 years told a swimmer's birth month. The device compares the exact age (`ageYears`, not rounded)
    with the threshold: it must go the way the rounded one went in the training."""
    data = _data(n=800, teams=("A",))
    rng = np.random.default_rng(5)
    data.X[:, AGE] = rng.uniform(11, 19, 800).astype(np.float32)
    data.X[:20, AGE] = 14.5
    data.time_mid = data.base_mean * np.exp(0.02 * (data.X[:, AGE] > 14.7) + rng.normal(0, 0.002, 800))
    cuts = {threshold for name, threshold in _splits(train_rede(data, DAY0 + 90).dump) if name == "ageYears"}
    assert cuts and all(abs(cut % 1 - 0.5) < 1e-6 for cut in cuts), cuts
    exact, whole = data.X[:, AGE], inputs(data)[:, AGE]
    assert all(((exact <= cut) == (whole <= cut)).all() for cut in cuts)


def _keys(node: dict, seen: set) -> set:
    seen.update(node)
    for side in ("left_child", "right_child"):
        if side in node:
            _keys(node[side], seen)
    return seen


def test_the_stored_model_has_only_what_the_device_reads():
    """Audit 2026-12 (F6 M6): the model goes to every club's coaches. The counts per leaf and node (and hessian sums,
    split gains) told how many reps a group of swimmers did; the device reads none of them. Where no leaf had to give way,
    stripping them changes no prediction: every field the device reads is kept, value for value."""
    from pathlib import Path
    import re

    data = _data()
    data.athlete_id = [f"{i % 60}" for i in range(600)]  # swimmers spread evenly: nothing to prune
    stored = train_rede(data, DAY0 + 90).dump
    keys = set()
    for tree in stored["tree_info"]:
        _keys(tree["tree_structure"], keys)
    assert keys <= NODE_KEYS
    assert not keys & {"leaf_count", "internal_count", "leaf_weight", "internal_weight", "split_gain"}

    # The same trees, field for field, as LightGBM's full dump restricted to what the device reads.
    y = np.log(data.time_mid) - np.log(data.base_mean)
    full = _fit(inputs(data), y, data.time_mid, data.precision_cs).dump_model()

    def same(kept: dict, node: dict) -> bool:
        if "split_feature" not in kept:
            return kept["leaf_value"] == node.get("leaf_value", node.get("internal_value"))
        return all(kept[k] == node[k] for k in kept if k not in ("left_child", "right_child")) and same(kept["left_child"], node["left_child"]) and same(kept["right_child"], node["right_child"])

    assert all(same(k["tree_structure"], f["tree_structure"]) for k, f in zip(stored["tree_info"], full["tree_info"]))

    # NODE_KEYS follows the device: every field of trees.ts's LgbNode is kept.
    source = (Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "ml" / "rede" / "trees.ts").read_text(encoding="utf-8")
    node_type = re.search(r"export type LgbNode = \{(.*?)\};", source, re.S).group(1)
    device = set(re.findall(r"^\s*(\w+)\?:", node_type, re.M))
    assert device and device <= NODE_KEYS, device - NODE_KEYS
