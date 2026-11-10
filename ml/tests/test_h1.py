import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from aquastats_ml import benchmark
from aquastats_ml.h1 import BASELINES, CELLS, decide, v1_leaks

FIX = Path(__file__).parent / "fixtures"


def cell(dmape=-0.5, lo=-0.8, hi=-0.2, dcrps_hi=-0.1):
    return {"dmape": dmape, "lo": lo, "hi": hi, "dcrps_hi": dcrps_hi}


def pairs(**over):
    """v1 claramente melhor que as 3 baselines em todas as células; `over[b]` muda a comparação b."""
    out = {b: {"cells": {c: cell() for c in CELLS}, "dm": {"stat": -4.0, "p": 0.001}} for b in BASELINES}
    for b, change in over.items():
        out[b] = {**out[b], **change}
    return out


def test_accepts_clear_superiority():
    r = decide(pairs(), leak=0)
    assert r["decision"] == "aceite"
    assert all(c["ok"] for b in BASELINES for c in r["criteria"][b].values())


def test_rejects_when_one_baseline_wins_two_cells():
    cells = {c: cell() for c in CELLS} | {"arranque": cell(0.3, 0.1, 0.5), "esparso": cell(0.1, -0.1, 0.3)}
    r = decide(pairs(ridge={"cells": cells}), leak=0)
    assert r["decision"] == "rejeitada"
    assert not r["criteria"]["ridge"]["ab"]["ok"] and r["criteria"]["devia_fazer"]["ab"]["ok"]
    assert "ridge" in " ".join(r["reasons"])


def test_a_and_b_must_hold_in_the_same_cells():
    # (a) falha em arranque, (b) falha em esparso: cada uma passa em 3/4 mas juntas só em 2/4
    cells = {c: cell() for c in CELLS} | {"arranque": cell(-0.5, -0.9, 0.01), "esparso": cell(-0.04, -0.06, -0.01)}
    assert not decide(pairs(media_movel_5={"cells": cells}), leak=0)["criteria"]["media_movel_5"]["ab"]["ok"]


def test_tie_is_not_superiority():
    """Empate (desempenho igual ao da baseline) e fronteiras exatas: IC que toca 0, p = 0,05 e ΔCRPS = +0,05 falham."""
    tie = {c: cell(0.0, -0.3, 0.3, 0.0) for c in CELLS}
    assert decide(pairs(ridge={"cells": tie, "dm": {"stat": 0.0, "p": 1.0}}), leak=0)["decision"] == "rejeitada"
    edge = {c: cell(-0.05, -0.2, 0.0) for c in CELLS}  # (b) ≤ −0,05 passa; (a) hi < 0 estrito falha
    assert not decide(pairs(ridge={"cells": edge}), leak=0)["criteria"]["ridge"]["ab"]["ok"]
    edge_b = {c: cell(-0.05, -0.2, -1e-9) for c in CELLS}
    assert decide(pairs(ridge={"cells": edge_b}), leak=0)["criteria"]["ridge"]["ab"]["ok"]
    crps = {c: cell(dcrps_hi=0.05) for c in CELLS}
    assert not decide(pairs(ridge={"cells": crps}), leak=0)["criteria"]["ridge"]["d"]["ok"]


def test_dm_needs_holm_and_favourable_sign():
    # p cru 0,02 em duas baselines: Holm (3 testes) dá 0,06 / 0,04 -> uma falha só por Holm
    r = decide(pairs(ridge={"dm": {"stat": -2.5, "p": 0.02}}, devia_fazer={"dm": {"stat": -2.5, "p": 0.02}}), leak=0)
    assert r["criteria"]["ridge"]["c"]["pHolm"] == pytest.approx(0.04)
    assert r["criteria"]["media_movel_5"]["c"]["pHolm"] == pytest.approx(0.003)
    r = decide(pairs(ridge={"dm": {"stat": -2.5, "p": 0.03}}, devia_fazer={"dm": {"stat": -2.5, "p": 0.03}}), leak=0)
    assert r["criteria"]["ridge"]["c"]["pHolm"] == pytest.approx(0.06)  # p cru 0,03 < 0,05 mas 0,03 × 2 = 0,06
    assert not r["criteria"]["ridge"]["c"]["ok"] and r["decision"] == "rejeitada"
    r = decide(pairs(ridge={"dm": {"stat": 4.0, "p": 0.001}}), leak=0)  # significativo mas a favor da baseline
    assert not r["criteria"]["ridge"]["c"]["ok"]


