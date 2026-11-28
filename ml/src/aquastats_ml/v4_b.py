"""Candidato B do torneio v4: LightGBM sobre os resíduos do v3 (congelado), um modelo por clube.

Lê as tabelas da ponte g7 (`<semente>_reps/_pred/_ctx.csv`). Tudo causal: cada clube aprende só com o seu
próprio passado; entre clubes só se partilham os parâmetros fixos abaixo.

Corrige apenas os horizontes `dia` e `próxima rep`; em `semana` e `mês` devolve o v3 (declarado no pré-registo).
"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

CONTEXT_COLUMNS = [
    "reserveDeficit", "repInSet", "loadBeforeKm", "weeklyKm", "consecutiveDays", "groupPrevIntensity",
    "secondSession", "gymBefore", "gymAfter", "sleepBelow", "afternoon", "returnFromBreak",
]
TURNOS = {"morning": 0, "afternoon": 1}
HORIZONTES =["próxima rep", "dia", "semana", "mês"]
CORRIGE = ("próxima rep", "dia")

# Parâmetros fixos (citados no pré-registo); a semente vem do argumento `seed`. learning_rate, min_child_samples,
# colsample_bytree e reg_lambda afinados em tune7 20001–20048 (docs/ml/pre-registo-v4.md §8).
LGB_PARAMS = dict(
    objective="regression", n_estimators=200, learning_rate=0.025, num_leaves=15, min_child_samples=20,
    subsample=0.8, subsample_freq=1, colsample_bytree=0.5, reg_lambda=100.0,
    n_jobs=1, deterministic=True, force_row_wise=True, verbose=-1,
)
MIN_TREINO = 200      # reps passadas mínimas para treinar; abaixo disso devolve o v3
PASSO_DIAS = 28       # retreino a cada 28 dias, só com dias < origem
JANELA_CONFORMAL = 56  # dias anteriores à origem usados para calibrar a largura
MIN_CONFORMAL = 20
QUANTIL_CONFORMAL = 0.8


def _antes(d: pd.DataFrame, keys: list[str], v: str) -> tuple[np.ndarray, np.ndarray]:
    """Soma e contagem de `v` nas séries anteriores (rank estritamente menor) dentro de `keys`."""
    g = d.assign(_s=d[v].fillna(0.0), _c=d[v].notna().astype(float)).groupby(keys + ["rank"])[["_s", "_c"]].sum()
    lv = list(range(len(keys)))
    c = g.groupby(level=lv).cumsum().groupby(level=lv).shift(1, fill_value=0.0).reset_index()
    m = d[keys + ["rank"]].merge(c, on=keys + ["rank"], how="left")
    return m["_s"].to_numpy(), m["_c"].to_numpy()


def features(reps: pd.DataFrame, ctx: pd.DataFrame, v3: pd.DataFrame, horizon: str) -> pd.DataFrame:
    """Uma linha por rep: `id, data, y` (alvo = log(timeS) − log(mean_v3)) e as features, todas causais.

    `v3` tem as colunas `rep, mean, factors` do v3 para este horizonte.
    """
    p = v3[["rep", "mean", "factors"]].rename(columns={"rep": "id", "mean": "m3"})
    pl = reps["plausible"].fillna(False).astype(bool) if "plausible" in reps else pd.Series(True, index=reps.index)
    d = reps[["id", "data", "atleta", "timeS"]].assign(_pl=pl).merge(ctx, on="id").merge(p, on="id").reset_index(drop=True)
    d["data"] = pd.to_datetime(d["data"])
    d["tipoSessao"] = d["tipoSessao"].fillna("?")
    # só reps plausíveis geram resíduo (alvo, conformal e features de resíduo); as outras só são previstas
    d["y"] = (np.log(d["timeS"]) - np.log(d["m3"])).where(d["_pl"])
    dia = (d["data"] - pd.Timestamp("2000-01-01")).dt.days
    turno = d["turno"].map(TURNOS)
    if turno.isna().any():
        raise ValueError(f"turno inválido na ctx: {sorted(map(str, d.loc[turno.isna(), 'turno'].unique()))}")
    rep = horizon == "próxima rep"
    d["key"] = dia * 2 + turno if rep else dia  # `dia`: nada do próprio dia

    # resíduo médio do grupo na última sessão anterior do mesmo tipo
    ses = d.groupby(["grupoTreino", "tipoSessao", "key"])["y"].mean().rename("grp_prev").reset_index().sort_values("key")
    esq = d[["grupoTreino", "tipoSessao", "key"]].reset_index().sort_values("key")
    m = pd.merge_asof(esq, ses, on="key", by=["grupoTreino", "tipoSessao"], allow_exact_matches=False)
    d["grp_prev"] = m.set_index("index")["grp_prev"].reindex(d.index).to_numpy()

    if rep:
        # séries ordenadas pela primeira posição; colegas só em séries anteriores, o próprio em reps anteriores
        smin = d.groupby(["sessao", "serie"])["posicao"].transform("min")
        d["rank"] = smin.groupby(d["sessao"]).rank(method="dense")
        sg, cg = _antes(d, ["sessao", "grupoTreino"], "y")
        sa, ca = _antes(d, ["sessao", "atleta"], "y")
        with np.errstate(invalid="ignore", divide="ignore"):
            d["sess_colegas"] = np.where(cg - ca > 0, (sg - sa) / (cg - ca), np.nan)
        t = d[["sessao", "atleta", "posicao"]].assign(_s=d["y"].fillna(0.0), _c=d["y"].notna().astype(float))
        t = t.sort_values(["sessao", "atleta", "posicao"], kind="stable")
        cs = t.groupby(["sessao", "atleta"])[["_s", "_c"]].cumsum().groupby([t["sessao"], t["atleta"]]).shift(1)
        with np.errstate(invalid="ignore", divide="ignore"):
            d["sess_proprio"] = (cs["_s"] / cs["_c"].where(cs["_c"] > 0)).reindex(d.index)

    fac = pd.DataFrame([json.loads(s) for s in d["factors"]], index=d.index).add_prefix("f_")
    d["tipoSessao"] = pd.Categorical(d["tipoSessao"])
    extra = ["sess_colegas", "sess_proprio"] if rep else []
    cols = ["id", "data", "y", "grp_prev", *extra, "tipoSessao", "groupLoad7", *CONTEXT_COLUMNS]
    return pd.concat([d[cols], fac], axis=1)


def predict_b(reps: pd.DataFrame, ctx: pd.DataFrame, v3_pred: pd.DataFrame, horizon: str, seed: int,
              params: dict | None = None) -> pd.DataFrame:
    """`id, mean, lo, hi`. `v3_pred`: colunas `rep, mean, lo, hi, factors` do v3 para `horizon`. `params` substitui
    chaves de `LGB_PARAMS` (só na afinação em tune7; por omissão as constantes)."""
    if horizon not in CORRIGE:
        return v3_pred.rename(columns={"rep": "id"})[["id", "mean", "lo", "hi"]].reset_index(drop=True)
    base = v3_pred.rename(columns={"rep": "id"})[["id", "mean", "lo", "hi"]].reset_index(drop=True)
    f = features(reps, ctx, v3_pred, horizon)  # só as reps com ctx; as restantes ficam com o v3
    pos = pd.Series(np.arange(len(base)), index=base["id"]).loc[f["id"]].to_numpy()
    out = base.copy()
    m3, lo3, hi3 = (base[c].to_numpy(float)[pos] for c in ("mean", "lo", "hi"))
    with np.errstate(invalid="ignore", divide="ignore"):
        esq, dir_ = np.log(m3 / lo3), np.log(hi3 / m3)  # meias-larguras (log) do v3
    hw = (esq + dir_) / 2
    dia = ((f["data"] - f["data"].min()).dt.days).to_numpy()
    y = f["y"].to_numpy()
    X = f.drop(columns=["id", "data", "y"])
    ok = np.isfinite(y)
    resb = y.copy()  # resíduo do B fora da amostra (o do v3 onde o B devolveu o v3)
    for o in range(0, int(dia.max()) + 1, PASSO_DIAS):
        te = (dia >= o) & (dia < o + PASSO_DIAS)
        tr = (dia < o) & ok
        if not te.any() or tr.sum() < MIN_TREINO:
            continue
        mdl = lgb.LGBMRegressor(random_state=seed, **{**LGB_PARAMS, **(params or {})}).fit(X[tr], y[tr])
        yh = mdl.predict(X[te])
        # calibra com os resíduos que o próprio B teve nos 56 dias anteriores (cada rep prevista por um modelo
        # treinado antes da sua origem); janelas anteriores já foram preenchidas em `resb`
        cal = ok & (dia < o) & (dia >= o - JANELA_CONFORMAL) & (hw > 0)
        fator = float(np.quantile(np.abs(resb[cal]) / hw[cal], QUANTIL_CONFORMAL)) if cal.sum() >= MIN_CONFORMAL else 1.0
        mean = m3[te] * np.exp(yh)
        lo, hi = mean * np.exp(-fator * esq[te]), mean * np.exp(fator * dir_[te])
        v = np.isfinite(mean) & np.isfinite(lo) & np.isfinite(hi)  # senão fica o v3
        idx = pos[te][v]
        out.iloc[idx, out.columns.get_loc("mean")] = mean[v]
        out.iloc[idx, out.columns.get_loc("lo")] = lo[v]
        out.iloc[idx, out.columns.get_loc("hi")] = hi[v]
        r = resb[te]
        r[v] = y[te][v] - yh[v]
        resb[te] = r
    return out


def write_b(dir: Path, seed: int, params: dict | None = None) -> None:
    """Lê as três tabelas da ponte em `dir` e escreve `<seed>_predB.csv` (`rep, horizonte, mean, lo, hi`)."""
    dir = Path(dir)
    ler = lambda s: pd.read_csv(dir / f"{seed}_{s}.csv", encoding="utf-8", low_memory=False)
    reps, ctx, pred = ler("reps"), ler("ctx"), ler("pred")
    pred = pred[pred["preditor"] == "v3.0"]
    partes = []
    for h in HORIZONTES:
        o = predict_b(reps, ctx, pred[pred["horizonte"] == h], h, seed, params).rename(columns={"id": "rep"})
        partes.append(o.assign(horizonte=h)[["rep", "horizonte", "mean", "lo", "hi"]])
    pd.concat(partes).to_csv(dir / f"{seed}_predB.csv", index=False, encoding="utf-8")
