"""Modelo v3 (docs/ml/pre-registo-v3.md §3): o v1.0.1 congelado mais as peças dos pacotes, por cima das suas previsões
exportadas (`ml-v1-gerador6.ts`; os termos log do v1 vêm em `factors` e somam o log da média). O v1 não se reimplementa
em Python (progress.md, ruling da Task 6): "acumulado + pacote" = previsão do acumulado com o termo da peça trocado.

Horizonte dia (`HORIZONS.day` do TS, `lastUsableDay` = dia − 1): a previsão de uma rep do dia D usa tempos de dias < D;
do próprio dia só o plano (série, posição, descanso planeado = alvo do param 26, que o v1 também recebe pelo ciclo),
nunca a saída nem o descanso realizados.

Pacote 1, saída exata por rep no balanço de reserva: défice de reserva antes da rep k de uma série
    D_k = Σ_{j<k} max(0, 1 − descanso_j / R)
com o descanso planeado de cada rep, e abrandamento β·D_k (log). β por atleta, de sinal e tamanho livres, aprendido só
da forma das séries passadas (centrada na série, como no fatigue.ts do v1: o nível ensina a capacidade, a forma ensina
a fadiga) e encolhido para o β da equipa. Substitui a forma do termo `set` do v1 dentro da série (o nível da série fica).

Pacote 2, perfil velocidade-resistência individual + interpolação monotónica: numa rep de um tipo (estilo, distância,
curso) que o atleta nunca nadou em treino antes de D, o termo estrutural do acumulado passa a ser o do próprio atleta,
interpolado entre os ritmos estruturais que já tem no mesmo estilo e curso (`interpolate_monotone`); fora da gama, com
o declive individual do perfil, encolhido para o da equipa. Provas nunca entram; cursos nunca se convertem.

Pacote 3, prior por semelhança de perfil e colegas: num tipo (estilo, curso, distância) com poucos dias do atleta, o
termo estrutural do acumulado puxa-se para o ritmo que os colegas do grupo de treino (`AthleteInfo.group`) tiveram no
tipo, ajustado pela diferença habitual atleta − colega nos outros tipos (`peer_fill`), com mais peso a quem tem um perfil
semelhante (`similar_profile_prior`); sem colegas, a equipa com intervalo largo. Colegas só de dias < D. A chave do S3
(número de reps com tempo da série) nunca entra.

Corrida (de ml/): `python -m aquastats_ml.v3_model --pacote 1 --seeds tune5 --g6 ../.local/ml/g6 [hiperparâmetros]`."""
import argparse
import json
import math
import os
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

from . import h1, runlog, v3_eval
from .baselines import day_number
from .causality import check_causality
from .export6 import _atleta
from .seeds import SEED_SETS, check_dev_once
from .stats import holm

TERMS = ("structural", "form", "returnDeficit", "day", "session", "set")
SCALE = ("mean", "sd", "lo", "hi")  # escalam com exp(correção log)
V1, DIA = v3_eval.V1, v3_eval.DECIDE_H


@dataclass(frozen=True)
class Config:
    p1: bool = False  # pacote 1 por cima da referência dada
    p2: bool = False  # pacote 2 por cima da referência dada (depois do 1, se os dois)
    R: float = 60.0  # s de descanso que repõem a reserva gasta numa rep
    lam: float = 100.0  # encolhimento de β para o da equipa, em unidades de Σ x̃²
    lam2: float = 1.0  # encolhimento do declive do perfil para o da equipa, em unidades de Σ (log d − média)²
    w2: float = 1.0  # peso do termo estrutural interpolado (1 = substitui o do acumulado)
    kappa: float = 0.0  # dias de evidência no estilo × curso que dão meio peso: w = w2·n/(n + κ); 0 = sempre w2
    skip_sets: int = 0  # as primeiras N séries do atleta em cada estilo × distância não entram no perfil (adaptação)
    p3: bool = False  # pacote 3 por cima da referência dada
    sigma0: float = 0.03  # incerteza (log) do estrutural do acumulado num tipo que o atleta nunca nadou
    kappa3: float = 0.0  # dias do atleta no tipo que reduzem essa incerteza a metade; 0 = só tipos nunca nadados
    tau: float = 0.02  # mínimo (log, > 0) do desvio da diferença atleta − colega entre tipos
    tau_g: float = 0.03  # desvio (log) entre grupos, somado ao prior da equipa quando nenhum colega do grupo fez o tipo


@dataclass(frozen=True)
class Prior:
    """Valores da equipa (todas as reps dos outros e do atleta, de dias anteriores). NaN = a equipa ainda não tem."""
    beta: float = math.nan
    slope: float = math.nan


@dataclass
class AthleteParams:
    beta: float = math.nan  # pacote 1; NaN = sem evidência (fica a forma do v1)
    sxx: float = 0.0
    sxz: float = 0.0
    pace: dict = field(default_factory=dict)  # pacote 2: {(estilo, curso): {distância: ritmo estrutural s/m}}
    days: dict = field(default_factory=dict)  # pacote 2: {(estilo, curso): Σ por distância dos dias com reps}
    swum: set = field(default_factory=set)  # pacote 2: (estilo, curso, distância) com alguma rep plausível
    slope: float = math.nan  # pacote 2: d log-ritmo / d log-distância; NaN = declive do último segmento


# ---------- pacote 1 ----------

