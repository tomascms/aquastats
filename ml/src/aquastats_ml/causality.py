"""Teste de fuga: porte de `checkCausality` (T25, apps/web/src/lib/ml/backtest.ts) para o harness Python."""
import numpy as np
import pandas as pd

from .baselines import LEAD, Model, day_number, last_usable_day


def check_causality(model: Model, df: pd.DataFrame, horizon: str, cutoffs: int = 3, seed: int = 7) -> list[str]:
    """Ids das reps anteriores ao corte cuja previsão mudou ao perturbar o futuro (±7 % no tempo, 20 % apagadas).
    Perturba data >= corte (> corte nos horizontes lead; no horizonte rep, a partir da rep do meio do dia de
    corte de cada atleta). Só o tempo é perturbado: a exportação não tem bem-estar, carga futura nem provas.
    Âmbito: só modelos Python; deviaFazer, carga7dM e historicoGrupo vêm da exportação e a ausência de fuga neles
    é garantida pelo exportador. A plausibilidade do jitter é sempre a exportada (coluna `plausible` intocada)."""
    df = df.reset_index(drop=True)
    day, usable = day_number(df), last_usable_day(df, horizon)
    cuts = np.unique(day)
    if len(cuts) < 4:
        return []
    lead, rep = horizon in LEAD, horizon == "próxima rep"
    pos = df.groupby("atleta").cumcount().to_numpy()
    orig = model.fit_predict(df, horizon)[["mean", "lo", "hi"]]
    bad: set[str] = set()
    for k in range(1, cutoffs + 1):
        cut = cuts[len(cuts) * k // (cutoffs + 1)]
        rng = np.random.default_rng(seed + k)
        r_keep, r_jit = rng.random(len(df)), rng.uniform(0.93, 1.07, len(df))
        if lead:
            after, checked = day > cut, usable <= cut
            keep = (day <= cut) | checked | (r_keep < 0.8)
        else:
            after, checked = day >= cut, day <= cut
            keep = (day <= cut) | (r_keep < 0.8)
            if rep:
                for _, g in df[day == cut].groupby("atleta"):
                    p = pos[g.index[len(g) // 2]]
                    mine = (df["atleta"] == g["atleta"].iloc[0]).to_numpy()
                    after = np.where(mine, pos >= p, after)
                    checked = np.where(mine, (day <= cut) & (pos <= p), checked)
        moved = df.assign(timeS=np.where(after, df["timeS"] * r_jit, df["timeS"]))[keep]
        new = model.fit_predict(moved, horizon)[["mean", "lo", "hi"]].reindex(df.index)
        same = (np.isclose(orig, new, rtol=0, atol=1e-9) | (orig.isna() & new.isna())).all(axis=1)  # mean, lo e hi
        bad |= set(df.loc[np.asarray(checked) & keep & ~same, "id"])
    return sorted(bad)
