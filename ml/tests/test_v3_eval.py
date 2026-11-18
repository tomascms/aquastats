from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from aquastats_ml import h1, v3_eval
from aquastats_ml.v3_eval import CELLS, V1, decide, evaluate, reference_metrics, select_reference


def hist(atleta: str, por_dia: dict[int, int]) -> pd.DataFrame:
    """Reps cronometradas feitas à mão: {dia desde 2025-09-01: nº de reps}."""
    return pd.DataFrame([{"atleta": atleta, "data": date(2025, 9, 1) + timedelta(d), "dia": d}
                         for d, n in por_dia.items() for _ in range(n)])


def test_cells_boundaries():
    reps = pd.concat([hist("a", {0: 1, 13: 1, 14: 1}),          # 13/14 d desde a 1.ª rep
                      hist("b", {0: 399, 28: 1}),                 # 399 reps nos 28 d anteriores
                      hist("c", {0: 400, 28: 2, 29: 1}),          # 400; no dia 29 o dia 0 já saiu da janela
                      hist("d", {0: 999, 28: 1}), hist("e", {0: 1000, 28: 1})], ignore_index=True)
    g = reps.assign(cell=v3_eval.cells(reps)).groupby(["atleta", "dia"])["cell"]
    assert (g.nunique() == 1).all()  # reps do mesmo dia têm o mesmo historial
    got = g.first()
    assert got[("a", 0)] == got[("a", 13)] == "arranque"
    assert got[("a", 14)] == "esparso"  # 2 reps antes, nenhuma do próprio dia
    assert got[("b", 28)] == "esparso" and got[("c", 28)] == "tipico"  # as 2 reps do dia 28 não contam uma para a outra
    assert got[("c", 29)] == "esparso"  # janela 1–28: só as 2 do dia 28
    assert got[("d", 28)] == "tipico" and got[("e", 28)] == "denso"


def test_frame_joins_ts_export_with_fallback():
    fix = Path(__file__).parent / "fixtures"
    df = pd.read_csv(fix / "arranque_7001_reps.csv")
    pred = pd.read_csv(fix / "arranque_7001_pred.csv")
    f = v3_eval.frame(df, {V1: h1.v1_pred(pred, df, "dia")}, v3_eval.cells(df).set_axis(df["id"]), seed=7001)
    assert len(f) == len(df) and set(f["cell"]) == {"arranque"} and (f["horizon"] == "dia").all()
    assert {"mean", "q10", "q90", "lo", "hi", "link", "tdf"} <= set(f.columns)


def synthetic(cand_err: float = 0.01, v1_err: float = 0.04, cand_w: float = 5.0, miss: dict | None = None, same: bool = False) -> pd.DataFrame:
    """Frame no formato de `v3_eval.frame`: 4 células × 40 atletas × 100 reps (40 semanas), y = 100 s; erros uniformes
    limitados (cobertura determinística). `miss`: {célula: fração de reps em que o intervalo do candidato falha y}."""
    rng = np.random.default_rng(1)
    rows = []
    for c in CELLS:
        for a in range(40):
            n = 100
            d = [date(2025, 9, 1) + timedelta(int(x)) for x in rng.integers(0, 280, n)]
            rows.append(pd.DataFrame({"id": [f"{c}-{a}-{i}" for i in range(n)], "data": d, "atleta": f"a{a}", "timeS": 100.0, "cell": c,
                                      "e1": rng.uniform(-v1_err, v1_err, n), "e2": rng.uniform(-cand_err, cand_err, n)}))
    base = pd.concat(rows, ignore_index=True).assign(seed=5001, horizon="dia", link=0)
    out = []
    for name, e, w in ((V1, "e1", 20.0), ("cand", "e1" if same else "e2", 20.0 if same else cand_w)):
        m = base.assign(model=name, mean=100 * (1 + base[e]))
        m["lo"], m["hi"] = m["mean"] - w, m["mean"] + w
        for c, share in (miss or {}).items():
            if name == "cand":
                idx = m.index[m["cell"] == c][: int(round(share * (m["cell"] == c).sum()))]
                m.loc[idx, ["lo", "hi"]] = 101.0 + w, 101.0 + 3 * w  # intervalo acima de y
        m["q10"], m["q50"], m["q90"] = m["lo"], m["mean"], m["hi"]
        out.append(m.drop(columns=["e1", "e2"]))
    return pd.concat(out, ignore_index=True)


