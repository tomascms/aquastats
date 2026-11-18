"""Pacotes 1–2 do v3 (v3_model.py) e subconjunto S2 (v3_eval.py): Review Focus 2–5 do brief da Task 6."""
import math

import numpy as np
import pandas as pd
import pytest

from aquastats_ml import v3_eval
from aquastats_ml.causality import check_causality
from aquastats_ml.v3_model import (TERMS, AthleteParams, Config, Overlay, Prior, deficit, fit_athlete, inputs,
                                   interpolate_monotone, p1_correction, p2_correction, predict, predict_rep, set_means)

P1, P2 = Config(p1=True, lam=1e-9), Config(p2=True)


def rows(spec: list[dict]) -> pd.DataFrame:
    """Entrada do modelo (`inputs`): por omissão referência com termo estrutural log(d·0,7), `set` 0 e tempo = média."""
    out = []
    for i, r in enumerate(spec):
        r = {"atleta": "a", "day": 1, "set": 0, "k": 0, "rest": 20.0, "dist": 100, "estilo": "free", "curso": "scm",
             "plausible": True, "struct": None, "y": None, "set_term": 0.0, **r}
        st = math.log(r["dist"] * 0.7) if r["struct"] is None else r["struct"]
        mean = math.exp(st + r["set_term"])
        out.append({"id": f"r{i}", "data": str(pd.Timestamp("2026-01-01") + pd.Timedelta(days=r["day"] - 1))[:10],
                    "atleta": r["atleta"], "timeS": mean if r["y"] is None else r["y"], "plausible": r["plausible"],
                    "set_id": f"{r['atleta']}-{r['day']}-{r['set']}", "k": float(r["k"]), "rest": r["rest"],
                    "dist": float(r["dist"]), "estilo": r["estilo"], "curso": r["curso"], "mean": mean, "sd": 0.02 * mean,
                    "df": 5.0, "lo": 0.97 * mean, "hi": 1.03 * mean, "structural": st, "form": 0.0, "returnDeficit": 0.0,
                    "day": 0.0, "session": 0.0, "set": r["set_term"]})
    return pd.DataFrame(out)


def fatigue_set(atleta, day, beta, rest=20.0, n=4, R=60.0, base=70.0, **kw):
    """Série de n reps com o tempo verdadeiro = média · exp(β·D_k) e a forma do v1 nula (média = `base`)."""
    return [{"atleta": atleta, "day": day, "k": k, "rest": rest, "y": base * math.exp(beta * float(deficit(k, rest, R))),
             "struct": math.log(base), **kw} for k in range(n)]


# ---------- pacote 1 ----------

def test_deficit_rest_zero_and_missing():
    assert deficit([0, 1, 3], [0.0, 0.0, 0.0], 60).tolist() == [0, 1, 3]
    assert deficit([2], [90.0], 60).tolist() == [0]  # descanso ≥ R repõe tudo
    assert np.isnan(deficit([2], [np.nan], 60)).all()


@pytest.mark.parametrize("beta", [0.02, -0.015, 0.0])  # sinal e tamanho livres, incluindo zero e sinal contrário
def test_p1_learns_beta_of_any_sign(beta):
    m = rows(fatigue_set("a", 1, beta) + fatigue_set("a", 2, 0.0))  # dia 2: o v1 não vê fadiga nenhuma
    corr = p1_correction(m, P1)
    D = deficit(np.arange(4), 20.0, 60)
    assert np.allclose(corr[4:], beta * (D - D.mean()), atol=1e-9)
    assert np.allclose(corr[:4], 0)  # dia 1: nada antes, fica a forma do v1


def test_p1_replaces_v1_shape_but_keeps_set_level():
    """A forma do termo `set` do v1 sai; o nível médio da série fica (o v1 ensina o nível)."""
    s = fatigue_set("a", 1, 0.02)
    v1_shape = [0.00, 0.01, 0.02, 0.05]
    day2 = [{**r, "set_term": v} for r, v in zip(fatigue_set("a", 2, 0.02), v1_shape)]
    out = predict(rows(s + day2), P1).iloc[4:]
    assert np.isclose(out["set"].mean(), np.mean(v1_shape))
    D = deficit(np.arange(4), 20.0, 60)
    assert np.allclose(out["set"].to_numpy() - out["set"].mean(), 0.02 * (D - D.mean()), atol=1e-9)
    assert np.allclose(np.log(out["mean"]), out[list(TERMS)].sum(axis=1))  # os termos continuam a somar o log


