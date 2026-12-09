import json

import numpy as np
import pandas as pd
import pytest

from aquastats_ml.v4_b import CONTEXT_COLUMNS, HORIZONTES, features, predict_b, write_b


def _club(n_days=120, n_ath=4, effect=0.03, seed=0, nrep=1):
    """Clube sintético: 1 sessão/dia, 2 séries, `n_ath` atletas; resíduo do v3 = effect·[Limiar]."""
    rng = np.random.default_rng(seed)
    reps, ctx, pred = [], [], []
    k = 0
    for d in range(n_days):
        data = (pd.Timestamp("2026-01-01") + pd.Timedelta(days=d)).strftime("%Y-%m-%d")
        tipo = "Limiar" if d % 2 == 0 else "Base"
        for s in range(2):
            for a, _r in ((a, r) for a in range(n_ath) for r in range(nrep)):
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


def _linhas(f, ids):
    return _cols(f[f.id.isin(ids)])


def _perturba(reps, ids, k=1.3):
    r2 = reps.copy()
    r2.loc[r2.id.isin(ids), "timeS"] *= k
    return r2


def test_turno_invalido_levanta():
    reps, ctx, v3 = _club(n_days=10)
    for mau in ("noite", None):
        c2 = ctx.copy()
        c2.loc[c2.index[5], "turno"] = mau
        for h in ("dia", "próxima rep"):
            with pytest.raises(ValueError):
                features(reps, c2, v3, h)


def test_semana_mes_devolvem_v3():
    reps, ctx, v3 = _club(n_days=150)
    assert not np.allclose(predict_b(reps, ctx, v3, "dia", seed=1)["mean"], v3["mean"])  # o B corrige o dia
    for h in ("semana", "mês"):
        out = predict_b(reps, ctx, v3, h, seed=1)
        assert out["id"].tolist() == v3["rep"].tolist()
        for c in ("mean", "lo", "hi"):
            assert out[c].tolist() == v3[c].tolist()


def test_write_b_roundtrip(tmp_path):
    reps, ctx, v3 = _club(n_days=150)
    linhas = []
    for h in HORIZONTES:
        linhas.append(v3.assign(preditor="v3.0", horizonte=h, sd=1.0, df=4))
        # outros preditores com valores absurdos: têm de ser ignorados
        linhas.append(v3.assign(preditor="v4.0", horizonte=h, sd=1.0, df=4, mean=999.0, lo=1.0, hi=2000.0))
        linhas.append(v3.assign(preditor="último valor", horizonte=h, sd=1.0, df=4, mean=555.0))
    pred = pd.concat(linhas)[["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"]]
    reps.to_csv(tmp_path / "7_reps.csv", index=False, encoding="utf-8")
    ctx.to_csv(tmp_path / "7_ctx.csv", index=False, encoding="utf-8")
    pred.to_csv(tmp_path / "7_pred.csv", index=False, encoding="utf-8")
    write_b(tmp_path, 7)
    b = pd.read_csv(tmp_path / "7_predB.csv", encoding="utf-8")
    assert list(b.columns) == ["rep", "horizonte", "mean", "lo", "hi"]
    assert set(b["horizonte"]) == set(HORIZONTES)
    assert len(b) == 4 * len(v3)
    assert b["mean"].between(80, 100).all()  # nenhuma linha dos preditores ignorados
    sm = b[b["horizonte"] == "semana"].set_index("rep")
    assert np.allclose(sm["mean"], v3.set_index("rep")["mean"].loc[sm.index])
    d = b[b["horizonte"] == "dia"].set_index("rep")
    assert not np.allclose(d["mean"], v3.set_index("rep")["mean"].loc[d.index])
    assert "ú" in (tmp_path / "7_pred.csv").read_text(encoding="utf-8")
    assert "mês" in (tmp_path / "7_predB.csv").read_text(encoding="utf-8")


def test_so_reps_plausiveis():
    reps, ctx, v3 = _club(n_days=150)
    reps["plausible"] = True
    mau = reps.id.iloc[300]  # dia 37
    reps.loc[reps.id == mau, "plausible"] = False
    r2 = reps.copy()
    r2.loc[r2.id == mau, "timeS"] = 1e5
    for h in ("dia", "próxima rep"):
        pd.testing.assert_frame_equal(features(reps, ctx, v3, h), features(r2, ctx, v3, h))
        pd.testing.assert_frame_equal(predict_b(reps, ctx, v3, h, 1), predict_b(r2, ctx, v3, h, 1))
    # e uma rep implausível continua a ser prevista
    assert mau in set(predict_b(reps, ctx, v3, "dia", 1)["id"])


