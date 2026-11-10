"""Cadeia de fallback do pré-registo (§4.4). `link`: 0 modelo, 1 média móvel k=5 do grupo do atleta,
2 mediana da equipa no grupo, 3 ritmo mediano da equipa × distância."""
import numpy as np
import pandas as pd

from .baselines import GROUP, MovingAverage, day_number, last_usable_day


def with_fallback(pred: pd.DataFrame, df: pd.DataFrame, horizon: str = "dia") -> pd.DataFrame:
    """Só reps plausíveis; `link` diz que elo serviu. Índice = o de `df`.
    Fallback vazio (§4.4): sem passado nenhum (1.º dia da equipa) a rep fica com `mean` NaN e `link = -1`; as
    linhas ficam, e o avaliador conta-as (`(link == -1).sum()` por célula/par) em vez de inventar um valor.
    Elos 1-3 e baselines pontuais: q10 = q50 = q90 = mean, lo/hi NaN (§4.5(d))."""
    out = pred.loc[df.index].copy()
    out["link"] = np.where(out["mean"].notna(), 0, -1)
    ma = MovingAverage(5).fit_predict(df, horizon)["mean"]
    usable, day = last_usable_day(df, horizon), day_number(df)
    ok = df["plausible"].to_numpy(dtype=bool)
    for u in np.unique(usable):
        rows = df.index[usable == u]
        past = df[ok & (day <= u)]
        by_group = past.groupby(GROUP)["timeS"].median()
        if not len(past):
            continue
        team_pace = (past["timeS"] / past["distância"]).median()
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
    served = out["link"] > 0
    out.loc[served, ["lo", "hi"]] = np.nan
    for c in ("q10", "q50", "q90"):
        out.loc[served, c] = out.loc[served, "mean"]
    return out[ok].astype({"link": int})
