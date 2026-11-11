"""Regras de decisão de H2, H3a, H3b e H4 (§4.4, §4.5, §4.5.1, §4.5.4) com casos sintéticos: aceita, rejeita, empate."""
import pytest

from aquastats_ml.h1 import CELLS
from aquastats_ml.h234 import choose_candidate, decide_h4, decide_model, history_from_runs, stop_reason


def cell(dmape=-0.5, lo=-0.8, hi=-0.2, dcrps_hi=-0.1):
    return {"dmape": dmape, "lo": lo, "hi": hi, "dcrps_hi": dcrps_hi}


def grp(value, n=500):
    return {"sexo": "F", "escalão": "juvenis_b", "n": n, "value": value, "decide": n >= 200, "dentro": 0.77 <= value <= 0.83}


def res(cells=None, p=0.001, stat=-4.0, pit=0.5, cov=0.80):
    """Comparação candidato vs v1 (a forma de `h1.evaluate`): candidato claramente melhor e bem calibrado."""
    return {"cells": cells or {c: cell() for c in CELLS}, "dm": {"stat": stat, "p": p},
            "pit": {c: {"n": 1000, "ksP": pit} for c in CELLS},
            "cobertura": {h: {"global": cov, "grupos": [grp(cov), grp(0.5, n=50)]} for h in ("próxima rep", "dia")}}


def test_gain_needs_superiority_on_top_of_non_inferiority():
    r = decide_model(res(), leak=0, p_adj=0.001, pit_applies=True)
    assert r["outcome"] == "ganho" and r["ni"] and r["gain"]


def test_non_inferior_without_gain():
    # ΔMAPE ≈ 0: IC [−0,04; +0,04] < +0,05 → NI; (a) falha → não é ganho
    cells = {c: cell(0.0, -0.04, 0.04) for c in CELLS}
    r = decide_model(res(cells, p=0.6, stat=0.5), leak=0, p_adj=0.6, pit_applies=True)
    assert r["outcome"] == "não pior" and r["ni"] and not r["gain"]


def test_ni_margin_is_strict_and_needs_three_cells():
    edge = {c: cell(0.0, -0.1, 0.05) for c in CELLS}  # limite superior = +0,05 exato: falha (estrito)
    assert decide_model(res(edge), leak=0, p_adj=0.001, pit_applies=False)["outcome"] == "rejeitada"
    two = {c: cell() for c in CELLS} | {"arranque": cell(0.2, 0.1, 0.3), "denso": cell(0.1, 0.0, 0.2)}
    r = decide_model(res(two), leak=0, p_adj=0.001, pit_applies=False)
    assert r["outcome"] == "rejeitada" and not r["criteria"]["ni"]["ok"]
    three = {c: cell() for c in CELLS} | {"arranque": cell(0.2, 0.1, 0.3)}
    assert decide_model(res(three), leak=0, p_adj=0.001, pit_applies=False)["ni"]


def test_missing_cell_counts_as_failure():
    cells = {c: cell() for c in CELLS[:2]}
    assert decide_model(res(cells), leak=0, p_adj=0.001, pit_applies=False)["outcome"] == "rejeitada"


def test_crps_pit_coverage_and_leak_each_block():
    assert decide_model(res({c: cell(dcrps_hi=0.05) for c in CELLS}), leak=0, p_adj=0.001, pit_applies=True)["outcome"] == "rejeitada"
    assert decide_model(res(pit=0.01), leak=0, p_adj=0.001, pit_applies=True)["outcome"] == "rejeitada"  # p > 0,01 estrito
    assert decide_model(res(pit=0.01), leak=0, p_adj=0.001, pit_applies=False)["outcome"] == "ganho"  # LightGBM: sem PIT
    assert decide_model(res(cov=0.765), leak=0, p_adj=0.001, pit_applies=True)["outcome"] == "rejeitada"
    assert decide_model(res(cov=0.77), leak=0, p_adj=0.001, pit_applies=True)["outcome"] == "ganho"  # [77, 83] inclusivo
    assert decide_model(res(cov=0.835), leak=0, p_adj=0.001, pit_applies=True)["outcome"] == "rejeitada"
    assert decide_model(res(), leak=1, p_adj=0.001, pit_applies=True)["outcome"] == "rejeitada"
    assert decide_model(res(), leak=None, p_adj=0.001, pit_applies=True)["outcome"] == "rejeitada"


