import json

import numpy as np
import pandas as pd

from aquastats_ml.v4_b import CONTEXT_COLUMNS, features, predict_b


def _club(n_days=120, n_ath=4, effect=0.03, seed=0):
    """Clube sintético: 1 sessão/dia, 2 séries, `n_ath` atletas; resíduo do v3 = effect·[Limiar]."""
    rng = np.random.default_rng(seed)
    reps, ctx, pred = [], [], []
    k = 0
    for d in range(n_days):
        data = (pd.Timestamp("2026-01-01") + pd.Timedelta(days=d)).strftime("%Y-%m-%d")
        tipo = "Limiar" if d % 2 == 0 else "Base"
        for s in range(2):
            for a in range(n_ath):
                rid = f"t{k:06d}"
                k += 1
                m3 = 90.0 + a
                t = m3 * np.exp(effect * (tipo == "Limiar") + rng.normal(0, 0.003))
                reps.append({"id": rid, "data": data, "atleta": f"a{a}", "grupo": "g", "timeS": t})
                row = {"id": rid, "sessao": f"w{d}|{data}|morning", "serie": f"b|{s}|0", "posicao": s * n_ath + a,
                       "turno": "morning", "tipoSessao": tipo, "grupoTreino": "g", "groupLoad7": 1.0}
                row.update({c: 0.0 for c in CONTEXT_COLUMNS})
                ctx.append(row)
                pred.append({"rep": rid, "mean": m3, "lo": m3 * 0.95, "hi": m3 * 1.05,
                             "factors": json.dumps({"structural": 4.5, "form": 0.0})})
    return pd.DataFrame(reps), pd.DataFrame(ctx), pd.DataFrame(pred)


def _cols(f):
    return f.drop(columns=["id", "data", "y"]).reset_index(drop=True)


def test_features_causal():
    reps, ctx, v3 = _club(n_days=40)
    for h in ("dia", "próxima rep"):
        base = features(reps, ctx, v3, h)
        r2 = reps.copy()
        r2.loc[r2.data >= "2026-01-20", "timeS"] *= 1.2
        alt = features(r2, ctx, v3, h)
        ant = (base.data < "2026-01-20").to_numpy()
        pd.testing.assert_frame_equal(_cols(base[ant]), _cols(alt[ant]))


def test_no_cross_athlete_leak():
    reps, ctx, v3 = _club(n_days=10)
    base = features(reps, ctx, v3, "próxima rep")
    c = ctx.set_index("id")
    alvo = reps[reps.atleta == "a0"].id.iloc[5]  # dia 1, série 1 (a série 0 já passou)
    sess, serie = c.loc[alvo, ["sessao", "serie"]]
    mates = c[(c.sessao == sess) & (c.serie == serie)].index
    mates = reps[reps.id.isin(mates) & (reps.atleta != "a0")].id
    assert len(mates) > 0
    r2 = reps.copy()
    r2.loc[r2.id.isin(mates), "timeS"] *= 1.3
    alt = features(r2, ctx, v3, "próxima rep")
    pd.testing.assert_frame_equal(_cols(base[base.id == alvo]), _cols(alt[alt.id == alvo]))


def test_fallback_v3():
    reps, ctx, v3 = _club(n_days=7, n_ath=4)
    reps, ctx, v3 = reps.iloc[:50], ctx.iloc[:50], v3.iloc[:50]
    out = predict_b(reps, ctx, v3, "dia", seed=1)
    assert np.allclose(out["mean"].to_numpy(), v3["mean"].to_numpy())
    assert list(out.columns) == ["id", "mean", "lo", "hi"]


def test_learns_session_effect():
    reps, ctx, v3 = _club(n_days=150)
    t = reps.set_index("id").timeS
    m3 = v3.set_index("rep")["mean"]
    tarde = reps[reps.data >= "2026-03-15"].id
    mape = lambda m: float(np.mean(np.abs(m.loc[tarde] - t.loc[tarde]) / t.loc[tarde]))
    for h in ("dia", "próxima rep"):
        out = predict_b(reps, ctx, v3, h, seed=1).set_index("id")
        assert mape(out["mean"]) < 0.5 * mape(m3)


def test_conformal_com_residuos_do_b():
    # o B corrige o efeito de sessão: as meias-larguras do B ficam mais estreitas que as do v3
    reps, ctx, v3 = _club(n_days=150)
    out = predict_b(reps, ctx, v3, "dia", seed=1).set_index("id")
    tarde = reps[reps.data >= "2026-03-15"].id
    v = v3.set_index("rep").loc[tarde]
    o = out.loc[tarde]
    assert ((o.hi - o.lo) / o["mean"]).mean() < 0.3 * ((v.hi - v.lo) / v["mean"]).mean()


def test_rep_sem_ctx_devolve_v3():
    reps, ctx, v3 = _club(n_days=150)
    alvo = reps.id.iloc[-3]
    for h in ("dia", "próxima rep"):
        out = predict_b(reps, ctx[ctx.id != alvo], v3, h, seed=1).set_index("id")
        assert len(out) == len(v3)
        w = v3.set_index("rep").loc[alvo]
        assert out.loc[alvo, ["mean", "lo", "hi"]].tolist() == [w["mean"], w["lo"], w["hi"]]
