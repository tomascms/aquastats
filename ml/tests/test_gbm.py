import numpy as np
import pandas as pd

from aquastats_ml.baselines import COLS
from aquastats_ml.causality import check_causality
from aquastats_ml.metrics import coverage
from aquastats_ml.models.gbm import GbmCqr


def make_iid(n_days=90, athletes=12, seed=1) -> pd.DataFrame:
    """Tempo = f(distância) × ruído iid log-normal: a CQR tem de dar ~80 % sem depender das features."""
    rng = np.random.default_rng(seed)
    rows = []
    for d in range(n_days):
        for a in range(athletes):
            for r in range(4):
                dist = [50, 100][r % 2]
                rows.append({
                    "id": f"r{len(rows):05d}", "data": str(pd.Timestamp("2025-10-01") + pd.Timedelta(days=d))[:10],
                    "atleta": f"a{a}", "sexo": "F", "escalão": "juvenis_b", "grupo": "velocidade", "distância": dist,
                    "estilo": "free", "piscina": "scm", "intensidade": "PA",
                    "timeS": dist * 1.1 * np.exp(rng.normal(0, 0.05)), "carga7dM": 100.0 * (d % 7),
                    "historicoGrupo": d, "semanasHistorico": d // 7, "deviaFazer": dist * 1.1 if d > 3 else np.nan,
                    "plausible": True, "limpa": True,
                })
    return pd.DataFrame(rows)


def test_quantiles_never_cross():
    df = make_iid(n_days=45, athletes=12)
    out = GbmCqr().fit_predict(df, "dia")
    assert list(out.columns) == COLS and out["mean"].notna().any()
    p = out.dropna()
    assert (p["q10"] <= p["q50"]).all() and (p["q50"] <= p["q90"]).all()
    assert (p["lo"] == p["q10"]).all() and (p["hi"] == p["q90"]).all() and (p["mean"] == p["q50"]).all()


def test_cqr_reaches_nominal_coverage_on_iid_data():
    df = make_iid()
    out = GbmCqr().fit_predict(df, "dia")
    ok = out["lo"].notna()
    assert ok.sum() > 1500
    assert 0.77 <= coverage(df.loc[ok, "timeS"], out.loc[ok, "lo"], out.loc[ok, "hi"]) <= 0.83


def test_no_prediction_without_enough_past():
    out = GbmCqr().fit_predict(make_iid(n_days=45, athletes=12), "dia")
    assert out.loc[:1343, "mean"].isna().all()  # primeiros 28 dias (1344 reps): sem treino + calibração


def test_gbm_has_no_leak():
    assert check_causality(GbmCqr(), make_iid(n_days=45, athletes=12), "dia") == []


def test_gbm_is_deterministic():
    df = make_iid(n_days=45, athletes=12)
    pd.testing.assert_frame_equal(GbmCqr().fit_predict(df, "dia"), GbmCqr().fit_predict(df, "dia"))
