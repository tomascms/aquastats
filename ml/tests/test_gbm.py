import numpy as np
import pandas as pd

from aquastats_ml.baselines import COLS
from aquastats_ml.causality import check_causality
from aquastats_ml.metrics import coverage
from aquastats_ml.models.gbm import GbmCqr, conformal_quantile, cqr_adjust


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


def test_no_leak_on_rep_horizon_and_interval():
    """check_causality compara mean, lo e hi; também no horizonte `próxima rep` e com refit em treino+calibração."""
    df = make_iid(n_days=45, athletes=12)
    for m in (GbmCqr(), GbmCqr(refit_full=True)):
        assert check_causality(m, df, "próxima rep") == []


def test_causality_detects_interval_leak():
    class Leaky:  # só lo/hi dependem do futuro: o teste tem de apanhar
        def fit_predict(self, df, horizon):
            out = pd.DataFrame(np.nan, index=df.index, columns=COLS)
            out["mean"] = 1.0
            out["lo"] = df["timeS"].sum()
            return out

    assert check_causality(Leaky(), make_iid(n_days=10, athletes=3), "dia") != []


def test_conformal_quantile_is_finite_sample_order_statistic():
    s = np.arange(1.0, 11.0)  # n = 10, ceil(11 * 0,8) = 9 -> 9.ª estatística de ordem
    assert conformal_quantile(s, 0.2) == 9.0
    assert conformal_quantile(np.arange(1.0, 5.0), 0.2) == 4.0  # n = 4: ceil(5 * 0,8) = 4
    assert conformal_quantile(np.arange(1.0, 4.0), 0.2) == 3.0  # k = ceil(3,2) = 4 > n -> o máximo


def test_rearranged_sorts_crossed_quantiles():
    class Stub:
        def __init__(self, v): self.v = v
        def predict(self, x): return np.full(len(x), self.v)

    lo, mid, hi = GbmCqr._rearranged([Stub(3.0), Stub(1.0), Stub(2.0)], pd.DataFrame({"a": [0, 0]}))
    assert (lo == 1.0).all() and (mid == 2.0).all() and (hi == 3.0).all()


def test_cqr_adjust_never_crosses_median():
    lo, hi = cqr_adjust(np.array([1.0]), np.array([2.0]), np.array([3.0]), qhat=-5.0)  # qhat < 0 encolheria além da mediana
    assert lo[0] == 2.0 and hi[0] == 2.0
    lo, hi = cqr_adjust(np.array([1.0]), np.array([2.0]), np.array([3.0]), qhat=0.5)
    assert lo[0] == 0.5 and hi[0] == 3.5