def deficit(k, rest, R: float) -> np.ndarray:
    """D_k = Σ_{j<k} max(0, 1 − descanso_j/R) com o descanso planeado da série, igual em todas as suas reps (o plano do
    gerador e o `sendOffSeconds` do site são por série), = k·max(0, 1 − descanso/R). Descanso 0 dá D_k = k; descanso
    em falta dá NaN (a rep não ensina nem é corrigida)."""
    return np.asarray(k, float) * np.clip(1 - np.asarray(rest, float) / R, 0, None)


def _shape(m: pd.DataFrame, R: float):
    """Défice D e o par centrado na série (x̃, z̃) sobre as reps que ensinam (plausíveis, com descanso); z = log-tempo
    sem a parte do v1 fora de `set` (constante na série). Fora delas, e em séries de 1 rep, x̃ = z̃ = 0."""
    D = deficit(m["k"], m["rest"], R)
    fit = m["plausible"].to_numpy(bool) & ~np.isnan(D)
    z = np.log(m["timeS"].to_numpy(float) / m["mean"].to_numpy(float)) + m["set"].to_numpy(float)
    t = pd.DataFrame({"s": m["set_id"].to_numpy(), "D": np.where(fit, D, np.nan), "z": np.where(fit, z, np.nan)})
    c = t.groupby("s", sort=False)[["D", "z"]].transform("mean")
    return D, np.where(fit, D - c["D"].to_numpy(), 0.0), np.where(fit, z - c["z"].to_numpy(), 0.0)


def _before(keys: pd.DataFrame, vals: pd.DataFrame) -> pd.DataFrame:
    """Para cada linha, a soma de `vals` nas linhas com as mesmas chaves (a última coluna de `keys` é o dia) e dia
    estritamente anterior: o próprio dia fica de fora (horizonte dia)."""
    k = list(keys.columns)
    g = pd.concat([keys, vals], axis=1).groupby(k, sort=True)[list(vals.columns)].sum()
    cum = (g.groupby(level=k[:-1]).cumsum() if len(k) > 1 else g.cumsum()) - g
    idx = pd.MultiIndex.from_frame(keys) if len(k) > 1 else pd.Index(keys[k[0]])
    return cum.reindex(idx).set_axis(vals.index)


def p1_correction(m: pd.DataFrame, cfg: Config) -> np.ndarray:
    """Correção log por rep: β·(D − D̄) − (set − set̄), médias na série (as reps do plano do dia com descanso); 0 sem
    descanso ou enquanto a equipa não tem nenhuma série que ensine (fica a forma do v1)."""
    D, x, y = _shape(m, cfg.R)
    v = pd.DataFrame({"sxx": x * x, "sxz": x * y}, index=m.index)
    day = pd.Series(day_number(m), index=m.index, name="day")
    a, p = _before(pd.concat([m["atleta"], day], axis=1), v), _before(day.to_frame(), v)
    known = p["sxx"].to_numpy() > 0
    pool = np.where(known, p["sxz"].to_numpy() / np.where(known, p["sxx"].to_numpy(), 1), 0.0)
    beta = (a["sxz"].to_numpy() + cfg.lam * pool) / (a["sxx"].to_numpy() + cfg.lam)
    ok = ~np.isnan(D) & known
    t = pd.DataFrame({"s": m["set_id"].to_numpy(), "D": np.where(ok, D, np.nan), "set": np.where(ok, m["set"], np.nan)})
    c = t.groupby("s", sort=False)[["D", "set"]].transform("mean")
    return np.where(ok, beta * (D - c["D"].to_numpy()) - (m["set"].to_numpy() - c["set"].to_numpy()), 0.0)


# ---------- pacote 2 ----------

def _pav(y: np.ndarray) -> np.ndarray:
    """Regressão isotónica não-decrescente (pool adjacent violators), pesos iguais."""
    vals, wts = [], []
    for v in y:
        vals.append(float(v))
        wts.append(1)
        while len(vals) > 1 and vals[-2] > vals[-1]:
            w = wts[-2] + wts[-1]
            vals[-2:] = [(vals[-2] * wts[-2] + vals[-1] * wts[-1]) / w]
            wts[-2:] = [w]
    return np.repeat(vals, wts)


def interpolate_monotone(known_pace_by_dist: dict, dist: float, slope: float | None = None) -> float:
    """Ritmo (s/m) numa distância nunca nadada, a partir dos ritmos que o atleta já tem no mesmo estilo e curso (nunca de
    provas): log-ritmo linear em log-distância entre as duas vizinhas, depois de tornar os ritmos não-decrescentes com a
    distância (o ritmo nunca melhora com a distância). Fora da gama, a partir da extremidade com `slope` (d log-ritmo /
    d log-distância, ≥ 0); None ou NaN = declive do segmento da extremidade (0 com uma só distância)."""
    if not known_pace_by_dist:
        raise ValueError("sem ritmos conhecidos: não há de onde interpolar")
    d = sorted(known_pace_by_dist)
    x = np.log(np.asarray(d, float))
    y = _pav(np.log([known_pace_by_dist[k] for k in d]))
    q = math.log(dist)
    if x[0] <= q <= x[-1]:
        return float(np.exp(np.interp(q, x, y)))
    if slope is None or not np.isfinite(slope):
        slope = 0.0 if len(x) < 2 else ((y[1] - y[0]) / (x[1] - x[0]) if q < x[0] else (y[-1] - y[-2]) / (x[-1] - x[-2]))
    s = max(0.0, float(slope))
    return float(np.exp(y[0] - s * (x[0] - q) if q < x[0] else y[-1] + s * (q - x[-1])))


