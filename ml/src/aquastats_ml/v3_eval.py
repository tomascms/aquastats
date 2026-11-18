"""Avaliador comum do pré-registo v3 (docs/ml/pre-registo-v3.md §2, linhas 31–37): horizonte dia, 4 células R17,
ΔMAPE/ΔCRPS com IC BCa por cluster atleta-na-semente (B = 2000, default_rng(0)), DM-HLN agregado com Bonferroni
0,05/8 (R1), fallback como experiments.md §4.5 e guarda de cobertura R16. Subconjuntos S2/S3/S5 e horizonte mês
ficam para os pacotes 2/3/5/7 (não implementados aqui)."""
import numpy as np
import pandas as pd

from . import h1
from .fallback import with_fallback
from .metrics import coverage
from .stats import cluster_bootstrap_bca, dm_hln, week_index

CELLS = h1.CELLS  # arranque, esparso, tipico, denso
DECIDE_H = h1.DECIDE_H  # "dia" (HORIZONS.day.name no TS)
V1 = h1.V1
ARRANQUE_D, JANELA_D, ESPARSO, DENSO = 14, 28, 400, 1000  # R17
GAIN, MIN_CELLS, FAMILY = 0.05, 3, 8  # (b)/(d) em pp; ≥ 3/4 células; m = 8 da família (§7)
COV_ACUM, COV_V1 = 0.020, 0.030  # R16, em fração (2,0 pp e 3,0 pp)
EPS = 1e-12  # só erro de vírgula flutuante nas fronteiras inclusivas da guarda (como §4.5.4), não é arredondamento


def cells(reps: pd.DataFrame) -> pd.Series:
    """Célula R17 de cada rep com tempo (colunas `atleta`, `data`), pelo historial do atleta **antes** da sua data:
    arranque = < 14 d desde a 1.ª rep cronometrada; senão reps cronometradas nos 28 d anteriores (data − 28 … data − 1):
    esparso < 400, tipico 400–999, denso ≥ 1000. Índice = o de `reps`."""
    day = (pd.to_datetime(reps["data"]).to_numpy("datetime64[D]") - np.datetime64("1970-01-01")).astype(int)
    out = pd.Series("", index=reps.index, dtype=object)
    for _, idx in reps.groupby("atleta").indices.items():
        d = day[idx]
        first = d.min()
        counts = np.bincount(d - first)  # reps por dia desde a 1.ª
        cum = np.concatenate([[0], np.cumsum(counts)])  # cum[k] = reps nos dias first … first + k − 1
        k = d - first
        n28 = cum[k] - cum[np.maximum(k - JANELA_D, 0)]
        out.iloc[idx] = np.where(k < ARRANQUE_D, "arranque", np.where(n28 < ESPARSO, "esparso", np.where(n28 < DENSO, "tipico", "denso")))
    return out


def frame(df: pd.DataFrame, preds: dict[str, pd.DataFrame], cell_of: pd.Series, seed: int) -> pd.DataFrame:
    """Uma semente, horizonte dia: `df` = reps do TS (`<seed>_reps.csv`), `preds` = {modelo: previsões alinhadas com
    `df` (mean, lo, hi, q10, q50, q90; sd/df opcionais)}, `cell_of` = célula R17 por id de rep. Aplica a cadeia de
    fallback (§4.5) e devolve o formato de `h1.frame` (o `h1.pair` serve sem alterações)."""
    rows = []
    for name, p in preds.items():
        out = with_fallback(p, df, DECIDE_H).rename(columns={"df": "tdf"})
        rows.append(pd.concat([df.loc[out.index, ["id", "data", "atleta", "timeS"]], out], axis=1).assign(model=name, horizon=DECIDE_H, seed=seed))
    f = pd.concat(rows, ignore_index=True)
    f["cell"] = f["id"].map(cell_of)
    if f["cell"].isna().any():
        raise ValueError(f"{int(f['cell'].isna().sum())} reps do TS sem célula (junção por id incompleta)")
    return f


def _coverage(f: pd.DataFrame, model: str, k: pd.DataFrame) -> pd.Series:
    """Cobertura do intervalo a 80 % [lo, hi] de `model` por célula, sobre as reps `k` do par (N4); fallback = não coberta."""
    key = ["cell", "seed", "id"]
    m = f[(f["horizon"] == DECIDE_H) & (f["model"] == model)].set_index(key)[["lo", "hi"]].reindex(pd.MultiIndex.from_frame(k[key]))
    hit = pd.Series((k["timeS"].to_numpy(float) >= m["lo"].to_numpy(float)) & (k["timeS"].to_numpy(float) <= m["hi"].to_numpy(float)), index=k.index)
    return hit.groupby(k["cell"]).mean()