def test_leak_or_unverified_leak_rejects():
    assert decide(pairs(), leak=1)["decision"] == "rejeitada"
    r = decide(pairs(), leak=None)
    assert r["decision"] == "rejeitada" and "não verificada" in r["g"]["reason"]
    assert v1_leaks({}, ["arranque"], [7001]) is None  # exportação sem registo de fuga do v1
    rec = [{"cell": "arranque", "seed": 7001, "preditor": "v1.0.1", "horizonte": h, "violations": 0} for h in ("dia", "próxima rep")]
    assert v1_leaks({"causality": rec}, ["arranque"], [7001]) == 0
    assert v1_leaks({"causality": rec[:1]}, ["arranque"], [7001]) is None


def test_fewer_than_four_cells_cannot_pass():
    p = pairs()
    for b in BASELINES:
        p[b]["cells"] = {"arranque": cell(), "tipico": cell()}
    assert decide(p, leak=0)["decision"] == "rejeitada"


def fake_export(d: Path) -> None:
    """Exportação sintética mínima (4 células, semente 7001) com um v1 quase perfeito e fuga do v1 registada."""
    from scipy import stats
    from test_baselines import make_df

    from aquastats_ml.data import datasheet_sha
    d.mkdir()
    rng = np.random.default_rng(0)
    for c in CELLS:
        reps = make_df(n_days=40, seed=CELLS.index(c))
        reps = reps[reps.plausible].reset_index(drop=True)  # o exportador só traz reps plausíveis
        reps.assign(verdade=reps.timeS, capacidade=reps.timeS).to_csv(d / f"{c}_7001_reps.csv", index=False)
        mean = reps.timeS * rng.uniform(0.995, 1.005, len(reps))
        sd, w = mean * 0.004, stats.t.ppf(0.9, 4) * mean * 0.004
        pd.concat([pd.DataFrame({"rep": reps.id, "preditor": "v1.0.1", "horizonte": h, "mean": mean, "lo": mean - w,
                                 "hi": mean + w, "sd": sd, "df": 4, "factors": ""}) for h in ("próxima rep", "dia")]
                  ).to_csv(d / f"{c}_7001_pred.csv", index=False)
    leaks = [{"cell": c, "seed": 7001, "preditor": "v1.0.1", "horizonte": h, "violations": 0} for c in CELLS for h in ("próxima rep", "dia")]
    (d / "manifest.json").write_text(json.dumps({"generator": "5.0", "generatorSha256": datasheet_sha(), "seeds": [7001],
                                                 "cells": list(CELLS), "causality": leaks}), encoding="utf-8")


def test_benchmark_h1_end_to_end_writes_files_and_ok_line(tmp_path):
    runs = tmp_path / "runs.jsonl"
    fake_export(tmp_path / "exp")
    benchmark.main(["--seeds", "7001", "--experiment", "H1", "--save", "h1-smoke"], runs, tmp_path, tmp_path / "exp")
    res = json.loads((tmp_path / "h1-smoke.json").read_text(encoding="utf-8"))
    assert set(res["pairs"]) == set(BASELINES) and res["leak"] == {**res["leak"], "v1": 0, "baselines": 0}
    for b in BASELINES:  # o v1 sintético erra ~0,25 %: ΔMAPE < 0 em todas as células, 1.º dia sem passado contado
        assert all(x["dmape"] < -0.5 and x["lo"] <= x["dmape"] <= x["hi"] for x in res["pairs"][b]["cells"].values())
        # dia 1: 3 atletas × 4 reps, sem passado; "devia fazer" exportado cobre 3 de cada 4 (r = 0 sem valor)
        assert res["pairs"][b]["fallbackVazio"]["arranque"]["removidas"] == (3 if b == "devia_fazer" else 12)
    assert res["decision"]["g"]["ok"] and res["decision"]["decision"] in ("aceite", "rejeitada")
    md = (tmp_path / "h1-smoke.md").read_text(encoding="utf-8")
    assert f"**Decisão H1: {res['decision']['decision']}**" in md and "(g)" in md
    lines = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines()]
    assert len(lines) == 2 and lines[1]["status"] == "ok" and lines[1]["decision"] == res["decision"]["decision"]
    assert lines[1]["preRunDate"] == lines[0]["date"] and lines[1]["h1Sha256"] and "ensaio" not in lines[0]
