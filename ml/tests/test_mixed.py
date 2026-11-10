import sys

import numpy as np
import pandas as pd
import pytest

from aquastats_ml.baselines import COLS
from aquastats_ml.causality import check_causality
from aquastats_ml.models.mixed import Bambi, MixedLm


def make_athletes(n_days=40, athletes=15, seed=3):
    """Tempo = distância × exp(efeito do atleta + ruído): o MixedLM tem de recuperar o efeito do atleta."""
    rng = np.random.default_rng(seed)
    u = rng.normal(0, 0.08, athletes)
    rows = []
    for d in range(n_days):
        for a in range(athletes):
            for r in range(4):
                dist = [50, 100][r % 2]
                rows.append({
                    "id": f"r{len(rows):05d}", "data": str(pd.Timestamp("2025-10-01") + pd.Timedelta(days=d))[:10],
                    "atleta": f"a{a}", "sexo": "F", "escalão": "juvenis_b", "grupo": "velocidade", "distância": dist,
                    "estilo": ["free", "back"][r // 2], "piscina": "scm", "intensidade": "PA",
                    "timeS": dist * 1.1 * np.exp(u[a] + rng.normal(0, 0.03)), "carga7dM": 100.0 * (d % 7),
                    "historicoGrupo": d, "semanasHistorico": d // 7, "deviaFazer": np.nan,
                    "plausible": True, "limpa": True,
                })
    return pd.DataFrame(rows), u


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
        assert check_causality(MixedLm(), df, h) == []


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