def _sessao(ctx, reps, dia):
    ids = ctx[ctx.sessao.str.contains(f"w{dia}\\|")].id
    return reps[reps.id.isin(ids)], ids


def test_rep_series_posteriores_e_proprio_posterior_nao_vazam():
    reps, ctx, v3 = _club(n_days=10, nrep=2)
    base = features(reps, ctx, v3, "próxima rep")
    c = ctx.set_index("id")
    sr, ids = _sessao(ctx, reps, 1)
    a0 = sr[sr.atleta == "a0"].id.tolist()  # 2 reps na série 0, 2 na série 1
    alvo = a0[0]  # primeira rep do atleta na série 0
    outros = c.loc[ids]
    # colegas em séries POSTERIORES
    colegas_s1 = sr[(sr.atleta != "a0") & sr.id.isin(outros[outros.serie == "b|1|0"].index)].id
    # o próprio atleta: rep seguinte na mesma série e reps da série seguinte
    proprias = a0[1:]
    for pert in (colegas_s1, proprias):
        alt = features(_perturba(reps, pert), ctx, v3, "próxima rep")
        pd.testing.assert_frame_equal(_linhas(base, [alvo]), _linhas(alt, [alvo]))
    # sanidade: as reps da série 1 do atleta já veem as séries anteriores
    alt = features(_perturba(reps, sr[sr.id.isin(outros[outros.serie == "b|0|0"].index) & (sr.atleta != "a0")].id), ctx, v3, "próxima rep")
    assert not _linhas(base, [a0[2]]).equals(_linhas(alt, [a0[2]]))


def test_rep_ordem_das_series_por_posicao():
    reps, ctx, v3 = _club(n_days=10)
    c2 = ctx.copy()
    # série 0 (posicao baixa) com chave lexicograficamente posterior à série 1
    c2["serie"] = c2["serie"].replace({"b|0|0": "z|0|0", "b|1|0": "a|1|0"})
    base = features(reps, c2, v3, "próxima rep")
    sr, ids = _sessao(c2, reps, 1)
    cc = c2.set_index("id")
    s0 = sr[(sr.atleta != "a0") & sr.id.isin(cc[cc.serie == "z|0|0"].index)].id
    s1 = sr[(sr.atleta != "a0") & sr.id.isin(cc[cc.serie == "a|1|0"].index)].id
    a0_s0 = sr[(sr.atleta == "a0") & sr.id.isin(cc[cc.serie == "z|0|0"].index)].id
    a0_s1 = sr[(sr.atleta == "a0") & sr.id.isin(cc[cc.serie == "a|1|0"].index)].id
    alt1 = features(_perturba(reps, s1), c2, v3, "próxima rep")  # série posterior por posicao
    pd.testing.assert_frame_equal(_linhas(base, a0_s0), _linhas(alt1, a0_s0))
    alt0 = features(_perturba(reps, s0), c2, v3, "próxima rep")  # série anterior por posicao
    assert not _linhas(base, a0_s1).equals(_linhas(alt0, a0_s1))


def test_dia_nada_da_mesma_sessao():
    reps, ctx, v3 = _club(n_days=20, nrep=2)
    base = features(reps, ctx, v3, "dia")
    sr, ids = _sessao(ctx, reps, 10)
    alt = features(_perturba(reps, ids), ctx, v3, "dia")
    pd.testing.assert_frame_equal(_linhas(base, ids), _linhas(alt, ids))


def test_rep_sem_ctx_devolve_v3():
    reps, ctx, v3 = _club(n_days=150)
    alvo = reps.id.iloc[-3]
    for h in ("dia", "próxima rep"):
        out = predict_b(reps, ctx[ctx.id != alvo], v3, h, seed=1).set_index("id")
        assert len(out) == len(v3)
        w = v3.set_index("rep").loc[alvo]
        assert out.loc[alvo, ["mean", "lo", "hi"]].tolist() == [w["mean"], w["lo"], w["hi"]]
