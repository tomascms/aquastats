import numpy as np
import pandas as pd

from aquastats_ml.gerador6 import EFEITOS_NOVOS, generate, sample_atletas


def test_cold_start_sem_nan():
    df = generate(seed=5001, n_atletas=3)
    assert df.isna().sum().sum() == 0 or set(df.columns[df.isna().any()]) <= {"ginasio_antes", "ginasio_depois"}
    assert len(df) > 0


def test_cold_start_zero_a_duas_reps():
    for dias in (0, 1, 2):
        df = generate(seed=5001, n_atletas=3, dias=dias)
        assert df.isna().sum().sum() == 0
        assert {"tempo", "saida", "descanso"} <= set(df.columns)


def test_atleta_efeito_zero_tem_parametros_zero():
    v = sample_atletas(5001, 200, efeitos={"ginasio_antes": 1.0})
    nulos = v[v["tipo"] == "nulo"]
    assert len(nulos) > 0
    assert (nulos[EFEITOS_NOVOS] == 0).all().all()
    assert (nulos["ef_ginasio_antes"] == 0).all()
    df = generate(5001, 20, efeitos={"ginasio_antes": 1.0})
    assert "nulo" in df.attrs["verdade"]["tipo"]


def test_determinismo_por_semente():
    a, b, c = generate(5001, 3), generate(5001, 3), generate(5002, 3)
    assert a.equals(b)
    assert not a.equals(c)


def test_efeito_so_via_parametro():
    base = generate(5001, 5)
    com = generate(5001, 5, efeitos={"ginasio_antes": 2.0})
    v = pd.DataFrame(com.attrs["verdade"])
    assert len(base) == len(com)
    assert not np.allclose(base["tempo"], com["tempo"]) or (v["ef_escala"] == 0).all()


def test_diversidade_populacao():
    v = sample_atletas(5001, 500)
    assert 0.15 <= (v["tipo"] == "nulo").mean() <= 0.25                 # D3
    assert 0.30 <= v["tau_inversa"].mean() <= 0.50                      # D2
    assert 0.42 <= (v["taper_efetivo"] <= 0).mean() <= 0.62             # D1
    assert 0.50 <= (v["salto"] <= 0).mean() <= 0.70                     # D4
    assert v["sigma_dia"].between(.5, 1.5).all() and v["expoente"].between(1.0, 1.15).all()


def test_provas_nao_preveem_treino():
    """Correlação parcial (treino vs prova anterior, dada a forma) com |r| < 0,1, 500 atletas."""
    from aquastats_ml.gerador6 import EST_F

    df = generate(5001, 500, dias=120, forma_verdade=True)
    v = pd.DataFrame(df.attrs["verdade"]).rename_axis("atleta")
    df = df.join(v[["expoente"]], on="atleta")
    df["data"] = pd.to_datetime(df["data"])
    df["x"] = np.log(df["tempo"] / (df["distancia"] / 100) ** df["expoente"]
                     / df["estilo"].map(EST_F) / np.where(df["curso"] == "PC", .97, 1.0))
    prova = df[df["serie_prova"]].groupby(["atleta", "data"], as_index=False).agg(xp=("x", "mean"), fp=("forma_verdade", "mean"))
    prova["xp"] += prova["fp"] / 100  # resíduo da prova sem a forma
    tr = df[~df["serie_prova"] & (df["rep"] == 1)].groupby(["atleta", "sessao", "data"], as_index=False).agg(
        y=("x", "mean"), f=("forma_verdade", "mean"))
    m = pd.merge_asof(tr.sort_values("data"), prova.sort_values("data").assign(dp=lambda d: d["data"]),
                      on="data", by="atleta", allow_exact_matches=False).dropna(subset=["xp"])
    assert m["atleta"].nunique() > 400
    for c in ("y", "xp", "f"):
        m[c] -= m.groupby("atleta")[c].transform("mean")  # efeito fixo do atleta
    ry = m["y"] - np.polyval(np.polyfit(m["f"], m["y"], 1), m["f"])
    rx = m["xp"] - np.polyval(np.polyfit(m["f"], m["xp"], 1), m["f"])
    assert abs(np.corrcoef(ry, rx)[0, 1]) < 0.1