def test_one_rep_set_and_missing_rest_no_nan_and_not_learned():
    """Série de 1 rep e descanso em falta: sem divisão por zero, sem NaN, não ensinam nem são corrigidas."""
    bad = [{"day": 1, "set": 1, "k": 0, "y": 99.0}] + [{"day": 1, "set": 2, "k": k, "rest": np.nan, "y": 70 * (1 + k)} for k in range(3)]
    m = rows(bad + fatigue_set("a", 2, 0.0) + [{"day": 2, "set": 3, "k": 0}, {"day": 2, "set": 4, "k": 1, "rest": np.nan}])
    corr = p1_correction(m, P1)
    assert np.isfinite(corr).all() and np.allclose(corr, 0)  # ninguém ensinou: pool vazia, fica o v1
    out = predict(m, Config(p1=True, p2=True))
    assert out[["mean", "lo", "hi", "sd"]].notna().all().all()
    p = fit_athlete(m.iloc[:4], P1, Prior(beta=0.0))
    assert p.sxx == 0 and p.sxz == 0


def test_gap_keeps_state():
    """Interrupção longa: o β e o perfil aprendidos antes continuam a valer (estado persistente)."""
    m = rows(fatigue_set("a", 1, 0.03) + fatigue_set("a", 200, 0.0))
    D = deficit(np.arange(4), 20.0, 60)
    assert np.allclose(p1_correction(m, P1)[4:], 0.03 * (D - D.mean()), atol=1e-9)
    m2 = rows([{"day": 1, "dist": 50, "struct": math.log(50 * 0.6)}, {"day": 1, "dist": 200, "struct": math.log(200 * 0.75)},
               {"day": 300, "dist": 100}])
    assert p2_correction(m2, P2)[2] != 0


# ---------- pacote 2 ----------

def test_interpolate_monotone():
    assert math.isclose(interpolate_monotone({50: 0.6, 200: 0.75}, 100), math.sqrt(0.6 * 0.75))  # meio em log-distância
    assert math.isclose(interpolate_monotone({50: 0.6, 200: 0.75}, 50), 0.6)
    pooled = interpolate_monotone({50: 0.7, 100: 0.6, 200: 0.8}, 50)  # 100 mais rápido que 50: junta-se (PAV)
    assert math.isclose(pooled, math.sqrt(0.7 * 0.6)) and math.isclose(interpolate_monotone({50: 0.7, 100: 0.6, 200: 0.8}, 100), pooled)
    assert math.isclose(interpolate_monotone({100: 0.7}, 200, slope=0.1), 0.7 * 2 ** 0.1)
    assert math.isclose(interpolate_monotone({100: 0.7}, 200, slope=-0.3), 0.7)  # o ritmo nunca melhora com a distância
    assert math.isclose(interpolate_monotone({100: 0.7}, 50), 0.7)  # uma só distância, sem declive: ritmo igual
    assert math.isclose(interpolate_monotone({50: 0.6, 100: 0.66}, 200), 0.66 * 1.1)  # segmento da extremidade
    with pytest.raises(ValueError):
        interpolate_monotone({}, 100)


def test_p2_never_swum_interpolates_same_style_and_course_only():
    """Rep nunca nadada (free 100 PC): entre os vizinhos free 50 e 200 do mesmo curso; costas e PL não entram; uma rep
    não plausível não conta como conhecida."""
    known = [{"dist": 50, "struct": math.log(50 * 0.6)}, {"dist": 200, "struct": math.log(200 * 0.75)},
             {"dist": 100, "estilo": "back", "struct": math.log(100 * 0.9)}, {"dist": 100, "curso": "lcm", "struct": math.log(100 * 0.9)},
             {"dist": 400, "plausible": False, "struct": math.log(400 * 2.0)}]
    m = rows(known + [{"day": 2, "dist": 100}, {"day": 2, "dist": 100, "curso": "lcm"}, {"day": 2, "dist": 400}])
    corr = p2_correction(m, Config(p2=True, lam2=1e-9))
    assert math.isclose(corr[5], math.log(100 * math.sqrt(0.6 * 0.75)) - math.log(70))
    assert corr[6] == 0  # free 100 PL já nadado
    assert np.allclose(corr[:5], 0)  # dia 1: nada antes
    slope = (math.log(0.75) - math.log(0.6)) / (math.log(200) - math.log(50))  # declive do atleta (só free PC tem 2 distâncias)
    assert math.isclose(corr[7], math.log(400 * 0.75 * 2 ** slope) - math.log(400 * 0.7), rel_tol=1e-6)