def _structural_pace(m: pd.DataFrame) -> np.ndarray:
    """log do ritmo estrutural observado (log-tempo sem os termos dinâmicos e `set` do acumulado, por metro)."""
    return np.log(m["timeS"].to_numpy(float) / m["dist"].to_numpy(float)) - (np.log(m["mean"].to_numpy(float)) - m["structural"].to_numpy(float))


def _anchors(m: pd.DataFrame, cfg: Config) -> np.ndarray:
    """Reps que entram no perfil: plausíveis e fora das primeiras `skip_sets` séries do atleta no estilo × distância
    (qualquer curso), pela ordem das reps em `m` (cronológica por atleta)."""
    # ponytail: dentro do dia segue a ordem do CSV do TS, não a da sessão; só pesa no dia de estreia de um tipo com ≥ 3 séries.
    ok = m["plausible"].to_numpy(bool)
    if cfg.skip_sets:
        first = m.drop_duplicates("set_id")
        rank = first.groupby(["atleta", "estilo", "dist"]).cumcount()
        ok = ok & ~m["set_id"].map(pd.Series(rank.to_numpy() < cfg.skip_sets, index=first["set_id"].to_numpy())).to_numpy(bool)
    return ok


def _slope_sums(x: np.ndarray, u: np.ndarray, known: np.ndarray):
    """Σ (x − x̄)², Σ (x − x̄)(u − ū) sobre as distâncias conhecidas (último eixo) de cada grupo estilo × curso."""
    n = known.sum(-1)
    xb = np.where(n > 0, (known * x).sum(-1) / np.maximum(n, 1), 0.0)
    ub = np.where(n > 0, np.where(known, u, 0.0).sum(-1) / np.maximum(n, 1), 0.0)
    dx = np.where(known, x - xb[..., None], 0.0)
    return (dx * dx).sum(-1), (dx * np.where(known, u - ub[..., None], 0.0)).sum(-1)


def _shrink(sxx, sxy, pool, lam2):
    """Declive do atleta encolhido para o da equipa; sem equipa, o do atleta; sem nenhum, NaN (segmento da extremidade)."""
    own = np.where(sxx > 0, sxy / np.where(sxx > 0, sxx, 1), np.nan)
    return np.where(np.isfinite(pool), (sxy + lam2 * np.nan_to_num(pool)) / (sxx + lam2), own)


def p2_correction(m: pd.DataFrame, cfg: Config) -> np.ndarray:
    """Correção log por rep: w·(log d + log ritmo interpolado − estrutural do acumulado), w = `_weight`, nas reps de tipo (estilo,
    distância, curso) sem nenhuma rep de treino plausível do atleta em dias anteriores e com ≥ 1 distância conhecida
    no mesmo estilo e curso (âncoras: `_anchors`); 0 nas outras."""
    day = day_number(m)
    t = day - day.min()
    T = int(t.max()) + 1
    g, groups = pd.factorize(pd.MultiIndex.from_arrays([m["atleta"], m["estilo"], m["curso"]]))
    dists = np.sort(m["dist"].unique().astype(float))
    j = np.searchsorted(dists, m["dist"].to_numpy(float))
    ok, pl = _anchors(m, cfg), m["plausible"].to_numpy(bool)
    swum = np.zeros((len(groups), len(dists), T))
    np.add.at(swum, (g[pl], j[pl], t[pl]), 1)
    swum = (np.cumsum(swum, 2) - swum) > 0  # tipo já nadado (qualquer rep plausível) em dias anteriores
    S, C = np.zeros((len(groups), len(dists), T)), np.zeros((len(groups), len(dists), T))
    np.add.at(S, (g[ok], j[ok], t[ok]), _structural_pace(m)[ok])
    np.add.at(C, (g[ok], j[ok], t[ok]), 1)
    seen = C > 0
    N = np.cumsum(seen, 2) - seen  # dias com reps (atleta, estilo, curso, distância) estritamente anteriores
    S, C = np.cumsum(S, 2) - S, np.cumsum(C, 2) - C  # dias estritamente anteriores
    known = C > 0
    u = np.where(known, S / np.where(known, C, 1), 0.0)
    sxx, sxy = _slope_sums(np.log(dists)[None, :, None].swapaxes(1, 2), u.swapaxes(1, 2), known.swapaxes(1, 2))  # (G, T)
    tot = sxx.sum(0)
    pool = np.where(tot > 0, sxy.sum(0) / np.where(tot > 0, tot, 1), np.nan)  # (T,)
    a, ath = pd.factorize(groups.get_level_values(0))
    axx, axy = np.zeros((len(ath), T)), np.zeros((len(ath), T))
    np.add.at(axx, a, sxx)
    np.add.at(axy, a, sxy)
    slope = _shrink(axx, axy, pool[None, :], cfg.lam2)  # (atleta, T)
    rows = np.flatnonzero(~swum[g, j, t] & known[g, :, t].any(1))
    out = np.zeros(len(m))
    struct, dist = m["structural"].to_numpy(float), m["dist"].to_numpy(float)
    for r in rows:
        kn = known[g[r], :, t[r]]
        pace = interpolate_monotone(dict(zip(dists[kn], np.exp(u[g[r], kn, t[r]]))), dist[r], slope[a[g[r]], t[r]])
        out[r] = _weight(cfg, N[g[r], kn, t[r]].sum()) * (math.log(dist[r] * pace) - struct[r])
    return out