def test_coverage_without_any_deciding_group_fails():
    r = res()
    for h in r["cobertura"]:
        r["cobertura"][h]["grupos"] = [grp(0.80, n=150)]
    assert not decide_model(r, leak=0, p_adj=0.001, pit_applies=True)["criteria"]["f"]["ok"]


def test_dm_decides_gain_but_not_ni():
    # p ajustado 0,06 (ex.: Holm do H3) tira o ganho, não a NI; estatística a favor do v1 também
    assert decide_model(res(), leak=0, p_adj=0.06, pit_applies=True)["outcome"] == "não pior"
    assert decide_model(res(stat=4.0), leak=0, p_adj=0.001, pit_applies=True)["outcome"] == "não pior"


def test_h4_component_leaves_unless_it_matters():
    stays = {c: cell(0.05, 0.0, 0.1) for c in CELLS}  # +0,05 exato: inclusivo → fica
    assert decide_h4(stays)["outcome"] == "fica"
    leaves = {c: cell(0.05, 0.0, 0.1) for c in CELLS} | {"arranque": cell(0.049), "denso": cell(0.3)}
    assert decide_h4(leaves)["outcome"] == "fica"  # 3/4 ≥ +0,05
    two = leaves | {"denso": cell(-0.2)}
    assert decide_h4(two)["outcome"] == "sai"  # só 2/4
    assert decide_h4({c: cell(0.0, -0.01, 0.01) for c in CELLS})["outcome"] == "sai"  # sem diferença: sai (ganho)


def test_candidate_best_mean_dmape_with_tie_to_simpler():
    r = {"H2": {"outcome": "ganho", "meanDmape": -0.30}, "H3a": {"outcome": "ganho", "meanDmape": -0.29},
         "H3b": {"outcome": "ganho", "meanDmape": -0.10}}
    assert choose_candidate(r)["candidate"] == "H3a"  # empate com M* (0,01 pp) → MixedLM, mais simples
    r["H3a"]["meanDmape"] = -0.289  # |Δ| = 0,011 > 0,01 → sem empate
    assert choose_candidate(r)["candidate"] == "H2"
    r = {"H2": {"outcome": "ganho", "meanDmape": -0.30}, "H3a": {"outcome": "não pior", "meanDmape": -0.30},
         "H3b": {"outcome": "ganho", "meanDmape": -0.295}}
    assert choose_candidate(r)["candidate"] == "H3b"  # H3a sem ganho não entra; bambi < LightGBM
    # tolerância de vírgula flutuante na fronteira: −0,30 vs −0,29 é empate exato de 0,01
    assert choose_candidate({"H2": {"outcome": "ganho", "meanDmape": -0.3}, "H3b": {"outcome": "ganho", "meanDmape": -0.29}})["candidate"] == "H3b"


def test_candidate_from_h4_only_without_h2_h3_gain():
    r = {"H2": {"outcome": "não pior", "meanDmape": -0.3}, "H3a": {"outcome": "rejeitada", "meanDmape": 0.4},
         "H4": {"saem": ["E3", "E12"]}}
    assert choose_candidate(r) == {"candidate": "v1 sem E3, E12", "from": "H4", "removed": ["E3", "E12"]}
    r["H2"]["outcome"] = "ganho"
    assert choose_candidate(r)["candidate"] == "H2"  # saídas do H4 ignoradas
    assert choose_candidate({"H2": {"outcome": "não pior", "meanDmape": 0.0}, "H4": {"saem": []}})["candidate"] is None


