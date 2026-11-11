"""Autoconsistência do substituto (só relatada; não decide nada nem vai para a UI).

ATENÇÃO: NÃO é prova de que as explicações do v1 sejam fiéis. O export não traz os inputs dos termos, e como
log(mean) = soma dos `factors`, a concordância é esperada por construção. Uma verificação real exigiria os inputs dos
termos no export ou uma ablação por perturbação dos inputs (trabalho futuro).

Substituto LightGBM de log(mean) do v1.0.1 (horizonte dia) com os seis valores de `factors` como features.
SHAP = `predict(pred_contrib=True)` do LightGBM (sem o pacote shap). Por grupo célula × semente: Spearman entre a
ordem de mean|SHAP| e a de mean|factor| nos seis termos; devolve a mediana dos grupos e n (nº de grupos)."""
import json

import numpy as np
import pandas as pd
from lightgbm import LGBMRegressor
from scipy.stats import spearmanr

TERMS = ("structural", "form", "returnDeficit", "day", "session", "set")


def fidelity(df: pd.DataFrame, predictor: str = "v1.0.1", horizon: str = "dia") -> dict:
    d = df[(df["preditor"] == predictor) & (df["horizonte"] == horizon)]
    rhos = []
    for _, g in d.groupby(["cell", "seed"]):
        x = pd.DataFrame([json.loads(s) for s in g["factors"]], columns=list(TERMS)).astype(float)
        m = LGBMRegressor(n_estimators=200, learning_rate=0.1, num_leaves=15, min_child_samples=10, verbose=-1)
        m.fit(x, np.log(g["mean"].to_numpy()))
        shap = np.abs(m.predict(x, pred_contrib=True)[:, :-1]).mean(axis=0)  # última coluna = valor base
        rho = spearmanr(shap, x.abs().mean(axis=0)).statistic
        if not np.isnan(rho):
            rhos.append(float(rho))
    return {"median": float(np.median(rhos)) if rhos else float("nan"), "n": len(rhos)}
