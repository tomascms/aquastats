"""Avaliador do torneio v4 (concorrente = v4.0 ou candidato B, referência v3.0): um clube por semente, 24 células de
`g7_formato.CELL_ORDER`, horizonte dia decide, os outros só relatam. Só usa colunas observáveis (nunca `verdade`,
`capacidade`, `limpa`, `deviaFazer`). ΔMAPE = ape − ape_b (teste − referência): negativo = o teste é melhor."""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from .fallback import with_fallback
from .g7_formato import CELL_ORDER
from .stats import cluster_bootstrap_bca, dm_hln, holm, week_index

B = "B"  # nome do candidato B nos frames (previsões em <semente>_predB.csv)
DECIDE_H = "dia"
OTHER_H = ("próxima rep", "semana", "mês")  # só relatados
GAIN, CELL_TOL = -0.05, 0.05  # pp: (1) estimativa ≤ −0,05; (3) hi < +0,05
COV_LO, COV_HI, ALPHA = 0.77, 0.83, 0.05
EPS = 1e-12  # só erro de vírgula flutuante nas fronteiras inclusivas da cobertura


def load_club(dir: Path, seed: int, horizon: str, models: list[str]) -> pd.DataFrame:
    """Reps plausíveis do clube `seed` com `cell`, `seed`, `data`, `timeS`, `horizon` e, por modelo m, `m_mean`, `m_lo`,
    `m_hi` (fallback de `fallback.with_fallback`). Rep com fallback vazio em qualquer modelo fica com
    `vazia = True` e as médias de todos os modelos a NaN (`pair` exclui-a, `criteria` conta-a)."""
    dir = Path(dir)
    df = pd.read_csv(dir / f"{seed}_reps.csv", encoding="utf-8").fillna({"sexo": "?", "escalão": "?"})
    pred = pd.read_csv(dir / f"{seed}_pred.csv", encoding="utf-8", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi"])
    pred = pred[pred["horizonte"] == horizon]
    cells = pd.read_csv(dir / "cells.csv", encoding="utf-8").set_index("seed").loc[seed]
    cell = (cells["filosofia"], cells["tamanho"], cells["densidade"])
    if cell not in CELL_ORDER:
        raise ValueError(f"semente {seed}: célula {cell} fora de CELL_ORDER")
    f, drop = None, set()
    for m in models:
        if m == B:
            p = pd.read_csv(dir / f"{seed}_predB.csv", encoding="utf-8")
            p = p[p["horizonte"] == horizon]
        else:
            p = pred[pred["preditor"] == m]
        p = p.set_index("rep").reindex(df["id"])[["mean", "lo", "hi"]].astype(float)
        p.index = df.index
        out = with_fallback(p, df, horizon)
        drop |= set(df.loc[out.index[out["link"] == -1], "id"])
        cols = out[["mean", "lo", "hi"]].add_prefix(f"{m}_")
        f = pd.concat([df.loc[out.index, ["id", "data", "timeS"]], cols], axis=1) if f is None else f.join(cols)
    f = f.reset_index(drop=True)
    f["vazia"] = f["id"].isin(drop)  # as vazias ficam como linhas (médias NaN), contadas por `criteria`
    f.loc[f["vazia"], [c for c in f.columns if c.endswith(("_mean", "_lo", "_hi"))]] = np.nan
    f["seed"], f["horizon"] = seed, horizon
    f["cell"] = pd.Series([cell] * len(f), dtype=object)
    return f


def leaks_from_manifests(dir: Path, seeds, label: str) -> int:
    """Fugas do preditor `label` nas `seeds`: Σ fugasTempo + fugasAtletas.rep + fugasAtletas.dia, sobre todos os
    manifest_*.json da pasta. Semente sem entrada = erro (não se assume 0)."""
    got = {}
    for p in sorted(Path(dir).glob("manifest_*.json")):
        for e in json.loads(p.read_text(encoding="utf-8")).get("perSeed", []):
            if e["seed"] in got:
                raise ValueError(f"semente {e['seed']} em mais de um manifest (último: {p.name})")
            got[e["seed"]] = e["preditores"][label]
    falta = [s for s in seeds if s not in got]
    if falta:
        raise ValueError(f"sem manifest para as sementes {falta}")
    return int(sum(got[s]["fugasTempo"] + got[s]["fugasAtletas"]["rep"] + got[s]["fugasAtletas"]["dia"] for s in seeds))


def pair(f: pd.DataFrame, test: str, ref: str, horizon: str = DECIDE_H) -> pd.DataFrame:
    """Reps do par (teste, referência) com `ape`, `ape_b` (%) e `cluster = seed` (o clube), como em `h1.pair`."""
    k = f[f["horizon"] == horizon] if "horizon" in f else f
    if "vazia" in k:
        k = k[~k["vazia"].astype(bool)]
    k = k.dropna(subset=[f"{test}_mean", f"{ref}_mean"]).copy()
    y = k["timeS"].to_numpy(float)
    k["ape"] = (k[f"{test}_mean"] - y).abs() / y * 100
    k["ape_b"] = (k[f"{ref}_mean"] - y).abs() / y * 100
    k["cluster"] = k["seed"]
    return k


def _cov(k: pd.DataFrame, test: str) -> float:
    y = k["timeS"].to_numpy(float)
    return float(np.mean((y >= k[f"{test}_lo"].to_numpy(float)) & (y <= k[f"{test}_hi"].to_numpy(float))))  # NaN = não coberta


def criteria(f: pd.DataFrame, test: str, leaks: int, ref: str = "v3.0") -> dict:
    """Critérios (0)–(4) no horizonte dia, números em bruto; rep, semana e mês só relatados em `outros`."""
    k = pair(f, test, ref)
    d = k["ape"] - k["ape_b"]
    est, lo, hi = cluster_bootstrap_bca(d, k["cluster"])
    stat, p = dm_hln(d, week_index(k["data"]))
    cells, failed = {}, []
    by_cell = dict(tuple(k.groupby("cell"))) if len(k) else {}
    for c in CELL_ORDER:
        g = by_cell.get(c)
        # célula sem reps ou com 1 só clube: o jackknife do BCa não existe, hi = NaN e a célula falha
        ok = g is not None and g["cluster"].nunique() >= 2
        cells[c] = cluster_bootstrap_bca(g["ape"] - g["ape_b"], g["cluster"])[2] if ok else float("nan")
        if not cells[c] < CELL_TOL:
            failed.append(c)
    cov = _cov(k, test)
    fd = f[f["horizon"] == DECIDE_H] if "horizon" in f else f
    vz = fd[fd["vazia"].astype(bool)] if "vazia" in fd else fd.iloc[:0]
    vazias = {c: int(n) for c, n in vz.groupby("cell").size().items()}
    outros = {}
    for h in OTHER_H:
        kh = pair(f, test, ref, h)
        if len(kh):
            dh = kh["ape"] - kh["ape_b"]
            outros[h] = {"n": len(kh), "dmape": float(dh.mean()), "cobertura": _cov(kh, test)}
    return {"leaks": int(leaks), "c0": leaks == 0,
            "dmape": est, "lo": lo, "hi": hi, "c1": bool(hi < 0 and est <= GAIN),
            "dm": {"stat": stat, "p": p},
            "cells": cells, "falhadas": failed, "c3": not failed,
            "cobertura": cov, "c4": bool(COV_LO - EPS <= cov <= COV_HI + EPS),
            "vazias": len(vz), "vaziasPorCelula": vazias, "n": len(k), "clusters": int(k["cluster"].nunique()), "outros": outros}


def decide(results: dict[str, dict]) -> dict:
    """Holm sobre os p brutos de (2) de todos os concorrentes; ganha quem passa (0)–(4)."""
    names = list(results)
    adj = dict(zip(names, holm([results[n]["dm"]["p"] for n in names]))) if names else {}
    out = {}
    for n in names:
        r = results[n]
        c2 = bool(r["dm"]["stat"] < 0 and adj[n] < ALPHA)
        why = []
        if not r["c0"]:
            why.append(f"(0) fugas = {r['leaks']}, exigido 0")
        if not r["c1"]:
            why.append(f"(1) ΔMAPE {r['dmape']} pp com IC hi {r['hi']}: exige hi < 0 e ≤ {GAIN}")
        if not c2:
            why.append(f"(2) DM-HLN stat {r['dm']['stat']}, p ajustado por Holm {adj[n]}: exige stat < 0 e p < {ALPHA}")
        for c in r["falhadas"]:
            why.append(f"(3) célula {c}: hi {r['cells'][c]} não é < +{CELL_TOL} pp")
        if not r["c4"]:
            why.append(f"(4) cobertura {r['cobertura']} fora de [{COV_LO}; {COV_HI}]")
        out[n] = {"ganho": not why, "criteria": {**r, "c2": c2, "p_holm": float(adj[n])}, "reasons": why}
    return out