def test_stop_rule():
    assert stop_reason([("H1", "rejeitada")]) and stop_reason([]) is not None  # H1 falhou ou não correu
    ok = [("H1", "aceite")]
    assert stop_reason(ok + [("H2", "não pior")]) is None
    assert "2 pacotes" in stop_reason(ok + [("H2", "não pior"), ("H3a", "rejeitada")])
    assert stop_reason(ok + [("H2", "não pior"), ("H3a", "ganho"), ("H3b", "não pior")]) is None
    assert stop_reason(ok + [("H2", "ganho"), ("H3a", "não pior"), ("H3b", "não pior")])
    seq = ok + [("H2", "ganho"), ("H3a", "ganho"), ("H3b", "ganho"), ("H4-E2", "sai"), ("H4-E3", "sai"), ("H4-E6", "sai")]
    assert stop_reason(seq) is None and "8" in stop_reason(seq + [("H4-E12", "sai")])
    assert stop_reason(ok + [("H3b", "não pior"), ("H4-E2", "fica")])


def test_history_from_runs_takes_last_ok_line_per_experiment_in_order():
    rows = [{"seedSet": "v2dev", "experiment": "H1", "status": "ok", "decision": "aceite"},
            {"seedSet": "v2tune", "experiment": "H2", "status": "ok", "decision": "ganho"},  # outro conjunto
            {"seedSet": "v2dev", "experiment": "H2"},  # pré-registo sem estado
            {"seedSet": "v2dev", "experiment": "H2", "status": "ok", "decision": "não pior"},
            {"seedSet": "v2dev", "experiment": "H4", "status": "ok", "pacotes": [["H4-E2", "sai"], ["H4-E3", "não corre"]]}]
    assert history_from_runs(rows, "dev") == [("H1", "aceite"), ("H2", "não pior"), ("H4-E2", "sai")]


@pytest.mark.parametrize("p_other, expected", [(None, 0.04), (0.5, 0.04), (0.01, 0.03)])
def test_holm_for_h3_family(p_other, expected):
    from aquastats_ml.h234 import h3_p_adj
    assert h3_p_adj(0.02 if expected != 0.03 else 0.03, p_other) == pytest.approx(expected)


def fake_export_h4(d):
    """A exportação do H1 mais as 4 ablações: sem E2 erra muito mais (fica), as outras igual ao v1 (saem)."""
    import pandas as pd
    from test_h1 import fake_export
    fake_export(d)
    for c in CELLS:
        p = pd.read_csv(d / f"{c}_7001_pred.csv")
        abl = [p.assign(preditor=f"v1 sem {e}", mean=p["mean"] * (1.05 if e == "E2" else 1.0)) for e in ("E2", "E3", "E6", "E12")]
        pd.concat([p, *abl]).to_csv(d / f"{c}_7001_pred.csv", index=False)


@pytest.mark.parametrize("exp", ["H2", "H3a"])
def test_benchmark_model_end_to_end(tmp_path, exp):
    import json
    from test_h1 import fake_export
    from aquastats_ml import benchmark
    runs = tmp_path / "runs.jsonl"
    fake_export(tmp_path / "exp")
    res = benchmark.main(["--seeds", "7001", "--experiment", exp, "--save", "x", "--export-dir", str(tmp_path / "exp")], runs, tmp_path)
    assert res["decision"]["outcome"] in ("ganho", "não pior", "rejeitada") and res["leak"]["v1"] == 0
    assert res["leak"]["candidato"] == 0 and set(res["comparison"]["cells"]) == set(CELLS)
    lines = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines()]
    assert lines[-1]["status"] == "ok" and lines[-1]["decision"] == res["decision"]["outcome"] and lines[-1]["h234Sha256"]
    assert f"**Decisão {exp}" in (tmp_path / "x.md").read_text(encoding="utf-8")
    if exp == "H3a":  # o MixedLM ajusta (MIN_TRAIN 200) e o PIT log-normal existe nas 4 células
        assert res["fits"]["n_fits"] > 0 and all(v["n"] > 0 for v in res["comparison"]["pit"].values())
        assert res["otherP"] is None and res["pAdj"] == pytest.approx(min(1, 2 * res["comparison"]["dm"]["p"]))


