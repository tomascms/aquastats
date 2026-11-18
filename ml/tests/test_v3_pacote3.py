"""Pacote 3 do v3 (v3_model.py: prior por semelhança de perfil e colegas) e subconjunto S3 (v3_eval.py, pré-registo
§3 linha 53)."""
import math

import numpy as np
import pandas as pd
import pytest

from aquastats_ml import v3_eval
from aquastats_ml.causality import check_causality
from aquastats_ml.v3_model import Config, Overlay, peer_fill, predict, similar_profile_prior
from test_v3_pacote12 import rows

L = math.log
GRUPO = {"a": "g1", "b": "g1", "c": "g1", "d": "g1", "e": "g2"}


def team(spec: list[dict]) -> pd.DataFrame:
    m = rows(spec)
    m["grupo"] = m["atleta"].map(GRUPO)
    return m


def profile(atleta: str, ratio: float, p200: float | None = None, day: int = 1) -> list[dict]:
    """Reps de 50 e 100 livres PC com ritmo = ratio × (0,60; 0,65) s/m e, se dado, 200 com ritmo `p200`."""
    out = [{"atleta": atleta, "day": day, "set": 0, "dist": 50, "struct": L(50 * 0.60 * ratio)},
           {"atleta": atleta, "day": day, "set": 1, "dist": 100, "struct": L(100 * 0.65 * ratio)}]
    return out + ([{"atleta": atleta, "day": day, "set": 2, "dist": 200, "struct": L(200 * p200)}] if p200 else [])


TODAY = {"atleta": "a", "day": 2, "set": 0, "dist": 200}  # média do acumulado: 200 × 0,70 (`rows`)


# ---------- prior e colegas ----------

def test_similar_profile_prior_is_not_team_mean():
    """Quem difere do atleta por um desvio constante (perfil semelhante) pesa mais do que quem difere ora para cima ora
    para baixo: o prior não é a média da equipa nem a média simples dos colegas ajustados."""
    a = np.log([0.60, 0.65, 0.70, np.nan])
    x = np.r_[a[:3] - 0.05, L(0.72)]  # semelhante: sempre 5 % mais rápido
    y = np.r_[a[:3] + np.array([0.10, -0.10, 0.10]), L(0.90)]  # diferente: a diferença muda de sinal
    cfg = Config(tau=0.005)
    mu, sigma = similar_profile_prior(a, np.vstack([x, y]), 3, np.array([True, True]), cfg)
    fill_x, fill_y = L(0.72) + 0.05, L(0.90) - 0.10 / 3
    assert abs(mu - fill_x) < 0.005
    assert abs(np.mean([L(0.72), L(0.90)]) - fill_x) > 0.05 and abs(np.mean([fill_x, fill_y]) - fill_x) > 0.05
    assert 0 < sigma < 0.01


def test_peer_fill_uses_peers_with_the_series_plus_offset():
    peers = np.log([[0.70, 0.75], [0.72, np.nan], [0.71, 0.80]])
    assert math.isclose(peer_fill(1, peers, np.array([0.01, 0.02, np.nan])), 0.75 * math.exp(0.01))  # sem diferença: fora
    w = np.array([3.0, 1.0, 1.0])
    assert math.isclose(peer_fill(1, peers, np.array([0.0, 0.0, 0.0]), w), math.exp((3 * L(0.75) + L(0.80)) / 4))
    assert math.isnan(peer_fill(1, peers[1:2], np.array([0.0])))


def test_series_only_athlete_lacks_uses_group_peers():
    """Só o atleta não fez 200 livres PC: o ritmo vem dos colegas do grupo que o fizeram, ajustados pela diferença
    habitual (o atleta é 2 % mais lento do que todos em 50 e 100); o atleta de outro grupo não entra."""
    hist = (profile("a", 1.02) + profile("b", 1.0, 0.75) + profile("c", 0.98, 0.75 * 0.98) + profile("d", 1.01, 0.75 * 1.01)
            + profile("e", 1.0, 0.95))
    cfg = Config(p3=True, sigma0=10.0, tau=0.01)  # σ0 grande: o prior manda (peso → 1)
    m = team(hist + [TODAY])
    out = predict(m, cfg)
    assert math.isclose(out["mean"].iloc[-1], 200 * 0.75 * 1.02, rel_tol=1e-3)
    assert np.allclose(out["mean"].iloc[:-1], m["mean"].iloc[:-1])  # dia 1: nada antes
    m2 = m.copy()
    m2.loc[m2["atleta"].eq("e") & m2["dist"].eq(200), "timeS"] *= 1.2  # outro grupo: não mexe
    assert math.isclose(predict(m2, cfg)["mean"].iloc[-1], out["mean"].iloc[-1], rel_tol=1e-12)
    assert np.isclose(np.log(out["mean"]), out[["structural", "form", "returnDeficit", "day", "session", "set"]].sum(axis=1)).all()


