import numpy as np
import pandas as pd
import pytest

from aquastats_ml.baselines import COLS, DeviaFazer, MovingAverage, Ridge
from aquastats_ml.fallback import with_fallback


def make_df(n_days=12, athletes=3, seed=1) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for d in range(n_days):
        for a in range(athletes):
            for r in range(4):
                dist = [50, 100][r % 2]
                rows.append({
                    "id": f"r{len(rows):05d}", "data": str(pd.Timestamp("2025-10-01") + pd.Timedelta(days=d))[:10], "atleta": f"a{a}",
                    "sexo": "F", "escalão": "juvenis_b", "grupo": "velocidade", "distância": dist, "estilo": "free",
                    "piscina": "scm", "intensidade": "PA", "timeS": dist * (1.1 + 0.05 * a) * rng.uniform(0.97, 1.03),
                    "carga7dM": 100.0 * d, "historicoGrupo": d, "semanasHistorico": d // 7,
                    "deviaFazer": dist * 1.1 if r else np.nan, "plausible": r != 3 or d % 2 == 0, "limpa": True,
                })
    return pd.DataFrame(rows)


def test_every_rep_gets_a_prediction():
    df = make_df()
    day1 = df.data == df.data.min()
    for model in (DeviaFazer(), MovingAverage(), Ridge()):
        pred = model.fit_predict(df, "dia")
        out = with_fallback(pred, df)
        assert len(out) == df["plausible"].sum() and list(out.columns[:6]) == COLS
        empty = out["link"] == -1  # fallback vazio (§4.4): sem passado, fica NaN e conta-se
        assert out[empty].index.isin(df[day1].index).all() and out[empty]["mean"].isna().all()
        assert empty.sum() == (day1 & df.plausible & pred["mean"].isna()).sum()
        rest = out[~empty]
        assert rest["mean"].notna().all() and rest["link"].isin([0, 1, 2, 3]).all()
    assert (with_fallback(DeviaFazer().fit_predict(df, "dia"), df)["link"] == 0).any()
    assert (with_fallback(DeviaFazer().fit_predict(df, "dia"), df)["link"] == 1).any()


def test_point_rows_have_degenerate_quantiles_and_finite_crps():
    df = make_df()
    stale = DeviaFazer().fit_predict(df, "dia").assign(lo=1.0, hi=2.0, q10=1.0, q50=1.0, q90=1.0)
    out = with_fallback(stale, df)
    got = out[out["mean"].notna() & (out["link"] != 0)]
    assert len(got) and all((got[c] == got["mean"]).all() for c in ("q10", "q50", "q90"))
    assert got[["lo", "hi"]].isna().all().all()
    y = df.loc[got.index, "timeS"]
    crps = (2 * ((y < got.q50) - 0.5) * (got.q50 - y)).abs()  # pinball a 0,5 x 2 = |erro|: CRPS de um ponto
    assert np.isfinite(crps - (got["mean"] - y).abs()).all() and np.allclose(crps, (got["mean"] - y).abs())
    base = MovingAverage().fit_predict(df, "dia").dropna()
    assert all((base[c] == base["mean"]).all() for c in ("q10", "q50", "q90"))


def test_moving_average_uses_only_earlier_days():
    df = make_df()
    out = MovingAverage(k=5).fit_predict(df, "dia")["mean"]
    one = df[(df.atleta == "a0") & (df["distância"] == 50) & df.plausible]
    i = one[one.data == "2025-10-06"].index[0]
    assert out[i] == pytest.approx(one[one.data < "2025-10-06"]["timeS"].tail(5).mean())
    assert out[df.data == "2025-10-01"].isna().all()


@pytest.mark.parametrize("horizon", ["próxima rep", "dia", "semana"])
def test_baselines_have_no_leak(horizon):
    from aquastats_ml.causality import check_causality
    df = make_df(n_days=40)
    for model in (DeviaFazer(), MovingAverage(), Ridge()):
        assert check_causality(model, df, horizon) == []