@pytest.mark.filterwarnings("ignore:invalid value:RuntimeWarning")  # ablação igual ao v1: DM 0/0 (só relatado)
def test_benchmark_h4_end_to_end(tmp_path):
    import json
    from aquastats_ml import benchmark
    runs = tmp_path / "runs.jsonl"
    fake_export_h4(tmp_path / "exp")
    runs.write_text(json.dumps({"seedSet": "v27001", "experiment": "H1", "status": "ok", "decision": "aceite"}) + "\n", encoding="utf-8")
    res = benchmark.main(["--seeds", "7001", "--experiment", "H4", "--save", "h4", "--export-dir", str(tmp_path / "exp")], runs, tmp_path)
    assert [o for _, o in res["pacotes"]] == ["fica", "sai", "sai", "sai"] and res["saem"] == ["E3", "E6", "E12"]
    assert res["ablations"]["E3"]["comparison"]["cells"]["tipico"]["dmape"] == pytest.approx(0)
    last = json.loads(runs.read_text(encoding="utf-8").splitlines()[-1])
    assert last["status"] == "ok" and last["pacotes"] == res["pacotes"]


@pytest.mark.filterwarnings("ignore:invalid value:RuntimeWarning")  # ablação igual ao v1: DM 0/0 (só relatado)
def test_h4_stops_between_ablations_in_dev(tmp_path):
    from aquastats_ml.h234 import run_h4
    fake_export_h4(tmp_path / "exp")
    hist = [("H1", "aceite"), ("H2", "ganho"), ("H3a", "ganho"), ("H3b", "não pior")]
    res = run_h4([7001], tmp_path / "exp", hist, enforce_stop=True)  # H3b sem ganho + E2 fica → E3, E6, E12 não correm
    assert res["pacotes"] == [["H4-E2", "fica"], ["H4-E3", "não corre"], ["H4-E6", "não corre"], ["H4-E12", "não corre"]]
    assert res["saem"] == [] and "comparison" not in res["ablations"]["E3"]
    ens = run_h4([7001], tmp_path / "exp", hist, enforce_stop=False)  # ensaio: avalia todas e anota a paragem
    assert [o for _, o in ens["pacotes"]] == ["fica", "sai", "sai", "sai"] and ens["ablations"]["E3"]["paragemEnsaio"]


def test_dev_refuses_out_of_order_or_stopped_before_logging(tmp_path, guards_before_close):
    import json
    from aquastats_ml import benchmark
    runs = tmp_path / "runs.jsonl"
    ok = lambda e, d: json.dumps({"seedSet": "v2dev", "experiment": e, "status": "ok", "decision": d})  # noqa: E731
    runs.write_text(ok("H1", "aceite") + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="fora de ordem"):
        benchmark.main(["--seeds", "dev", "--experiment", "H3a"], runs, tmp_path)
    runs.write_text("\n".join([ok("H1", "aceite"), ok("H2", "não pior"), ok("H3a", "rejeitada")]) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="paragem"):
        benchmark.main(["--seeds", "dev", "--experiment", "H3b"], runs, tmp_path)
    assert len(runs.read_text(encoding="utf-8").splitlines()) == 3  # nada registado: nenhuma semente gasta


def test_other_h3_p_reads_sibling_result(tmp_path):
    import json
    from aquastats_ml.benchmark import other_h3_p
    runs = tmp_path / "runs.jsonl"
    assert other_h3_p("H3b", "dev", runs, tmp_path) is None
    runs.write_text(json.dumps({"seedSet": "v2dev", "experiment": "H3a", "status": "ok", "save": "v2-h3a"}) + "\n", encoding="utf-8")
    (tmp_path / "v2-h3a.json").write_text(json.dumps({"comparison": {"dm": {"p": 0.012}}}), encoding="utf-8")
    assert other_h3_p("H3b", "dev", runs, tmp_path) == 0.012 and other_h3_p("H3a", "dev", runs, tmp_path) is None


