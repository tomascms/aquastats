import sys

import numpy as np
import pandas as pd
import pytest

from aquastats_ml.baselines import COLS
from aquastats_ml.causality import check_causality
from aquastats_ml.models.mixed import Bambi, MixedLm


def make_athletes(n_days=40, athletes=15, seed=3, late=0, late_from=25):
    """Tempo = distância × exp(efeito do atleta + efeito da prova + ruído): o MixedLm tem de recuperar o do atleta.
    `late` atletas só aparecem a partir de `late_from` (atletas nunca vistos no treino)."""
    rng = np.random.default_rng(seed)
    u = rng.normal(0, 0.08, athletes + late)
    w = {(e, d): rng.normal(0, 0.03) for e in ("free", "back") for d in (50, 100)}
    rows = []
    for d in range(n_days):
        for a in range(athletes + (late if d >= late_from else 0)):
            for r in range(4):
                dist = [50, 100][r % 2]
                rows.append({
                    "id": f"r{len(rows):05d}", "data": str(pd.Timestamp("2025-10-01") + pd.Timedelta(days=d))[:10],
                    "atleta": f"a{a}", "sexo": "F", "escalão": "juvenis_b", "grupo": "velocidade", "distância": dist,
                    "estilo": ["free", "back"][r // 2], "piscina": "scm", "intensidade": "PA",
                    "timeS": dist * 1.1 * np.exp(u[a] + w[(["free", "back"][r // 2], dist)] + rng.normal(0, 0.03)), "carga7dM": 100.0 * (d % 7),
                    "historicoGrupo": d, "semanasHistorico": d // 7, "deviaFazer": np.nan,
                    "plausible": True, "limpa": True,
                })
    return pd.DataFrame(rows), u[:athletes]


def test_mixedlm_recovers_athlete_effects():
    df, u = make_athletes()
    out = MixedLm(refit_days=7).fit_predict(df, "dia")
    assert list(out.columns) == COLS
    ok = out["mean"].notna()
    assert ok.sum() > 1000
    pace = (out["mean"] / df["distância"])[ok].groupby(df.loc[ok, "atleta"]).mean()
    est = pace.reindex([f"a{i}" for i in range(len(u))]).to_numpy()
    assert np.corrcoef(np.log(est), u)[0, 1] > 0.9
    p = out.dropna()
    assert (p["q10"] < p["q50"]).all() and (p["q50"] < p["q90"]).all()
    assert (p["lo"] == p["q10"]).all() and (p["hi"] == p["q90"]).all() and (p["mean"] == p["q50"]).all()


def test_mixedlm_has_no_leak():
    df, _ = make_athletes(n_days=30, athletes=10)
    for h in ("dia", "próxima rep"):
        out = MixedLm().fit_predict(df, h)
        assert all(out[c].notna().any() for c in ("mean", "lo", "hi"))  # senão a comparação é vazia
        assert check_causality(MixedLm(), df, h) == []


def test_nan_feature_rows_get_nan_and_do_not_break():
    df, _ = make_athletes(n_days=30, athletes=10)
    bad = df.index[df["data"] >= "2025-10-20"][::7]
    df.loc[bad, "carga7dM"] = np.nan
    out = MixedLm().fit_predict(df, "dia")
    assert out.loc[bad, "mean"].isna().all() and out["mean"].notna().sum() > 150


def test_unexpected_errors_propagate(monkeypatch):
    import statsmodels.formula.api as smf

    def boom(*a, **k):
        raise KeyError("bug")

    monkeypatch.setattr(smf, "mixedlm", boom)
    df, _ = make_athletes(n_days=30, athletes=10)
    with pytest.raises(KeyError):
        MixedLm().fit_predict(df, "dia")


def test_interval_coverage_with_unseen_athletes():
    """q10-q90 nominal 80 %. Banda 0,72-0,92. Em baixo: ~3 erros-padrão de ~1000 previsões, inflacionados pela
    correlação dentro do atleta. Em cima: a variância pedida (SE dos efeitos fixos + efeitos aleatórios + residual)
    conta duas vezes parte da incerteza do intercepto (já coberta pelos BLUP), por isso o intervalo é conservador
    (~0,88 medido). Atletas novos (26-28 out, ~36 linhas): sem BLUP têm de ficar >= 0,75, sem teto."""
    df, _ = make_athletes(n_days=45, athletes=15, late=3, late_from=25, seed=11)
    m = MixedLm()
    out = m.fit_predict(df, "dia")
    ok = out["lo"].notna()
    hit = (df["timeS"] >= out["lo"]) & (df["timeS"] <= out["hi"])
    assert 0.72 <= hit[ok].mean() <= 0.92
    new = ok & df["atleta"].isin(["a15", "a16", "a17"]) & (df["data"] < "2025-10-29")  # 26-28 out: antes do reajuste de 29 out que já os vê
    assert new.sum() > 20 and hit[new].mean() >= 0.75
    assert m.n_failed <= m.n_fits // 2 and m.n_convergence_warnings >= 0


def test_non_convergence_gives_nan(monkeypatch):
    df, _ = make_athletes(n_days=30, athletes=10)
    m = MixedLm()
    monkeypatch.setattr(m, "_fit", lambda *a, **k: None)
    assert m.fit_predict(df, "dia")["mean"].isna().all()


def test_bambi_is_optional(monkeypatch):
    monkeypatch.setitem(sys.modules, "bambi", None)  # simula o extra ausente
    df, _ = make_athletes(n_days=5, athletes=3)
    with pytest.raises(ImportError, match="uv sync --extra bayes"):
        Bambi().fit_predict(df, "dia")