def _weight(cfg: Config, n_days) -> float:
    """Peso do perfil do atleta face ao estrutural do acumulado: w2·n/(n + κ), n = dias de evidência no estilo × curso."""
    return cfg.w2 * (n_days / (n_days + cfg.kappa) if cfg.kappa > 0 else 1.0)


# ---------- pacote 3 ----------

def _offsets(athlete_profile: np.ndarray, team_profiles: np.ndarray, key: int):
    """Diferença habitual atleta − cada um (média do log-ritmo nos tipos que os dois têm, sem `key`), a sua variância
    entre tipos e o nº de tipos comuns. Perfis: log-ritmo estrutural médio por tipo, NaN = sem reps."""
    common = ~np.isnan(team_profiles) & ~np.isnan(athlete_profile)
    common[:, key] = False
    d = np.where(common, athlete_profile - team_profiles, 0.0)
    c = common.sum(1)
    off = d.sum(1) / np.maximum(c, 1)
    var = np.where(common, (d - off[:, None]) ** 2, 0.0).sum(1) / np.maximum(c, 1)
    return np.where(c > 0, off, np.nan), var, c


def peer_fill(series_key: int, peers_reps: np.ndarray, offset: np.ndarray, weights: np.ndarray | None = None) -> float:
    """Ritmo (s/m) do atleta no tipo `series_key` a partir dos colegas que o fizeram: média (pesada por `weights`) do
    log-ritmo estrutural de cada colega no tipo (`peers_reps`: linhas = colegas, colunas = tipos, NaN = sem reps) mais a
    diferença habitual atleta − colega (`offset`; NaN = sem tipos comuns, fica de fora). NaN sem nenhum colega."""
    w = np.ones(len(offset)) if weights is None else np.asarray(weights, float)
    v = peers_reps[:, series_key] + offset
    ok = ~np.isnan(v) & (w > 0)
    return float(np.exp(np.average(v[ok], weights=w[ok]))) if ok.any() else math.nan


def similar_profile_prior(athlete_profile: np.ndarray, team_profiles: np.ndarray, key: int, same_group: np.ndarray,
                          cfg: Config = Config()) -> tuple[float, float]:
    """(mu, sigma) do log-ritmo estrutural do atleta no tipo `key`. `team_profiles` = os outros atletas (linhas),
    `same_group` = colega do mesmo grupo de treino. Cada um com o tipo e ≥ 1 tipo comum dá o seu ritmo + a diferença
    habitual (`peer_fill`) e pesa 1/σ², σ² = max(var das diferenças, τ²)·(1 + 1/c), c = tipos comuns: quem difere do
    atleta por um desvio constante (perfil semelhante) pesa mais do que quem ora é mais rápido ora mais lento; não é a
    média da equipa. sigma² = (N + 1)/(2·Σ pesos), N = colegas usados: a var das diferenças é metade do atleta e metade
    do colega, e a do atleta (o seu perfil) é comum a todos os desvios e não cai com N (1/Σ pesos caía; afinação t1).
    Com colegas do grupo que fizeram o tipo, só eles; senão a equipa, com + τ_g² (outros grupos respondem diferente:
    intervalo largo). (NaN, inf) sem ninguém."""
    off, var, c = _offsets(athlete_profile, team_profiles, key)
    ok = (c > 0) & ~np.isnan(team_profiles[:, key])
    if not ok.any():
        return math.nan, math.inf
    w = 1 / (np.maximum(var, cfg.tau ** 2) * (1 + 1 / np.maximum(c, 1)))
    peers = ok & same_group
    use = peers if peers.any() else ok
    mu = math.log(peer_fill(key, team_profiles[use], off[use], w[use]))
    return mu, math.sqrt((use.sum() + 1) / (2 * w[use].sum()) + (0.0 if peers.any() else cfg.tau_g ** 2))