def test_exported_prediction_without_t_tails_is_normal():
    """"v1 sem E6" exporta df vazio (sem caudas t): quantis e PIT normais, nunca NaN (o ensaio H4 partiu aqui)."""
    import numpy as np
    import pandas as pd
    from scipy.stats import norm

    from aquastats_ml.h1 import v1_pred
    df = pd.DataFrame({"id": ["a", "b"]})
    pred = pd.DataFrame({"rep": ["a", "b"], "preditor": "v1 sem E6", "horizonte": "dia", "mean": [10.0, 20.0],
                         "lo": np.nan, "hi": np.nan, "sd": [1.0, 2.0], "df": np.nan})
    out = v1_pred(pred, df, "dia", "v1 sem E6")
    assert np.allclose(out["q90"], [10 + norm.ppf(0.9), 20 + 2 * norm.ppf(0.9)]) and out[["q10", "q50", "q90"]].notna().all().all()


def test_h3b_not_executable_counts_as_no_gain_without_budget(tmp_path, guards_before_close):
    """§4.5.5: o H3b não corre; na paragem conta como "sem ganho" e não gasta orçamento; em dev é recusado."""
    import json
    from aquastats_ml import benchmark
    rows = [{"seedSet": "v2dev", "experiment": "H1", "status": "ok", "decision": "aceite"},
            {"seedSet": "v2dev", "experiment": "H2", "status": "ok", "decision": "ganho"},
            {"seedSet": "v2dev", "experiment": "H3a", "status": "ok", "decision": "ganho"}]
    hist = history_from_runs(rows, "dev")
    assert hist[-1] == ("H3b", "não executável") and stop_reason(hist) is None
    assert "2 pacotes" in stop_reason(hist + [("H4-E2", "fica")])  # H3b sem ganho + E2 fica
    full = hist + [("H4-E2", "sai"), ("H4-E3", "sai"), ("H4-E6", "sai")]
    assert stop_reason(full) is None  # 7 entradas, 6 gastam orçamento
    assert "8" in stop_reason(full + [("H4-E12", "sai"), ("extra", "sai")])
    runs = tmp_path / "runs.jsonl"
    runs.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="H3b não é executável"):
        benchmark.main(["--seeds", "dev", "--experiment", "H3b"], runs, tmp_path)
    assert len(runs.read_text(encoding="utf-8").splitlines()) == 3


def test_aborted_dev_package_counts_as_no_gain_and_is_not_rerun(tmp_path, guards_before_close):
    """§4.5.6: pacote de dev abortado (OOM, crash) = sem ganho, fica no registo e a sequência continua; não se repete."""
    import json
    from aquastats_ml import benchmark
    rows = [{"seedSet": "v2dev", "experiment": "H1", "status": "ok", "decision": "aceite"},
            {"seedSet": "v2dev", "experiment": "H2"},  # pré-registo
            {"seedSet": "v2dev", "experiment": "H2", "status": "aborted", "reason": "MemoryError"}]
    hist = history_from_runs(rows, "dev")
    assert hist == [("H1", "aceite"), ("H2", "abortada")]
    benchmark.check_order_and_stop("H3a", hist)  # (1) ordem: o H2 abortado conta como corrido
    assert stop_reason(hist) is None and "2 pacotes" in stop_reason(hist + [("H3a", "rejeitada")])  # (2) sem ganho
    oom = history_from_runs(rows[:2], "dev")  # morto pelo SO: só o pré-registo, sem linha aborted
    assert oom == hist
    runs = tmp_path / "runs.jsonl"
    runs.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    with pytest.raises(ValueError, match="já correu"):  # (3) o abortado não se repete
        benchmark.main(["--seeds", "dev", "--experiment", "H2"], runs, tmp_path)
    assert len(runs.read_text(encoding="utf-8").splitlines()) == 3


def test_candidate_with_nan_mean_dmape_is_ineligible():
    r = {"H3a": {"outcome": "ganho", "meanDmape": float("nan")}, "H2": {"outcome": "ganho", "meanDmape": -0.2}}
    got = choose_candidate(r)
    assert got["candidate"] == "H2" and "H3a" in got["ineligible"] and "NaN" in got["ineligible"]["H3a"]
    only = choose_candidate({"H3a": {"outcome": "ganho", "meanDmape": float("nan")}, "H4": {"saem": ["E3"]}})
    assert only["candidate"] == "v1 sem E3" and "H3a" in only["ineligible"]