def test_p2_weight_by_days_of_evidence():
    """κ: com n dias de evidência no estilo × curso, a correção é n/(n + κ) da de κ = 0."""
    m = rows([{"day": 1, "dist": 50, "struct": math.log(50 * 0.6)}, {"day": 2, "dist": 50, "struct": math.log(50 * 0.6)},
              {"day": 2, "dist": 200, "struct": math.log(200 * 0.75)}, {"day": 3, "dist": 100}])
    full, half = p2_correction(m, P2)[3], p2_correction(m, Config(p2=True, kappa=3.0))[3]
    assert full != 0 and math.isclose(half, full * 3 / (3 + 3))  # n = 2 dias em 50 + 1 em 200


def test_p2_skip_first_sets_of_a_type_as_anchors():
    """skip_sets = 1: a 1.ª série de cada estilo × distância não é âncora (a 2.ª é), mas o tipo conta como já nadado."""
    m = rows([{"day": 1, "set": 0, "dist": 50, "struct": math.log(50 * 0.9)}, {"day": 2, "set": 0, "dist": 50, "struct": math.log(50 * 0.6)},
              {"day": 3, "dist": 100}, {"day": 3, "set": 1, "dist": 50}])
    cfg = Config(p2=True, skip_sets=1)
    corr = p2_correction(m, cfg)
    assert math.isclose(corr[2], math.log(100 * 0.6) - math.log(70)) and corr[3] == 0
    p = fit_athlete(m.iloc[:2], cfg)
    assert p.pace == {("free", "scm"): {50.0: pytest.approx(0.6)}} and ("free", "scm", 50.0) in p.swum


def test_course_25_50_separate():
    """Só PL conhecido: a rep em PC é de tipo nunca nadado no curso e sem vizinhos no curso → sem correção (nunca se
    converte PL → PC)."""
    m = rows([{"dist": 50, "curso": "lcm"}, {"dist": 200, "curso": "lcm"}, {"day": 2, "dist": 100, "curso": "scm"}])
    assert np.allclose(p2_correction(m, P2), 0)
    p = fit_athlete(m.iloc[:2], P2)
    assert set(p.pace) == {("free", "lcm")}
    r = m.iloc[2].to_dict()
    assert predict_rep(p, r, P2) == (r["mean"], r["lo"], r["hi"])


def test_inputs_never_takes_races_or_realized_rest():
    """A entrada do modelo são só as reps do TS (as provas do g6 ficam de fora) e o descanso é o planeado (alvo)."""
    df = pd.DataFrame({"id": ["g6-a001-s1-r1-1", "g6-a001-s1-r1-2"], "data": ["2026-01-01"] * 2, "atleta": ["g6-a001"] * 2,
                       "timeS": [70.0, 71.0], "plausible": [True, True], "distância": [100, 100], "estilo": ["free"] * 2,
                       "piscina": ["scm"] * 2, "grupo": ["grupo-1"] * 2})
    fac = '{"structural":4.0,"form":0.1,"returnDeficit":0,"day":0,"session":-0.05,"set":0.01}'
    pred = pd.DataFrame({"rep": list(df["id"]) * 2, "preditor": ["v1.0.1"] * 4, "horizonte": ["dia"] * 2 + ["próxima rep"] * 2,
                         "mean": [math.exp(4.06)] * 4, "lo": [50.0] * 4, "hi": [70.0] * 4, "sd": [1.0] * 4, "df": [5.0] * 4,
                         "factors": [fac] * 4})
    g6 = pd.DataFrame({"id": [*df["id"], "g6-a001-s2-r1-1"], "rep": [1, 2, 1], "zona": ["Z1", "Z1", "prova"],
                       "descanso": [27.7, 26.1, np.nan]})
    m = inputs(df, pred, g6)
    assert len(m) == 2 and m["rest"].tolist() == [25.0, 25.0] and m["k"].tolist() == [0.0, 1.0]
    assert m["set_id"].nunique() == 1 and np.isclose(m["structural"], 4.0).all()
    g6.loc[0, "zona"] = "Z3"
    assert inputs(df, pred, g6)["rest"].iloc[0] == 20.0  # Z3: múltiplo de 10


# ---------- interfaces e causalidade ----------

