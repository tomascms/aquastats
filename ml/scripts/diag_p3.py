"""Diagnóstico da afinação v3-p3-t1 (tune5, sem decisão): decompõe a correção do pacote 3 por célula × origem do prior
(colegas do grupo / equipa) nas reps S3 plausíveis. Δ = correção com peso 1 (σ0 = 10: w → 1) e sigma² do prior;
e = log(y / acumulado). w* = Σ e·Δ / Σ Δ² é o peso que minimiza o erro quadrático (o t1 usou w ≈ σ0²/(σ0² + sigma²)).
Conta ainda as reps com lo ≤ 0 no v1 (origem do aviso `invalid value in power` do alargamento log). Uso (de ml/):
`python scripts/diag_p3.py ../.local/ml/g6`."""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from aquastats_ml import v3_eval
from aquastats_ml import v3_model as v
from aquastats_ml.seeds import SEED_SETS

ACUM = v.Config(p1=True, R=60, lam=100)
T1 = v.Config(p3=True, sigma0=0.03, kappa3=0.0, tau=0.02, tau_g=0.03)
FULL = v.Config(p3=True, sigma0=10.0, kappa3=0.0, tau=0.02, tau_g=0.03)


def seed(job):
    g6, s = job
    g = pd.read_csv(g6 / f"{s}_g6.csv", usecols=["atleta", "data", "sessao", "turno", "serie", "rep", "distancia", "estilo", "zona", "descanso", "id"])
    df = pd.read_csv(g6 / "max-dn" / f"{s}_reps.csv")
    g["grupo"] = v._atleta(g).map(df.groupby("atleta")["grupo"].first())
    pred = pd.read_csv(g6 / "max-dn" / f"{s}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"])
    m = v.inputs(df, pred, g)
    a = v.predict(m, ACUM)
    d, s2 = v.p3_correction(a, FULL)
    c1, _ = v.p3_correction(a, T1)
    y = m["timeS"].to_numpy(float)
    cell = pd.Series(v3_eval.cells(g).to_numpy(), index=g["id"]).reindex(m["id"]).to_numpy()
    s3 = m["id"].isin(set(g.loc[v3_eval.s3(g).to_numpy(), "id"])).to_numpy()
    src = np.where(s2 == 0, "sem", np.where(s2 >= T1.tau_g ** 2, "equipa", "grupo"))
    out = pd.DataFrame({"cell": cell, "src": src, "d": d, "c1": c1, "e": np.log(y / a["mean"].to_numpy(float)),
                        "ape_a": np.abs(a["mean"].to_numpy(float) - y) / y * 100,
                        "ape_1": np.abs(a["mean"].to_numpy(float) * np.exp(c1) - y) / y * 100})
    lo0 = int((m["lo"] <= 0).sum())
    return out[s3 & m["plausible"].to_numpy(bool)], lo0, len(m)


if __name__ == "__main__":
    g6 = Path(sys.argv[1])
    with ProcessPoolExecutor(5) as ex:
        res = list(ex.map(seed, [(g6, s) for s in SEED_SETS["tune5"]]))
    f = pd.concat([r[0] for r in res], ignore_index=True)
    print("v1 lo <= 0:", sum(r[1] for r in res), "de", sum(r[2] for r in res))
    k = f[f["src"] != "sem"]
    t = k.groupby(["cell", "src"]).apply(lambda x: pd.Series({
        "n": len(x), "delta": x["d"].mean() * 100, "vies_acum": x["e"].mean() * 100, "sd_delta": x["d"].std() * 100,
        "w_t1": (x["c1"] / x["d"]).mean(), "w_opt": (x["e"] * x["d"]).sum() / (x["d"] ** 2).sum(),
        "dAPE_t1": (x["ape_1"] - x["ape_a"]).mean()}), include_groups=False)
    pd.set_option("display.width", 200)
    print(t.round(4).to_string())
    print("S3 sem correção por célula:", f[f["src"] == "sem"].groupby("cell").size().to_dict())