def p3_correction(m: pd.DataFrame, cfg: Config) -> tuple[np.ndarray, np.ndarray]:
    """(correção log, variância log acrescentada) por rep. Tipo = (estilo, curso, distância); perfis = log-ritmo
    estrutural médio (`_structural_pace`) das reps de treino plausíveis de dias anteriores, de todos os atletas
    (horizonte dia: o próprio dia fica de fora, também o dos colegas). Incerteza do estrutural do acumulado num tipo com
    n dias do atleta: σa² = σ0²·κ3/(n + κ3) (κ3 = 0: σ0² só com n = 0). Peso do prior w = σa²/(σa² + sigma²), correção
    w·(log d + mu − estrutural) e variância w·sigma²; 0 sem prior."""
    t = day_number(m)
    t = t - t.min()
    a, ath = pd.factorize(m["atleta"])
    k, keys = pd.factorize(pd.MultiIndex.from_arrays([m["estilo"], m["curso"], m["dist"]]))
    grp = pd.Series(m["grupo"].to_numpy()).groupby(a).first().to_numpy()
    pl = m["plausible"].to_numpy(bool)
    S, C = np.zeros((int(t.max()) + 1, len(ath), len(keys))), np.zeros((int(t.max()) + 1, len(ath), len(keys)))
    np.add.at(S, (t[pl], a[pl], k[pl]), _structural_pace(m)[pl])
    np.add.at(C, (t[pl], a[pl], k[pl]), 1)
    N = np.cumsum(C > 0, 0) - (C > 0)  # dias do atleta com reps do tipo, estritamente anteriores
    S, C = np.cumsum(S, 0) - S, np.cumsum(C, 0) - C
    prof = np.where(C > 0, S / np.where(C > 0, C, 1), np.nan)
    corr, var = np.zeros(len(m)), np.zeros(len(m))
    logd, struct, idx = np.log(m["dist"].to_numpy(float)), m["structural"].to_numpy(float), np.arange(len(ath))
    for (ai, ti, ki), r in pd.Series(np.arange(len(m))).groupby([a, t, k]).indices.items():
        n = N[ti, ai, ki]
        s0 = cfg.sigma0 ** 2 * (cfg.kappa3 / (n + cfg.kappa3) if cfg.kappa3 > 0 else float(n == 0))
        if s0 == 0:
            continue
        others = idx != ai
        mu, sigma = similar_profile_prior(prof[ti, ai], prof[ti][others], ki, grp[others] == grp[ai], cfg)
        if math.isnan(mu):
            continue
        w = s0 / (s0 + sigma ** 2)
        corr[r] = w * (logd[r] + mu - struct[r])
        var[r] = w * sigma ** 2
    return corr, var


# ---------- modelo ----------

def apply(m: pd.DataFrame, corr: np.ndarray, term: str, var: np.ndarray | None = None) -> pd.DataFrame:
    """Referência + peça: média, sd, lo e hi escalados por exp(corr) e o termo da peça somado (os termos somam o log).
    `var` (log) alarga o intervalo: sd e as distâncias de lo/hi à média × √(1 + var/(sd/média)²), lineares como os
    quantis t do v1 (q = média + sd·t; o alargamento log dava lo NaN com lo ≤ 0, afinação t1)."""
    out = m.copy()
    e = np.exp(corr)
    for c in SCALE:
        out[c] = m[c].to_numpy(float) * e
    out[term] = m[term].to_numpy(float) + corr
    if var is not None:
        wide = var > 0
        f = np.sqrt(1 + var / np.where(wide, m["sd"].to_numpy(float) / m["mean"].to_numpy(float), 1) ** 2)
        mean = out["mean"].to_numpy(float)
        out["sd"] = out["sd"].to_numpy(float) * f
        for c in ("lo", "hi"):
            x = out[c].to_numpy(float)
            out[c] = np.where(wide, mean + (x - mean) * f, x)
    return out


def predict(m: pd.DataFrame, cfg: Config) -> pd.DataFrame:
    """Previsão dia de todas as reps de `m` (entrada de `inputs`, com as colunas da referência): referência + pacotes."""
    if cfg.p1:
        m = apply(m, p1_correction(m, cfg), "set")
    if cfg.p2:
        m = apply(m, p2_correction(m, cfg), "structural")
    if cfg.p3:
        corr, var = p3_correction(m, cfg)
        m = apply(m, corr, "structural", var)
    return m


class Overlay:
    """Cadeia de peças como `Model` do causality.py (fugas = 0 é critério (g))."""

    def __init__(self, *cfgs: Config):
        self.cfgs, self.name = cfgs, "v3"

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        if horizon != DIA:
            raise ValueError("o modelo v3 só tem o horizonte dia")
        for c in self.cfgs:
            df = predict(df, c)
        return df[["mean", "lo", "hi"]]


def set_means(set_reps: pd.DataFrame, R: float) -> tuple[float, float]:
    """(D̄, set̄) de uma série do plano do dia, sobre as reps com descanso: os centros que `predict_rep` usa."""
    D = deficit(set_reps["k"], set_reps["rest"], R)
    ok = ~np.isnan(D)
    return (float(D[ok].mean()), float(set_reps["set"].to_numpy(float)[ok].mean())) if ok.any() else (math.nan, math.nan)


def fit_athlete(reps: pd.DataFrame, cfg: Config = Config(), prior: Prior = Prior()) -> AthleteParams:
    """Parâmetros de um atleta a partir das suas reps de dias anteriores ao da previsão (colunas de `inputs`, com as da
    referência). Pacote 1: β = (Σ x̃z̃ + λ·β_equipa)/(Σ x̃² + λ). Pacote 2: ritmo estrutural médio por (estilo, curso,
    distância) das reps de treino plausíveis e declive do perfil (dentro de cada estilo × curso), encolhido."""
    p = AthleteParams()
    _, x, y = _shape(reps, cfg.R)
    p.sxx, p.sxz = float(x @ x), float(x @ y)
    if np.isfinite(prior.beta):
        p.beta = (p.sxz + cfg.lam * prior.beta) / (p.sxx + cfg.lam)
    pl = reps["plausible"].to_numpy(bool)
    p.swum = set(zip(reps["estilo"].to_numpy()[pl], reps["curso"].to_numpy()[pl], reps["dist"].to_numpy(float)[pl]))
    ok = _anchors(reps, cfg)
    u = pd.Series(_structural_pace(reps)[ok]).groupby([reps["estilo"].to_numpy()[ok], reps["curso"].to_numpy()[ok], reps["dist"].to_numpy(float)[ok]]).mean()
    sxx = sxy = 0.0
    days = reps[ok].groupby(["estilo", "curso", "dist"])["data"].nunique().groupby(level=[0, 1]).sum()
    for (e, c), s in u.groupby(level=[0, 1]):
        p.pace[(e, c)] = {float(d): float(np.exp(v)) for (_, _, d), v in s.items()}
        p.days[(e, c)] = int(days[(e, c)])
        xx, xy = _slope_sums(np.log(s.index.get_level_values(2).to_numpy(float)), s.to_numpy(), np.ones(len(s), bool))
        sxx, sxy = sxx + float(xx), sxy + float(xy)
    p.slope = float(_shrink(np.array(sxx), np.array(sxy), np.array(prior.slope), cfg.lam2))
    return p