def test_candidate_equal_to_reference_has_no_gain():
    r = decide(evaluate(synthetic(same=True), "cand", V1), leak=0)
    assert not r["ganho"]
    assert not r["criteria"]["ab"]["ok"] and not r["criteria"]["c"]["ok"]
    assert r["criteria"]["guarda"]["ok"]  # mesma cobertura: a guarda não é o motivo


def test_clearly_better_in_all_cells_has_gain():
    ev = evaluate(synthetic(), "cand", V1)
    r = decide(ev, leak=0)
    assert r["ganho"], r["reasons"]
    assert r["criteria"]["ab"]["cells"] == list(CELLS) and ev["dm"]["p"] < 0.05 / 8
    assert all(ev["cells"][c]["n"] == 4000 and ev["cells"][c]["clusters"] == 40 for c in CELLS)
    assert not decide(ev, leak=1)["ganho"] and not decide(ev, leak=None)["ganho"]  # (g)


def test_coverage_3pp_lower_in_two_cells_fails_guard():
    ev = evaluate(synthetic(miss={"arranque": 0.03, "denso": 0.03}), "cand", V1)
    assert abs(ev["cells"]["arranque"]["cob_test"] - 0.97) < 1e-12 and ev["cells"]["arranque"]["cob_ref"] == 1.0
    r = decide(ev, leak=0)
    g = r["criteria"]["guarda"]
    assert not r["ganho"] and not g["ok"]
    assert g["acumulado"] == ["esparso", "tipico"]  # −3,0 pp < −2,0 pp vs acumulado
    assert g["v1"] == list(CELLS)  # −3,0 pp vs v1.0.1 ainda cumpre (fronteira inclusiva)
    assert r["criteria"]["ab"]["ok"] and r["criteria"]["c"]["ok"]  # só a guarda falha


def test_select_reference_rule_and_tie():
    """Adenda A1: menor MAPE do v1 no dia; `zona-dn` a menos de 0,01 pp da melhor fica (empate)."""
    m = {"zona-dn": 4.93, "zona": 4.95, "max-dn": 4.74, "max": 4.78}
    assert select_reference(m) == "max-dn"
    assert select_reference({**m, "zona-dn": 4.749}) == "zona-dn"  # 0,009 pp: empate
    assert select_reference({**m, "zona-dn": 4.751}) == "max-dn"  # 0,011 pp: sem empate
    assert select_reference({**m, "zona": 4.70, "zona-dn": 4.709}) == "zona-dn"  # empate também contra outra melhor
    assert select_reference({**m, "zona-dn": 4.70}) == "zona-dn"
    with pytest.raises(ValueError):
        select_reference({k: v for k, v in m.items() if k != "max"})


def test_reference_metrics_counts_fallback_error_and_uncovered():
    f = pd.DataFrame({"timeS": [100.0] * 4, "mean": [101.0, 98.0, 110.0, np.nan], "lo": [95.0, 99.0, np.nan, np.nan],
                      "hi": [105.0, 101.0, np.nan, np.nan], "link": [0, 0, 1, -1]})
    r = reference_metrics(f)
    assert r["MAPE"] == pytest.approx((1 + 2 + 10) / 3)  # fallback com o seu erro; vazio fora
    assert (r["n"], r["fallback"], r["vazio"], r["cob80"]) == (4, 1, 1, 0.5)  # fallback e vazio = não cobertos
