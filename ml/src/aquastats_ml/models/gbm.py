"""LightGBM por quantis (τ = 0,1; 0,5; 0,9) em log-tempo, com rearranjo e CQR (§4.4/§4.5). Só usa o passado."""
import math

import lightgbm as lgb
import numpy as np
import pandas as pd

from ..baselines import COLS, day_number, last_usable_day

ALPHA = 0.2  # cobertura nominal 80 %
TAUS = (0.1, 0.5, 0.9)
# Hiperparâmetros afinados só em 7001–7005 (CRPS médio no horizonte dia): vencedor = config 1 de 6, 4,657 % (save
# `v2tune-gbm-1`, seedSet v2tune em docs/ml/runs.jsonl; a config 0 tem uma linha descartada e uma válida).
GBM_PARAMS = dict(n_estimators=200, learning_rate=0.05, num_leaves=8, min_child_samples=20,
                  deterministic=True, force_col_wise=True, n_jobs=1, random_state=0, verbose=-1)


class GbmCqr:
    """Ajuste em expansão numa grelha de datas de origem (`refit_days`); em cada uma, o bloco mais recente de
    `cal_days` dias é a calibração CQR e o resto treina. `mean` = q50, `lo`/`hi` = q10/q90 ajustados pela CQR."""

    name = "gbm_cqr"
    NUM = ["carga7dM", "historicoGrupo", "semanasHistorico", "deviaFazer"]  # deviaFazer NaN: o LightGBM trata-o
    CAT = ["atleta", "sexo", "escalão", "grupo", "estilo", "piscina", "intensidade"]
    MIN_TRAIN, MIN_CAL = 1000, 200  # abaixo disto o ajuste é instável: sem previsão, entra o fallback (§4.4)

    def __init__(self, params: dict | None = None, refit_days: int = 7, cal_days: int = 14):
        self.params, self.refit_days, self.cal_days = params or GBM_PARAMS, refit_days, cal_days

    def _features(self, df: pd.DataFrame) -> pd.DataFrame:
        x = df[self.NUM].astype(float).assign(logDist=np.log(df["distância"].astype(float)))
        return pd.concat([x, pd.get_dummies(df[self.CAT], dtype=float)], axis=1)

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        out = pd.DataFrame(np.nan, index=df.index, columns=COLS)
        feats = self._features(df)
        logd = np.log(df["distância"].to_numpy(dtype=float))
        y = np.log(df["timeS"].to_numpy(dtype=float)) - logd  # ritmo em log: tira a escala dominante da distância
        day, usable = day_number(df), last_usable_day(df, horizon)
        ok = df["plausible"].to_numpy(dtype=bool)
        d0 = day.min()
        # origem de ajuste = último dia da grelha <= dia utilizável (nunca vê mais do que a rep pode ver)
        anchor = d0 + self.refit_days * ((usable - d0) // self.refit_days)
        for a in np.unique(anchor[usable >= d0]):
            fit = ok & (day <= a)
            cal = fit & (day > a - self.cal_days)
            train = fit & ~cal
            if train.sum() < self.MIN_TRAIN or cal.sum() < self.MIN_CAL:
                continue
            cols = feats.columns[(feats[train] != 0).any()]  # colunas estáveis: só categorias vistas no treino
            qs = [lgb.LGBMRegressor(objective="quantile", alpha=t, **self.params).fit(feats.loc[train, cols], y[train])
                  for t in TAUS]
            target = (anchor == a) & (usable >= d0)
            lo_c, _, hi_c = self._rearranged(qs, feats.loc[cal, cols])
            score = np.maximum(lo_c - y[cal], y[cal] - hi_c)
            n = int(cal.sum())
            qhat = np.quantile(score, min(1.0, math.ceil((n + 1) * (1 - ALPHA)) / n), method="higher")
            lo, mid, hi = self._rearranged(qs, feats.loc[target, cols])
            lo, hi = np.minimum(lo - qhat, mid), np.maximum(hi + qhat, mid)  # CQR com qhat < 0 não pode cruzar a mediana
            out.loc[target, ["mean", "q50"]] = np.exp(mid + logd[target])[:, None]
            out.loc[target, ["lo", "q10"]] = np.exp(lo + logd[target])[:, None]
            out.loc[target, ["hi", "q90"]] = np.exp(hi + logd[target])[:, None]
        return out

    @staticmethod
    def _rearranged(models, x: pd.DataFrame) -> np.ndarray:
        """Rearranjo: ordena os 3 quantis por linha (devolve lo, mid, hi)."""
        return np.sort(np.column_stack([m.predict(x) for m in models]), axis=1).T