def predict_rep(params: AthleteParams, rep: dict, cfg: Config = Config()) -> tuple[float, float, float]:
    """(mean, lo, hi) de uma rep do dia: a da referência (`mean`, `lo`, `hi`, termos `set` e `structural`) com as peças
    de `cfg`. Pacote 1 precisa de `k`, `rest` e dos centros da série (`D_mean`, `set_mean`, de `set_means`)."""
    corr = 0.0
    D = float(deficit(rep["k"], rep["rest"], cfg.R))
    if cfg.p1 and np.isfinite(params.beta) and np.isfinite(D):
        corr += params.beta * (D - rep["D_mean"]) - (rep["set"] - rep["set_mean"])
    known = params.pace.get((rep["estilo"], rep["curso"]), {})
    if cfg.p2 and known and (rep["estilo"], rep["curso"], float(rep["dist"])) not in params.swum:
        w = _weight(cfg, params.days[(rep["estilo"], rep["curso"])])
        corr += w * (math.log(rep["dist"] * interpolate_monotone(known, rep["dist"], params.slope)) - rep["structural"])
    e = math.exp(corr)
    return rep["mean"] * e, rep["lo"] * e, rep["hi"] * e


# ---------- corrida (harness, nunca em CI) ----------

FACTORS = ",".join(rf'"{t}":([-0-9.eE+]+)' for t in TERMS)
FILES = ("ml/src/aquastats_ml/v3_model.py", "ml/src/aquastats_ml/v3_eval.py", "ml/src/aquastats_ml/export6.py", "apps/web/scripts/ml-v1-gerador6.ts")


def site_rest(df: pd.DataFrame, ds: dict) -> np.ndarray:
    """Descanso planeado de cada rep de `df` com a entrada do site (pré-registo v3, Adenda A2), alinhado com `df["id"]`:
    max(0, ciclo − ritmo causal), sem grelha. Ciclo = `sendOffSeconds` do segmento da série (a ponte tem um por bloco),
    NaN com `noSendOff`. Ritmo = tempo médio do atleta nos TimeLogs com tempo (plausíveis ou não, como as `TeamData.rows`
    do TS) de dias estritamente anteriores, com a mesma distância × estilo × piscina; sem nenhum → NaN. `ds` = Dataset
    JSON da ponte (`<config>/<semente>.json`), nunca o `descanso` do `_g6.csv`."""
    blocks = pd.DataFrame([(w["id"], w["date"], w["course"], b["id"], b["noSendOff"], b["segments"][0]["sendOffSeconds"],
                            b["segments"][0]["distanceM"]) for w in ds["workouts"] for b in w["blocks"]],
                          columns=["workoutId", "data", "curso", "blockId", "sem", "ciclo", "dist"])
    logs = pd.DataFrame(ds["timeLogs"], columns=["id", "workoutId", "blockId", "athleteId", "mm", "ss", "cc", "stroke"])
    cs = logs["mm"] * 6000 + logs["ss"] * 100 + logs["cc"]  # toCentiseconds; 0 = sem tempo (hasClockTime)
    t = logs[cs > 0].assign(t=cs[cs > 0] / 100).merge(blocks, on=["workoutId", "blockId"], how="left", validate="many_to_one")
    key = ["athleteId", "dist", "stroke", "curso"]
    dia = t.groupby(key + ["data"])["t"].agg(["sum", "count"])
    antes = dia.groupby(level=key).cumsum() - dia  # só dias anteriores: o próprio dia fica de fora
    t = t.join((antes["sum"] / antes["count"].where(antes["count"] > 0)).rename("ritmo"), on=key + ["data"])
    rest = np.maximum(0.0, t["ciclo"].where(~t["sem"].astype(bool)).to_numpy(float) - t["ritmo"].to_numpy(float))
    return pd.Series(rest, index=t["id"].to_numpy()).reindex(df["id"]).to_numpy(float)