def test_no_peers_team_fallback_with_wide_interval():
    """Nenhum colega do grupo fez a série: prior da equipa (outro grupo) com intervalo largo (σ entre grupos); ninguém
    fez: fica o acumulado, sem correção nem alargamento."""
    cfg = Config(p3=True, sigma0=0.03, tau=0.01, tau_g=0.05)
    width = lambda o: math.log(o["hi"].iloc[-1] / o["lo"].iloc[-1])
    peers = predict(team(profile("a", 1.02) + profile("b", 1.0, 0.75) + profile("c", 1.0, 0.75) + profile("e", 1.0, 0.75) + [TODAY]), cfg)
    fallback = predict(team(profile("a", 1.02) + profile("b", 1.0) + profile("c", 1.0) + profile("e", 1.0, 0.75) + [TODAY]), cfg)
    nobody = team(profile("a", 1.02) + profile("b", 1.0) + profile("e", 1.0) + [TODAY])
    base = math.log(1.03 / 0.97)  # intervalo do acumulado em `rows`
    assert width(fallback) > width(peers) > base
    assert width(fallback) > base * 1.5
    assert 200 * 0.70 < fallback["mean"].iloc[-1] < peers["mean"].iloc[-1] < 200 * 0.765  # puxa menos com σ largo
    assert predict(nobody, cfg)[["mean", "lo", "hi", "sd"]].equals(nobody[["mean", "lo", "hi", "sd"]])
    a = np.log([0.60 * 1.02, 0.65 * 1.02, np.nan])
    e = np.log([0.60, 0.65, 0.75])
    assert similar_profile_prior(a, e[None, :], 2, np.array([False]), cfg)[1] >= cfg.tau_g


def test_prior_sigma_keeps_athlete_error_with_many_peers():
    """O erro do perfil do próprio atleta é comum a todos os desvios: 10 colegas iguais não dão σ/√10 de 1 colega."""
    a = np.log([0.60, 0.65, np.nan])
    p = np.array([a[0] + 0.01, a[1] - 0.01, L(0.70)])
    one = similar_profile_prior(a, p[None, :], 2, np.array([True]))[1]
    ten = similar_profile_prior(a, np.tile(p, (10, 1)), 2, np.ones(10, bool))[1]
    assert ten > 0.7 * one


def test_widening_is_linear_and_finite_with_nonpositive_lo():
    from aquastats_ml.v3_model import apply
    m = pd.DataFrame({"mean": [100.0, 100.0], "sd": [10.0, 10.0], "lo": [-5.0, 90.0], "hi": [205.0, 110.0], "df": [5.0, 5.0],
                      "structural": [0.0, 0.0]})
    out = apply(m, np.zeros(2), "structural", np.array([0.03, 0.0]))
    f = math.sqrt(1 + 0.03 / 0.1 ** 2)
    assert np.allclose(out["lo"], [100 - 105 * f, 90]) and np.allclose(out["hi"], [100 + 105 * f, 110])
    assert np.allclose(out["sd"], [10 * f, 10])


def test_own_evidence_turns_prior_off_with_kappa_zero():
    """κ3 = 0: só tipos que o atleta nunca nadou em dias anteriores; com κ3 > 0 o prior pesa κ3/(n + κ3) da incerteza."""
    hist = profile("a", 1.02, 0.70) + profile("b", 1.0, 0.75) + profile("c", 1.0, 0.75) + profile("d", 1.0, 0.75)
    m = team(hist + [TODAY])
    assert predict(m, Config(p3=True))["mean"].iloc[-1] == m["mean"].iloc[-1]
    assert predict(m, Config(p3=True, kappa3=1.0))["mean"].iloc[-1] > m["mean"].iloc[-1]


