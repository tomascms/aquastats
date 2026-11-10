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
    for model in (DeviaFazer(), MovingAverage(), Ridge()):
        out = with_fallback(model.fit_predict(df, "dia"), df)
        assert len(out) == df["plausible"].sum() and out["mean"].notna().all() and out["link"].isin([0, 1, 2, 3]).all()
        assert list(out.columns[:6]) == COLS
    assert (with_fallback(DeviaFazer().fit_predict(df, "dia"), df)["link"] == 0).any()
    assert (with_fallback(MovingAverage().fit_predict(df, "dia"), df)["link"] == 3).any()  # 1.º dia sem passado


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
