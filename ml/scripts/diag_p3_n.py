"""Diagnóstico 2 da afinação v3-p3 (tune5, sem decisão): o prior dos colegas do grupo também ajuda nas reps S3 de um tipo
(estilo, curso, distância) que o atleta já nadou em n dias anteriores? Δ = correção com peso 1 em todas as reps com prior
(σ0 = 10, κ3 = 1e12: σa² ≈ σ0² seja qual for n; o recurso à equipa, sigma² ≥ τ_g² = 100, fica de fora);
e = log(y / acumulado);
w* = Σ e·Δ / Σ Δ² por célula × n. Teto (dentro da amostra, com o w* de cada célula × n): ΔMAPE no S3 da célula.
Uso (de ml/): `python scripts/diag_p3_n.py ../.local/ml/g6`."""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from aquastats_ml import v3_eval
from aquastats_ml import v3_model as v
from aquastats_ml.seeds import SEED_SETS

ACUM = v.Config(p1=True, R=60, lam=100)
FULL = v.Config(p3=True, sigma0=10.0, kappa3=1e12, tau=0.02, tau_g=10.0)


def seed(job):
    g6, s = job
    g = pd.read_csv(g6 / f"{s}_g6.csv", usecols=["atleta", "data", "sessao", "turno", "serie", "rep", "distancia", "estilo", "zona", "descanso", "id"])
    df = pd.read_csv(g6 / "max-dn" / f"{s}_reps.csv")
    g["grupo"] = v._atleta(g).map(df.groupby("atleta")["grupo"].first())
    pred = pd.read_csv(g6 / "max-dn" / f"{s}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"])
    m = v.inputs(df, pred, g)
    a = v.predict(m, ACUM)
    d, s2 = v.p3_correction(a, FULL)
    t = v.day_number(m)
    key = ["atleta", "estilo", "curso", "dist"]
    k = m[key].assign(t=t)
    u = k[m["plausible"].to_numpy(bool)].drop_duplicates().sort_values("t")
    u["n"] = u.groupby(key).cumcount() + 1
    n = pd.merge_asof(k.reset_index().sort_values("t"), u, on="t", by=key, allow_exact_matches=False).set_index("index")["n"]
    y = m["timeS"].to_numpy(float)
    mean = a["mean"].to_numpy(float)
    cell = pd.Series(v3_eval.cells(g).to_numpy(), index=g["id"]).reindex(m["id"]).to_numpy()
    s3 = m["id"].isin(set(g.loc[v3_eval.s3(g).to_numpy(), "id"])).to_numpy() & m["plausible"].to_numpy(bool)
    out = pd.DataFrame({"cell": cell, "n": n.reindex(m.index).fillna(0).to_numpy(int), "d": d, "fogo": (s2 > 0) & (s2 < 1),
                        "e": np.log(y / mean), "y": y, "mean": mean})
    return out[s3]


def bucket(n):
    return np.select([n == 0, n == 1, n == 2, n <= 5], ["0", "1", "2", "3-5"], "6+")


if __name__ == "__main__":
    g6 = Path(sys.argv[1])
    with ProcessPoolExecutor(5) as ex:
        f = pd.concat(ex.map(seed, [(g6, s) for s in SEED_SETS["tune5"]]), ignore_index=True)
    f["b"] = bucket(f["n"].to_numpy())
    k = f[f["fogo"]].copy()
    w = k.groupby(["cell", "b"]).apply(lambda x: (x["e"] * x["d"]).sum() / (x["d"] ** 2).sum(), include_groups=False).rename("w_opt")
    k = k.join(w, on=["cell", "b"])
    ape0 = np.abs(k["mean"] - k["y"]) / k["y"] * 100
    k["dape"] = np.abs(k["mean"] * np.exp(k["w_opt"] * k["d"]) - k["y"]) / k["y"] * 100 - ape0
    t = k.groupby(["cell", "b"]).agg(n=("d", "size"), delta=("d", "mean"), sd_delta=("d", "std"), vies_acum=("e", "mean"), dAPE_wopt=("dape", "mean"))
    t[["delta", "sd_delta", "vies_acum"]] *= 100
    t = t.join(w)
    pd.set_option("display.width", 200)
    print(t.round(4).to_string())
    tot = f.groupby("cell").size()
    print("S3 com prior / total por célula:", {c: f"{int(k[k['cell'] == c].shape[0])}/{int(tot[c])}" for c in tot.index})
    print("teto ΔMAPE S3 (pp, w* por célula × n):", (k.groupby("cell")["dape"].sum() / tot).round(4).to_dict())
    print("teto só n = 0:", (k[k["b"] == "0"].groupby("cell")["dape"].sum() / tot).round(4).to_dict())
