"""Cadeia de fallback do pré-registo (§4.4). `link`: 0 modelo, 1 média móvel k=5 do grupo do atleta,
2 mediana da equipa no grupo, 3 ritmo mediano da equipa × distância."""
import numpy as np
import pandas as pd

from .baselines import GROUP, MovingAverage, day_number, last_usable_day

# ponytail: no 1.º dia da equipa não há passado; ritmo fixo (s/m) em vez de espreitar o presente
PRIOR_PACE = 1.0


def with_fallback(pred: pd.DataFrame, df: pd.DataFrame, horizon: str = "dia") -> pd.DataFrame:
    """Só reps plausíveis; `mean` nunca NaN; `link` diz que elo serviu. Índice = o de `df`."""
    out = pred.loc[df.index].copy()
    out["link"] = np.where(out["mean"].notna(), 0, -1)
    ma = MovingAverage(5).fit_predict(df, horizon)["mean"]
    usable, day = last_usable_day(df, horizon), day_number(df)
    ok = df["plausible"].to_numpy(dtype=bool)
    pace = (df["timeS"] / df["distância"]).to_numpy(dtype=float)
    for u in np.unique(usable):
        rows = df.index[usable == u]
        past = df[ok & (day <= u)]
        by_group = past.groupby(GROUP)["timeS"].median()
        team_pace = (past["timeS"] / past["distância"]).median() if len(past) else PRIOR_PACE
        for i in rows:
            if out.at[i, "link"] == 0:
                continue
            key = tuple(df.loc[i, GROUP])
            if not np.isnan(ma[i]):
                out.loc[i, ["mean", "link"]] = ma[i], 1
            elif key in by_group.index:
                out.loc[i, ["mean", "link"]] = by_group[key], 2
            else:
                out.loc[i, ["mean", "link"]] = team_pace * df.at[i, "distância"], 3
    return out[ok].astype({"link": int})