def inputs(df: pd.DataFrame, pred: pd.DataFrame, g6: pd.DataFrame, rest: np.ndarray | None = None) -> pd.DataFrame:
    """Entrada do modelo alinhada com `df` (`<s>_reps.csv` do TS): previsão dia do v1 (`<s>_pred.csv`) com os termos de
    `factors`; do `<s>_g6.csv` a posição e o descanso planeado (alvo = 5·⌊descanso/5⌋ em Z1/Z2 e 10·⌊descanso/10⌋ em Z3,
    Adenda A1 P5: sai o ruído U[0; 3) s; nunca a saída nem o descanso realizados). `rest` (alinhado com `df`) troca o
    alvo pelo descanso do site (`site_rest`, Adenda A2): a entrada do v3.0 final."""
    v = pred[(pred["preditor"] == V1) & (pred["horizonte"] == DIA)].set_index("rep").reindex(df["id"])
    terms = v["factors"].str.extract(FACTORS).astype(float).set_axis(TERMS, axis=1)
    g = g6.set_index("id").reindex(df["id"])
    step = np.where(g["zona"].to_numpy() == "Z3", 10, 5)
    m = pd.DataFrame({"id": df["id"].to_numpy(), "data": df["data"].to_numpy(), "atleta": df["atleta"].to_numpy(),
                      "timeS": df["timeS"].to_numpy(float), "plausible": df["plausible"].to_numpy(bool),
                      "set_id": df["id"].str.rsplit("-", n=1).str[0].to_numpy(), "k": g["rep"].to_numpy(float) - 1,
                      "rest": step * np.floor(g["descanso"].to_numpy(float) / step) if rest is None else np.asarray(rest, float),
                      "dist": df["distância"].to_numpy(float),
                      "estilo": df["estilo"].to_numpy(), "curso": df["piscina"].to_numpy(), "grupo": df["grupo"].to_numpy(),
                      **{c: v[c].to_numpy(float) for c in ("mean", "sd", "df", "lo", "hi")},
                      **{c: terms[c].to_numpy() for c in TERMS}}, index=df.index)
    if m[["mean", "k", *TERMS]].isna().any().any():
        raise ValueError("reps do TS sem previsão dia do v1, sem termos ou sem rep do gerador (junção por id incompleta)")
    return m


def _pred(m: pd.DataFrame, df: pd.DataFrame, name: str) -> pd.DataFrame:
    """Previsões no formato de `h1.v1_pred` (quantis t: q_τ = mean + sd·t_df⁻¹(τ)), como as do v1."""
    p = pd.DataFrame({"rep": m["id"], "preditor": name, "horizonte": DIA, **{c: m[c] for c in ("mean", "lo", "hi", "sd", "df")}})
    return h1.v1_pred(p, df, DIA, name)


def _compact(f: pd.DataFrame) -> pd.DataFrame:
    """Menos memória para as 15 sementes: id → inteiro (único na semente), data → datetime, repetidos → referências."""
    f["id"] = pd.factorize(f["id"])[0]
    f["data"] = pd.to_datetime(f["data"])
    for c in ("atleta", "model", "horizon", "cell"):
        f[c] = f[c].astype("category").astype(object)
    return f


def run_seed(job: tuple) -> dict:
    """`site` = entrada do site (Adenda A2, `site_rest`): a cadeia corre sobre ela e a mesma cadeia sobre o alvo exato
    fica no frame como "alvo" (o relato compara as duas)."""
    g6, config, seed, chain, names, site = job
    t0 = time.time()
    g = pd.read_csv(g6 / f"{seed}_g6.csv", usecols=["atleta", "data", "sessao", "turno", "serie", "rep", "distancia", "estilo", "zona", "descanso", "id"])
    df = pd.read_csv(g6 / config / f"{seed}_reps.csv")
    g["grupo"] = _atleta(g).map(df.groupby("atleta")["grupo"].first())  # param 27 (AthleteInfo.group), só para o S3
    pred = pd.read_csv(g6 / config / f"{seed}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"])
    m = inputs(df, pred, g)
    preds = {V1: _pred(m, df, V1)}
    if site:
        alvo = m
        for cfg in chain:
            alvo = predict(alvo, cfg)
        preds["alvo"] = _pred(alvo, df, "alvo")
        m = inputs(df, pred, g, rest=site_rest(df, json.loads((g6 / config / f"{seed}.json").read_text(encoding="utf-8"))))
        del alvo
    del pred
    t1 = time.time()
    cur = m
    for cfg, name in zip(chain, names):
        cur = predict(cur, cfg)
        preds[name] = _pred(cur, df, name)
    t2 = time.time()
    leaks = check_causality(Overlay(*chain), m, DIA)
    t3 = time.time()
    f = v3_eval.frame(df, preds, pd.Series(v3_eval.cells(g).to_numpy(), index=g["id"]), seed)
    f["s2"] = f["id"].isin(set(g.loc[v3_eval.s2(g).to_numpy(), "id"]))
    f["s3"] = f["id"].isin(set(g.loc[v3_eval.s3(g).to_numpy(), "id"]))
    f = _compact(f)
    return {"seed": seed, "frame": f, "leaks": len(leaks), "examples": leaks[:5], "reps": len(df),
            "seconds": {"read": round(t1 - t0, 1), "model": round(t2 - t1, 1), "causality": round(t3 - t2, 1), "frame": round(time.time() - t3, 1)}}


def holm8(p_this: float, p_before: list[float]) -> dict:
    """p cru, Bonferroni 0,05/8 (decide, §7) e Holm m = 8 dos testes da família já corridos (os por correr contam p = 1)."""
    ps = [*p_before, p_this] + [1.0] * (v3_eval.FAMILY - len(p_before) - 1)
    return {"p": p_this, "pBonferroni": min(1.0, v3_eval.FAMILY * p_this), "pHolm": float(holm(ps)[len(p_before)]),
            "limiar": 0.05 / v3_eval.FAMILY, "anteriores": p_before}