def test_fit_athlete_predict_rep_match_vectorized():
    hist = (fatigue_set("a", 1, 0.02, dist=400, base=400 * 0.8) + fatigue_set("a", 2, 0.01, dist=50, base=50 * 0.6)
            + fatigue_set("a", 2, 0.01, dist=50, base=50 * 0.62, set=1)
            + [{"day": 2, "dist": 200, "struct": math.log(200 * 0.78), "set": 7}, {"day": 2, "dist": 200, "struct": math.log(200 * 0.8), "set": 8}])
    today = fatigue_set("a", 3, 0.0, dist=100)  # 100 nunca nadado: entre 50 e 200
    m = rows(hist + today)
    cfg = Config(p1=True, p2=True, lam=5.0, lam2=2.0, kappa=1.5, skip_sets=1)
    acum = predict(m, Config(p1=True, lam=5.0))
    vec = predict(acum, Config(p2=True, lam2=2.0, kappa=1.5, skip_sets=1))
    assert (vec["structural"] != acum["structural"]).iloc[len(hist):].all() and (acum["set"] != m["set"]).iloc[len(hist):].all()
    h = acum.iloc[: len(hist)]  # o pacote 2 lê-se sobre o acumulado (v1 + pacote 1); o β não muda com isso
    own = fit_athlete(h, cfg)
    p = fit_athlete(h, cfg, Prior(beta=own.sxz / own.sxx, slope=own.slope))  # um só atleta: equipa = ele próprio
    t = m.iloc[len(hist):]
    D_mean, set_mean = set_means(t, cfg.R)
    for i, r in t.iterrows():
        got = predict_rep(p, {**r.to_dict(), "D_mean": D_mean, "set_mean": set_mean}, cfg)
        assert np.allclose(got, vec.loc[i, ["mean", "lo", "hi"]].to_numpy(float), rtol=1e-9)
    assert isinstance(p, AthleteParams) and np.isfinite(p.beta)


def test_overlay_no_leak():
    rng = np.random.default_rng(1)
    spec = []
    for day in range(1, 13):
        for a in ("a", "b"):
            spec += fatigue_set(a, day, 0.02 if a == "a" else -0.01, rest=float(rng.choice([0, 15, 30])), dist=int(rng.choice([50, 100, 200])))
    m = rows(spec)
    m["timeS"] *= rng.uniform(0.95, 1.05, len(m))
    assert check_causality(Overlay(Config(p1=True), Config(p2=True)), m, "dia") == []


# ---------- S2 e decisão em subconjunto ----------

def test_s2_type_is_style_by_distance_with_races():
    reps = pd.DataFrame({"atleta": ["a"] * 6 + ["b"], "data": ["2026-01-01", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-03", "2026-01-05", "2026-01-03"],
                         "estilo": ["livres", "livres", "livres", "costas", "livres", "costas", "livres"],
                         "distancia": [100, 100, 100, 50, 200, 50, 100], "curso": ["PC", "PC", "PL", "PC", "PC", "PL", "PC"]})
    # 1.º dia do tipo: as duas reps; PL do mesmo estilo × distância depois: não é S2; costas 50 em PL depois: não;
    # outro atleta: o seu próprio historial
    assert v3_eval.s2(reps).tolist() == [True, True, False, True, True, False, True]
    race_first = pd.DataFrame({"atleta": ["a", "a"], "data": ["2026-01-01", "2026-01-04"], "estilo": ["livres"] * 2, "distancia": [400] * 2})
    assert v3_eval.s2(race_first).tolist() == [True, False]  # uma prova antes conta como historial (§2)


def _cell(n, dmape=-0.3, hi=-0.1):
    return {"n": n, "dmape": dmape, "lo": dmape - 0.2, "hi": hi, "dcrps_hi": 0.0, "cob_test": 0.8, "cob_ref": 0.8, "cob_testV1": 0.8, "cob_v1": 0.8}


def test_decide_subset_counts_small_cells_as_failed_and_needs_ni():
    dm = {"stat": -5.0, "p": 1e-6, "weeks": 50}
    total = {"cells": {c: _cell(5000, -0.01, 0.02) for c in v3_eval.CELLS}, "dm": dm}
    ok = {"cells": {"arranque": _cell(150), "esparso": _cell(300), "tipico": _cell(900), "denso": _cell(400)}, "dm": dm}
    assert v3_eval.decide_subset(ok, total, 0)["ganho"]
    small = {**ok, "cells": {**ok["cells"], "esparso": _cell(199)}}  # 2/4 avaliáveis
    d = v3_eval.decide_subset(small, total, 0)
    assert not d["ganho"] and not d["criteria"]["avaliaveis"]["ok"] and not d["criteria"]["ab"]["ok"]
    worse = {**total, "cells": {**total["cells"], "tipico": _cell(5000, 0.0, 0.05), "denso": _cell(5000, 0.0, 0.08)}}
    d = v3_eval.decide_subset(ok, worse, 0)
    assert not d["ganho"] and d["criteria"]["ni"]["cells"] == ["arranque", "esparso"]
    assert not v3_eval.decide_subset(ok, total, None)["ganho"]  # fuga não verificada
