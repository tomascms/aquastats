"""Diagnóstico da afinação v3-p2-t2 (mesma config, tune5): ΔAPE no S2 por célula × tipo de correção (sem âncoras,
interpolação, extrapolação abaixo/acima) e viés log(y/pred). Não é corrida nova: decompõe a já registada."""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from aquastats_ml import v3_eval
from aquastats_ml import v3_model as v
from aquastats_ml.baselines import day_number

G6 = Path(r"C:\Users\tcmso\Desktop\app\.local\ml\g6")
ACUM, CAND = v.Config(p1=True, R=60, lam=100), v.Config(p2=True, lam2=1, w2=1, kappa=float(sys.argv[1]) if len(sys.argv) > 1 else 10)


def classes(m):
    day = day_number(m); t = day - day.min(); T = int(t.max()) + 1
    g, groups = pd.factorize(pd.MultiIndex.from_arrays([m["atleta"], m["estilo"], m["curso"]]))
    dists = np.sort(m["dist"].unique().astype(float)); j = np.searchsorted(dists, m["dist"].to_numpy(float))
    ok = m["plausible"].to_numpy(bool)
    C = np.zeros((len(groups), len(dists), T)); np.add.at(C, (g[ok], j[ok], t[ok]), 1)
    known = (np.cumsum(C, 2) - C) > 0
    kn = known[g, :, t]
    has, mine = kn.any(1), known[g, j, t]
    lo = np.where(has, np.argmax(kn, 1), -1); hi = np.where(has, len(dists) - 1 - np.argmax(kn[:, ::-1], 1), -1)
    cls = np.where(mine, "conhecido", np.where(~has, "sem_ancora", np.where(j < lo, "extrap_baixo", np.where(j > hi, "extrap_cima", "interp"))))
    return cls


def seed(s):
    g = pd.read_csv(G6 / f"{s}_g6.csv", usecols=["atleta", "data", "rep", "distancia", "estilo", "zona", "descanso", "id"])
    df = pd.read_csv(G6 / "max-dn" / f"{s}_reps.csv")
    pred = pd.read_csv(G6 / "max-dn" / f"{s}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"])
    m = v.inputs(df, pred, g)
    a = v.predict(m, ACUM); c = v.predict(a, CAND)
    cell = pd.Series(v3_eval.cells(g).to_numpy(), index=g["id"]).reindex(m["id"]).to_numpy()
    s2 = m["id"].isin(set(g.loc[v3_eval.s2(g).to_numpy(), "id"])).to_numpy()
    y = m["timeS"].to_numpy()
    out = pd.DataFrame({"cell": cell, "cls": classes(a), "s2": s2, "plaus": m["plausible"].to_numpy(),
                        "d": (np.abs(c["mean"] - y) - np.abs(a["mean"] - y)).to_numpy() / y * 100,
                        "ra": np.log(y / a["mean"].to_numpy()) * 100, "rc": np.log(y / c["mean"].to_numpy()) * 100,
                        "week": ((pd.to_datetime(m["data"]) - pd.Timestamp("2025-09-01")).dt.days // 7).to_numpy()})
    return out[out["s2"] & out["plaus"]]


if __name__ == "__main__":
    with ProcessPoolExecutor(5) as ex:
        f = pd.concat(ex.map(seed, range(5001, 5006)), ignore_index=True)
    pd.set_option("display.width", 200)
    print(f.groupby(["cell", "cls"]).agg(n=("d", "size"), dAPE=("d", "mean"), vies_acum=("ra", "mean"), vies_cand=("rc", "mean")).round(3))
    print(f.groupby("week").agg(n=("d", "size"), dAPE=("d", "mean")).round(3).T)