def evaluate(f: pd.DataFrame, test: str, ref: str, v1: str = V1) -> dict:
    """Par (test, ref) no horizonte dia: ΔX = X(test) − X(ref) por célula com IC BCa, DM-HLN agregado e as coberturas
    da guarda (test e ref nas reps do par; test e v1 nas reps do par test–v1)."""
    k, empty = h1.pair(f, ref, DECIDE_H, test)
    kv = k if ref == v1 else h1.pair(f, v1, DECIDE_H, test)[0]
    cov = {"test": _coverage(f, test, k), "ref": _coverage(f, ref, k), "testV1": _coverage(f, test, kv), "v1": _coverage(f, v1, kv)}
    out = {}
    for c, g in k.groupby("cell"):
        m, lo, hi = cluster_bootstrap_bca(g["ape"] - g["ape_b"], g["cluster"])
        cm, clo, chi = cluster_bootstrap_bca(g["crps"] - g["crps_b"], g["cluster"])
        out[c] = {"n": len(g), "clusters": int(g["cluster"].nunique()), "mapeTeste": float(g["ape"].mean()),
                  "mapeRef": float(g["ape_b"].mean()), "dmape": m, "lo": lo, "hi": hi, "dcrps": cm, "dcrps_lo": clo, "dcrps_hi": chi,
                  **{f"cob_{n}": float(v.get(c, np.nan)) for n, v in cov.items()}}
    stat, p = dm_hln(k["ape"] - k["ape_b"], week_index(k["data"]))
    return {"test": test, "ref": ref, "v1": v1, "cells": out, "fallbackVazio": empty.to_dict("index"),
            "dm": {"stat": stat, "p": p, "weeks": len(np.unique(week_index(k["data"])))}}


def guard(cells: dict) -> dict:
    """R16: cob(test) ≥ cob(acumulado) − 2,0 pp em ≥ 3/4 células **e** cob(test) ≥ cob(v1.0.1) − 3,0 pp em ≥ 3/4."""
    acum = [c for c in CELLS if c in cells and cells[c]["cob_test"] - cells[c]["cob_ref"] >= -COV_ACUM - EPS]
    v1 = [c for c in CELLS if c in cells and cells[c]["cob_testV1"] - cells[c]["cob_v1"] >= -COV_V1 - EPS]
    ok = len(acum) >= MIN_CELLS and len(v1) >= MIN_CELLS
    return {"ok": ok, "acumulado": acum, "v1": v1,
            "reason": f"guarda R16: ≥ −2,0 pp vs acumulado em {len(acum)}/4 ({', '.join(acum) or '—'}), ≥ −3,0 pp vs v1.0.1 em "
                      f"{len(v1)}/4 ({', '.join(v1) or '—'}); exige ≥ {MIN_CELLS} em cada"}


def decide(ev: dict, leak: int | None) -> dict:
    """"Ganho" (pré-registo l.35): (a)+(b) nas mesmas ≥ 3/4 células, (c) DM-HLN p < 0,05/8 com sinal a favor, (d) IC
    sup. de ΔCRPS < +0,05 pp em ≥ 3/4, (g) 0 fugas (None = não verificada = falha) e a guarda R16. Sem arredondar."""
    p_bonf = min(1.0, FAMILY * ev["dm"]["p"]) if np.isfinite(ev["dm"]["p"]) else float("nan")  # p·8 < 0,05 ⟺ p < 0,05/8 (exato: ×8)
    crit = h1.superiority(ev["cells"], ev["dm"], p_bonf)
    crit["c"]["reason"] = f"(c) DM-HLN estat. {ev['dm']['stat']:.3f}, p {ev['dm']['p']:.4g} (× 8 = {p_bonf:.4g}); exige p < 0,05/8 e estat. < 0"
    crit["g"] = {"ok": leak == 0, "violations": leak,
                 "reason": "(g) fuga não verificada" if leak is None else f"(g) {leak} violações de fuga; exige 0"}
    crit["guarda"] = guard(ev["cells"])
    fails = [v["reason"] for v in crit.values() if not v["ok"]]
    return {"ganho": not fails, "criteria": crit, "reasons": fails}