def test_overlay_p3_no_leak():
    rng = np.random.default_rng(3)
    spec = []
    for day in range(1, 13):
        for a in GRUPO:
            for s in range(3):
                d = int(rng.choice([50, 100, 200]))
                spec.append({"atleta": a, "day": day, "set": s, "k": 0, "dist": d, "estilo": str(rng.choice(["free", "back"])),
                             "struct": L(d * rng.uniform(0.6, 0.8))})
    m = team(spec)
    m["timeS"] *= rng.uniform(0.95, 1.05, len(m))
    assert check_causality(Overlay(Config(p1=True), Config(p3=True, kappa3=1.0, sigma0=0.05)), m, "dia") == []


# ---------- S3 ----------

def g6(spec: list[tuple]) -> pd.DataFrame:
    """Reps com tempo do gerador: (atleta, grupo, data, turno, sessão, série, reps com tempo[, estilo, distância])."""
    out = []
    for atleta, grupo, data, turno, sessao, serie, reps, *rest in spec:
        estilo, dist = rest or ("livres", 100)
        out += [{"atleta": atleta, "grupo": grupo, "data": data, "turno": turno, "sessao": sessao, "serie": serie, "rep": r,
                 "estilo": estilo, "distancia": dist} for r in reps]
    return pd.DataFrame(out)


def s3_series(reps: pd.DataFrame) -> set:
    return set(map(tuple, reps.loc[v3_eval.s3(reps).to_numpy(), ["atleta", "sessao", "serie"]].drop_duplicates().to_numpy()))


def test_s3_session_start_cut_and_three_peers_same_group():
    R3 = (1, 2, 3)
    peers = [("p1", "g1", "2026-01-09", "manha", 1, 1, R3), ("p2", "g1", "2026-01-09", "tarde", 1, 1, R3),
             ("p3", "g1", "2026-01-10", "manha", 1, 1, R3), ("q", "g2", "2026-01-09", "manha", 1, 1, R3)]
    reps = g6(peers + [
        ("A", "g1", "2026-01-10", "tarde", 1, 1, R3), ("A", "g1", "2026-01-10", "tarde", 1, 2, R3),  # 2 séries iguais na sessão: ambas novas
        ("A", "g1", "2026-01-11", "manha", 2, 1, R3),  # sessão seguinte: já não é nova
        ("B", "g1", "2026-01-10", "manha", 1, 1, R3),  # p3 à mesma hora não conta: só 2 colegas antes
        ("C", "g1", "2026-01-10", "tarde", 1, 1, (1, 2, 4)),  # máximo do índice com tempo = 4: outro tipo, sem colegas
        ("D", "g1", "2026-01-10", "tarde", 1, 1, R3, "costas", 100)])  # outro estilo: sem colegas
    assert s3_series(reps) == {("A", 1, 1), ("A", 1, 2)}
    late = g6(peers + [("A", "g1", "2026-01-10", "tarde", 1, 1, R3)])
    late.loc[late["atleta"] == "p3", "grupo"] = "g2"  # 2 do grupo + 2 de outro grupo: não chega
    assert s3_series(late) == set()
    assert v3_eval.s3(reps).index.equals(reps.index)


def test_s3_own_earlier_series_counts_and_one_rep_series_is_its_own_type():
    """Série igual com tempo do próprio atleta numa sessão anterior tira a série do S3; uma série com só a 1.ª rep com
    tempo (como uma prova) é o tipo (estilo, distância, 1)."""
    R3 = (1, 2, 3)
    peers = ([(p, "g1", "2026-01-01", "manha", 1, 1, R3) for p in ("p1", "p2", "p3")]
             + [(p, "g1", "2026-01-02", "manha", 2, 1, (1,)) for p in ("p1", "p2", "p3")])
    reps = g6(peers + [("A", "g1", "2026-01-05", "manha", 1, 1, R3), ("A", "g1", "2026-01-08", "manha", 2, 1, R3),
                       ("B", "g1", "2026-01-05", "manha", 1, 1, (1,)), ("B", "g1", "2026-01-08", "manha", 2, 3, (1,))])
    assert s3_series(reps) == {("A", 1, 1), ("B", 1, 1)}
    bad = reps.copy()
    bad.loc[0, "grupo"] = np.nan
    with pytest.raises(ValueError):
        v3_eval.s3(bad)