def _cfg(s: str | None) -> Config | None:
    return Config(**json.loads(s)) if s else None


def _log(runs: Path, *args, **kw) -> None:
    """runlog.append com JSON estrito (numpy → float, NaN → null: o runs.ts lê o ficheiro com JSON.parse)."""
    runlog.append(json.loads(json.dumps(runlog.record(*args, **kw), default=float), parse_constant=lambda _: None), runs)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Pacotes 1–3 do v3 sobre a ponte do gerador 6.0 (pré-registo v3 §3).")
    ap.add_argument("--pacote", type=int, required=True, choices=[1, 2, 3])
    ap.add_argument("--seeds", required=True, choices=["tune5", "dev5"])
    ap.add_argument("--g6", required=True)
    ap.add_argument("--config", default="max-dn")  # referência v1.0.1 (Adenda A1, runs.jsonl l.63)
    ap.add_argument("--cfg", required=True, help="Config do candidato (JSON), p.ex. '{\"p1\": true, \"R\": 60}'")
    ap.add_argument("--acum", default="", help="Config do acumulado aceite antes deste pacote (JSON); vazio = v1.0.1")
    ap.add_argument("--save", required=True)
    ap.add_argument("--nota", default="", help="o que mudou nesta corrida")
    ap.add_argument("--p-antes", default="", help="p DM-HLN crus dos testes da família já decididos (vírgulas)")
    ap.add_argument("--workers", type=int, default=5)
    a = ap.parse_args()
    g6, root = Path(a.g6), Path(__file__).resolve().parents[3]
    runs = root / "docs" / "ml" / "runs.jsonl"
    seeds = list(SEED_SETS[a.seeds])
    cand, acum = _cfg(a.cfg), _cfg(a.acum)
    chain = [c for c in (acum, cand) if c]
    names = ["acumulado", "candidato"] if acum else ["candidato"]
    ref = "acumulado" if acum else V1
    experiment = f"v3-pacote{a.pacote}"
    sha = {p: v3_eval._committed_sha(root, p) for p in (*FILES, v3_eval.GERADOR6)}
    man = json.loads((g6 / a.config / f"manifest_{seeds[0]}-{seeds[-1]}.json").read_text(encoding="utf-8"))
    if man["seeds"] != seeds or man["predictors"] != [V1] or man["generatorSha256"] != sha[v3_eval.GERADOR6] or any(x["violations"] for x in man["perSeed"]):
        raise SystemExit("manifest do v1 não é a corrida v1.0.1 destas sementes sobre o gerador 6.0 congelado, com 0 fugas")
    base = dict(generator="6.0", prefix="", experiment=experiment, kind="decisao" if a.seeds == "dev5" else "afinacao",
                config=a.config, cfg=asdict(cand), acum=asdict(acum) if acum else None, nota=a.nota,
                sha256={p: sha[p] for p in FILES})
    if a.seeds == "dev5":
        check_dev_once(experiment, seeds, runs)
        _log(runs, a.seeds, seeds, a.save, sha[v3_eval.GERADOR6], status="inicio", **base)
    try:
        jobs = [(g6, a.config, s, chain, names, False) for s in seeds]
        with ProcessPoolExecutor(min(a.workers, len(seeds))) as ex:
            out = list(ex.map(run_seed, jobs))
        f = pd.concat([o.pop("frame") for o in out], ignore_index=True)
        v1_leak = sum(x["violations"] for x in man["perSeed"])
        leak = v1_leak + sum(o["leaks"] for o in out)
        total = v3_eval.evaluate(f, "candidato", ref)
        if a.pacote in (2, 3):
            sub = v3_eval.evaluate(f[f[f"s{a.pacote}"]], "candidato", ref)
            dec = v3_eval.decide_subset(sub, total, leak)
        else:
            sub, dec = None, v3_eval.decide(total, leak)
        p_before = [float(x) for x in a.p_antes.split(",") if x]
        res = {"decisao": dec, "dm": holm8((sub or total)["dm"]["p"], p_before), "total": total, f"S{a.pacote}": sub,
               "fugas": {"v1": v1_leak, "v3": sum(o["leaks"] for o in out), "exemplos": [e for o in out for e in o["examples"]][:5]},
               "perSeed": out}
    except BaseException as e:
        if a.seeds == "dev5":
            _log(runs, a.seeds, seeds, a.save, sha[v3_eval.GERADOR6], status="aborted", reason=repr(e)[:200], **base)
        raise
    (g6 / "v3").mkdir(exist_ok=True)
    (g6 / "v3" / f"{a.save}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1, default=float), encoding="utf-8")
    _log(runs, a.seeds, seeds, a.save, sha[v3_eval.GERADOR6], status="feito", ganho=dec["ganho"], reasons=dec["reasons"],
         dm=res["dm"], cells=(sub or total)["cells"], totalCells=total["cells"] if sub else None, fugas=res["fugas"], perSeed=out, **base)
    print(json.dumps({"ganho": dec["ganho"], "reasons": dec["reasons"], "dm": res["dm"], "fugas": res["fugas"]["v3"],
                      "cells": {c: {k: v[k] for k in ("n", "dmape", "lo", "hi", "dcrps_hi", "cob_test", "cob_ref", "cob_testV1", "cob_v1")}
                                for c, v in (sub or total)["cells"].items()}}, ensure_ascii=True, indent=1, default=float))
