"""Baselines do pré-registo (§4.4): "devia fazer" exportado, média móvel k=5 e ridge. Só usam o passado."""
from typing import Protocol

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge as SkRidge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

COLS = ["mean", "lo", "hi", "q10", "q50", "q90"]
GROUP = ["distância", "estilo", "piscina", "intensidade"]
LEAD = {"semana": (1, 7), "mês": (22, 28), "ano": (358, 364)}  # horizonte -> (minLead, maxLead), como a T25


class Model(Protocol):
    name: str

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame: ...


def day_number(df: pd.DataFrame) -> np.ndarray:
    return (pd.to_datetime(df["data"]).to_numpy("datetime64[D]") - np.datetime64("1970-01-01")).astype(int)


def last_usable_day(df: pd.DataFrame, horizon: str) -> np.ndarray:
    """Último dia cujos dados podem entrar na previsão de cada rep (porte de `lastUsableDay`, T25).
    Rep e dia usam `dia - 1`: no horizonte rep isto é conservador (reps anteriores do mesmo dia ficam de fora)."""
    day = day_number(df)
    if horizon not in LEAD:
        return day - 1
    lo, hi = LEAD[horizon]
    span = hi - lo + 1
    return day - lo - ((day - lo - day.min()) % span)


def point(out: pd.DataFrame) -> pd.DataFrame:
    """Previsão pontual (§4.5(d)): q10 = q50 = q90 = mean, para o CRPS coincidir com o APE; lo/hi ficam NaN."""
    for c in ("q10", "q50", "q90"):
        out[c] = out["mean"]
    return out


def _empty(df: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame(np.nan, index=df.index, columns=COLS)


class DeviaFazer:
    name = "devia_fazer"

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        out = _empty(df)
        out["mean"] = df["deviaFazer"].astype(float)
        return point(out)


class MovingAverage:
    """Média dos últimos k tempos plausíveis do mesmo grupo (atleta + distância, estilo, piscina, intensidade)."""

    def __init__(self, k: int = 5, keys: list[str] | None = None):
        self.k, self.keys, self.name = k, keys or ["atleta", *GROUP], f"media_movel_{k}"

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        out = _empty(df)
        usable = pd.Series(last_usable_day(df, horizon), index=df.index)
        ok = df["plausible"].astype(bool)
        # ponytail: varrimento por linha O(n·grupo); vectorizar se o harness ficar lento
        for _, g in df.groupby(self.keys, sort=False):
            past = g[ok.loc[g.index]].assign(_d=lambda x: day_number(x)).sort_values(["_d", "id"])
            days, times = day_number(past), past["timeS"].to_numpy()
            for i in g.index:
                sel = times[days <= usable[i]][-self.k :]
                if len(sel):
                    out.loc[i, "mean"] = sel.mean()
        return point(out)


class Ridge:
    """Regressão linear com regularização em log-tempo; ajuste em expansão por dia de origem."""

    name = "ridge"
    NUM = ["carga7dM", "historicoGrupo", "semanasHistorico"]
    MIN_TRAIN = 20

    def __init__(self, alpha: float = 1.0):
        self.alpha = alpha

    def _features(self, df: pd.DataFrame) -> pd.DataFrame:
        x = df[self.NUM].astype(float).assign(logDist=np.log(df["distância"].astype(float)))
        return pd.concat([x, pd.get_dummies(df[["estilo", "piscina", "intensidade"]], dtype=float)], axis=1)

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        out = _empty(df)
        feats = self._features(df)
        y = np.log(df["timeS"].to_numpy(dtype=float))
        day, usable = day_number(df), last_usable_day(df, horizon)
        ok = df["plausible"].to_numpy(dtype=bool)
        for u in np.unique(usable):  # u = último dia utilizável; todas as reps com este u partilham o ajuste
            train = ok & (day <= u)
            if train.sum() < self.MIN_TRAIN:
                continue
            cols = feats.columns[(feats[train] != 0).any()]  # categorias vistas no treino (colunas estáveis)
            m = make_pipeline(StandardScaler(), SkRidge(alpha=self.alpha)).fit(feats.loc[train, cols], y[train])
            target = usable == u
            out.loc[df.index[target], "mean"] = np.exp(m.predict(feats.loc[target, cols]))
        return point(out)
