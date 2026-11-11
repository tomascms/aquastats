"""LightGBM por quantis (τ = 0,1; 0,5; 0,9) em log-tempo, com rearranjo e CQR (§4.4/§4.5). Só usa o passado."""
import math

import lightgbm as lgb
import numpy as np
import pandas as pd

from ..baselines import COLS, day_number, last_usable_day

ALPHA = 0.2  # cobertura nominal 80 %
TAUS = (0.1, 0.5, 0.9)
# Árvore (200 árvores, lr 0,05, 8 folhas, min_child 20): ronda 1, config 1 de 6, CRPS 4,657 % (saves `v2tune-gbm-1`; a linha
# descartada de config 0 tem correção em runs.jsonl). Desenho do ajuste (cal_days=7, refit_days=7, refit_full=True):
# ronda 2, vencedor r2-b, CRPS 3,496 %, cobertura 0,802 (save `v2tune-gbm-r2-b`, runs.jsonl 2026-11-10T00:32:08.228Z; python -m
# aquastats_ml.tune_gbm). MIN_TRAIN/MIN_CAL: diagnóstico `v2tune-gbm-diag-min-sizes` em runs.jsonl. Tudo em 7001–7005.
GBM_PARAMS = dict(n_estimators=200, learning_rate=0.05, num_leaves=8, min_child_samples=20,
                  deterministic=True, force_col_wise=True, n_jobs=1, random_state=0, verbose=-1)


def conformal_quantile(score: np.ndarray, alpha: float) -> float:
    """CQR de amostra finita: estatística de ordem k = ceil((n+1)(1-α)) (o máximo se k > n)."""
    n = len(score)
    return float(np.sort(score)[min(n, math.ceil((n + 1) * (1 - alpha))) - 1])


def cqr_adjust(lo: np.ndarray, mid: np.ndarray, hi: np.ndarray, qhat: float) -> tuple[np.ndarray, np.ndarray]:
    """Alarga (ou, com qhat < 0, encolhe) o intervalo, sem nunca cruzar a mediana."""
    return np.minimum(lo - qhat, mid), np.maximum(hi + qhat, mid)


class GbmCqr:
    """Ajuste em expansão numa grelha de datas de origem (`refit_days`); em cada uma, o bloco mais recente de
    `cal_days` dias é a calibração CQR e o resto treina. `mean` = q50, `lo`/`hi` = q10/q90 ajustados pela CQR."""

    name = "gbm_cqr"
    NUM = ["carga7dM", "historicoGrupo", "semanasHistorico", "deviaFazer"]  # deviaFazer NaN: o LightGBM trata-o
    CAT = ["atleta", "sexo", "escalão", "grupo", "estilo", "piscina", "intensidade"]
    MIN_TRAIN, MIN_CAL = 1000, 200  # abaixo disto o ajuste é instável: sem previsão, entra o fallback (§4.4)

    def __init__(self, params: dict | None = None, refit_days: int = 7, cal_days: int = 7, refit_full: bool = True):
        """`refit_full`: depois de calcular o qhat (só com o treino), reajusta em treino + calibração para as
        previsões não ficarem `cal_days` atrasadas em relação à origem."""
        self.params, self.refit_days, self.cal_days, self.refit_full = params or GBM_PARAMS, refit_days, cal_days, refit_full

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
            qs = self._fit(feats.loc[train, cols], y[train])
            target = (anchor == a) & (usable >= d0)
            lo_c, _, hi_c = self._rearranged(qs, feats.loc[cal, cols])
            score = np.maximum(lo_c - y[cal], y[cal] - hi_c)
            qhat = conformal_quantile(score, ALPHA)
            if self.refit_full:
                qs = self._fit(feats.loc[fit, cols], y[fit])
            lo, mid, hi = self._rearranged(qs, feats.loc[target, cols])
            lo, hi = cqr_adjust(lo, mid, hi, qhat)
            out.loc[target, ["mean", "q50"]] = np.exp(mid + logd[target])[:, None]
            out.loc[target, ["lo", "q10"]] = np.exp(lo + logd[target])[:, None]
            out.loc[target, ["hi", "q90"]] = np.exp(hi + logd[target])[:, None]
        return out

    def _fit(self, x: pd.DataFrame, y: np.ndarray) -> list:
        return [lgb.LGBMRegressor(objective="quantile", alpha=t, **self.params).fit(x, y) for t in TAUS]

    @staticmethod
    def _rearranged(models, x: pd.DataFrame) -> np.ndarray:
        """Rearranjo: ordena os 3 quantis por linha (devolve lo, mid, hi)."""
        return np.sort(np.column_stack([m.predict(x) for m in models]), axis=1).T
