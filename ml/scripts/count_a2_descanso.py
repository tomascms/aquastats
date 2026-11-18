import numpy as np, pandas as pd
from aquastats_ml.export6 import ciclo, ids
g = pd.read_csv("../.local/ml/g6/5001_g6.csv")
t = g[~g["serie_prova"].astype(bool)].copy()
t["ciclo"] = ciclo(t).to_numpy()
passo = np.where(t["zona"] == "Z3", 10, 5)
alvo = passo * np.floor(t["descanso"].to_numpy() / passo)
chave = ["atleta", "distancia", "estilo", "curso"]
dia = t.groupby(chave + ["data"])["tempo"].agg(["sum", "count"])
antes = dia.groupby(level=chave).cumsum() - dia
ritmo = (antes["sum"] / antes["count"].where(antes["count"] > 0)).rename("ritmo")
r = t[chave + ["data"]].join(ritmo, on=chave + ["data"])["ritmo"].to_numpy()
c = t["ciclo"].to_numpy()
n = len(t); nos = np.isnan(c)
A = c - 5 * np.floor(r / 5 + .5)
okA = ~nos & (A == alvo)
B = c - r - alvo
print("reps treino", n, "noSendOff", nos.sum(), f"{nos.mean():.3%}")
print("A (inverso exato) = alvo:", okA.sum(), f"{okA.mean():.3%}", "| ciclo no limite 30/600 e A!=alvo:", (~nos & (A != alvo)).sum())
print("B (ciclo - ritmo) - alvo: min %.3f max %.3f mean %.3f" % (np.nanmin(B), np.nanmax(B), np.nanmean(B)))
print("Z3 share", (t["zona"]=="Z3").mean())
