import json

import numpy as np
import pytest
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


def _manifest(seed, tempo=0, rep=0, dia=0):
    return {"seed": seed, "preditores": {"v4.0": {"fugasTempo": tempo, "fugasAtletas": {"rep": rep, "dia": dia}}}}


@pytest.mark.parametrize("termo", ["tempo", "rep", "dia"])
def test_leak_fails(tmp_path, termo):
    """Cada um dos 3 termos, sozinho, faz (0) falhar."""
    m = {"perSeed": [_manifest(1, **{termo: 1}), _manifest(2)]}
    (tmp_path / "manifest_1-2.json").write_text(json.dumps(m), encoding="utf-8")
    leaks = ev.leaks_from_manifests(tmp_path, [1, 2], "v4.0")
    assert leaks == 1
    r = ev.criteria(club_frame(), T, leaks=leaks)
    assert not r["c0"] and not ev.decide({T: r})[T]["ganho"]


def test_leaks_semente_em_dois_manifests(tmp_path):
    for nome in ("manifest_1-2.json", "manifest_2-3.json"):  # semente 2 repetida, mesmos valores
        (tmp_path / nome).write_text(json.dumps({"perSeed": [_manifest(2)]}), encoding="utf-8")
    with pytest.raises(ValueError):
        ev.leaks_from_manifests(tmp_path, [2], "v4.0")


def _res(p, stat=-2.0):
    return {"c0": True, "c1": True, "c3": True, "c4": True, "leaks": 0, "falhadas": [], "dm": {"stat": stat, "p": p}}


def test_holm_two():
    d = ev.decide({"a": _res(0.02), "b": _res(0.03)})
    assert d["a"]["criteria"]["c2"] and d["b"]["criteria"]["c2"]
    d = ev.decide({"a": _res(0.02), "b": _res(0.06)})
    assert d["a"]["criteria"]["c2"] and not d["b"]["criteria"]["c2"]
    d = ev.decide({"a": _res(0.03), "b": _res(0.04)})  # brutos < 0,05, mas Holm dá 0,06 aos dois
    assert not d["a"]["criteria"]["c2"] and not d["b"]["criteria"]["c2"]


def test_holm_single():
    assert ev.decide({"a": _res(0.04)})["a"]["criteria"]["c2"]


def _write_club(d, seed, cell):
    """6 reps: ids 0, 1 no 1.º dia da equipa (sem passado), as outras em semanas distintas. v4.0 sem previsão nas
    reps 0 e 1 (fallback vazio); v3.0 e B com previsão. predB baralhado em relação às reps."""
    dias = ["2025-09-01", "2025-09-01", "2025-09-08", "2025-09-15", "2025-09-22", "2025-09-29"]
    reps = pd.DataFrame({"id": range(6), "data": dias, "atleta": "a", "sexo": "M", "escalão": "x", "grupo": "g",
                         "distância": 100, "estilo": "livres", "piscina": 25, "intensidade": "z",
                         "timeS": 70.0 + np.arange(6), "plausible": True})
    pred = [{"rep": i, "preditor": p, "horizonte": "dia", "mean": base + i if not (p == "v4.0" and i < 2) else np.nan,
             "lo": 60.0, "hi": 80.0} for i in range(6) for p, base in (("v3.0", 70.0), ("v4.0", 71.0))]
    pb = pd.DataFrame({"rep": range(6), "horizonte": "dia", "mean": 100.0 + np.arange(6), "lo": 90.0, "hi": 110.0})
    reps.to_csv(d / f"{seed}_reps.csv", index=False, encoding="utf-8")
    pd.DataFrame(pred).to_csv(d / f"{seed}_pred.csv", index=False, encoding="utf-8")
    pb.sample(frac=1, random_state=1).to_csv(d / f"{seed}_predB.csv", index=False, encoding="utf-8")
    return {"seed": seed, "filosofia": cell[0], "tamanho": cell[1], "densidade": cell[2]}


def test_load_club_fallback_vazio(tmp_path):
    c = _write_club(tmp_path, 7, CELL_ORDER[0])
    pd.DataFrame([c]).to_csv(tmp_path / "cells.csv", index=False, encoding="utf-8")
    f = ev.load_club(tmp_path, 7, "dia", ["v3.0", "v4.0", ev.B]).set_index("id")
    assert len(f) == 6 and list(f["cell"].unique()) == [CELL_ORDER[0]]
    assert f["vazia"].tolist() == [True, True, False, False, False, False]
    assert f.loc[[0, 1], ["v3.0_mean", "v4.0_mean", "B_mean"]].isna().all().all()  # vazia: médias NaN em todos
    assert f.loc[2:, "B_mean"].tolist() == [102.0, 103.0, 104.0, 105.0]  # alinhado por id apesar do baralhado
    assert f.loc[2:, "v3.0_mean"].tolist() == [72.0, 73.0, 74.0, 75.0]
    assert ev.pair(f.reset_index(), "v4.0", "v3.0").shape[0] == 4  # vazias fora do par


def test_vazias_somam_no_concat(tmp_path):
    cs = [_write_club(tmp_path, s, CELL_ORDER[0]) for s in (7, 8)]
    pd.DataFrame(cs).to_csv(tmp_path / "cells.csv", index=False, encoding="utf-8")
    f = pd.concat([ev.load_club(tmp_path, s, "dia", ["v3.0", "v4.0"]) for s in (7, 8)], ignore_index=True)
    r = ev.criteria(f, "v4.0", leaks=0)
    assert r["vazias"] == 4 and r["vaziasPorCelula"][CELL_ORDER[0]] == 4 and r["n"] == 8
