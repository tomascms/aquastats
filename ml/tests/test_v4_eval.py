import json

import numpy as np
import pandas as pd

from aquastats_ml import v4_eval as ev
from aquastats_ml.g7_formato import CELL_ORDER

REF, T = "v3.0", "v4.0"


def club_frame(delta=-0.5, bad_cell=None, bad_delta=0.3, cov=0.8, seeds_per_cell=2, n=40):
    """Frame sintético: ape_teste = ape_ref + delta (com jitter por data), `cov` fração de reps cobertas."""
    rows = []
    for ci, c in enumerate(CELL_ORDER):
        for s in range(seeds_per_cell):
            seed = 1000 + ci * 10 + s
            for i in range(n):
                y = 100.0
                ref_ape = 10.0 + (i % 5)  # %
                d = (bad_delta if c == bad_cell else delta) + 0.1 * np.sin(i)
                hit = (i / n) < cov
                rows.append({"id": i, "seed": seed, "cell": c, "horizon": "dia", "timeS": y,
                             "data": pd.Timestamp("2025-09-01") + pd.Timedelta(days=i * 3),
                             f"{REF}_mean": y + ref_ape, f"{T}_mean": y + ref_ape + d,
                             f"{T}_lo": y - 5 if hit else y + 50, f"{T}_hi": y + 5 if hit else y + 60})
    return pd.DataFrame(rows)


def test_cluster_is_club():
    f = club_frame(seeds_per_cell=1)
    assert ev.pair(f, T, REF)["cluster"].nunique() == f["seed"].nunique() == len(CELL_ORDER)


def test_clear_win():
    r = ev.criteria(club_frame(), T, leaks=0)
    out = ev.decide({T: r})[T]
    assert out["ganho"] is True, out["reasons"]


def test_one_cell_fails():
    c = CELL_ORDER[5]
    r = ev.criteria(club_frame(bad_cell=c), T, leaks=0)
    out = ev.decide({T: r})[T]
    assert out["ganho"] is False
    assert any(str(c) in why for why in out["reasons"])


def test_coverage_bound():
    assert not ev.criteria(club_frame(cov=0.75), T, leaks=0)["c4"]  # 30/40 = 0,75
    assert not ev.criteria(club_frame(cov=0.76, n=100), T, leaks=0)["c4"]
    assert ev.criteria(club_frame(cov=0.77, n=100), T, leaks=0)["c4"]


def test_leak_fails(tmp_path):
    m = {"perSeed": [{"seed": 1, "preditores": {"v4.0": {"fugasTempo": 0, "fugasAtletas": {"rep": 1, "dia": 0}}}},
                     {"seed": 2, "preditores": {"v4.0": {"fugasTempo": 0, "fugasAtletas": {"rep": 0, "dia": 0}}}}]}
    (tmp_path / "manifest_1-2.json").write_text(json.dumps(m), encoding="utf-8")
    leaks = ev.leaks_from_manifests(tmp_path, [1, 2], "v4.0")
    assert leaks == 1
    r = ev.criteria(club_frame(), T, leaks=leaks)
    assert not r["c0"] and not ev.decide({T: r})[T]["ganho"]


def _res(p, stat=-2.0):
    return {"c0": True, "c1": True, "c3": True, "c4": True, "leaks": 0, "falhadas": [], "dm": {"stat": stat, "p": p}}


def test_holm_two():
    d = ev.decide({"a": _res(0.02), "b": _res(0.03)})
    assert d["a"]["criteria"]["c2"] and d["b"]["criteria"]["c2"]
    d = ev.decide({"a": _res(0.02), "b": _res(0.06)})
    assert d["a"]["criteria"]["c2"] and not d["b"]["criteria"]["c2"]


def test_holm_single():
    assert ev.decide({"a": _res(0.04)})["a"]["criteria"]["c2"]


def test_load_club_fallback_vazio(tmp_path):
    n = 3
    reps = pd.DataFrame({"id": range(n), "data": ["2025-09-01", "2025-09-01", "2025-09-02"], "atleta": "a", "sexo": "M",
                         "escalão": "x", "grupo": "g", "distância": 100, "estilo": "livres", "piscina": 25,
                         "intensidade": "z", "timeS": 70.0, "plausible": True})
    rows = [{"rep": i, "preditor": p, "horizonte": "dia", "mean": 70.0, "lo": 60.0, "hi": 80.0, "sd": 5.0, "df": 5.0}
            for i in range(n) for p in ("v3.0", "v4.0")]
    reps.to_csv(tmp_path / "7_reps.csv", index=False, encoding="utf-8")
    pd.DataFrame(rows).to_csv(tmp_path / "7_pred.csv", index=False, encoding="utf-8")
    pd.DataFrame({"rep": range(n), "horizonte": "dia", "mean": 71.0, "lo": 61.0, "hi": 81.0}).to_csv(
        tmp_path / "7_predB.csv", index=False, encoding="utf-8")
    pd.DataFrame([{"seed": 7, "filosofia": CELL_ORDER[0][0], "tamanho": CELL_ORDER[0][1], "densidade": CELL_ORDER[0][2]}]).to_csv(
        tmp_path / "cells.csv", index=False, encoding="utf-8")
    f = ev.load_club(tmp_path, 7, "dia", ["v3.0", "v4.0", ev.B])
    assert len(f) == n and f["cell"].iloc[0] == CELL_ORDER[0]
    assert {"v3.0_mean", "v4.0_lo", "B_hi"} <= set(f.columns)
