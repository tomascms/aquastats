"""Explorador de erros (spec §7.3; pré-registo v3 §6 e Adenda A3): corte temporal, BH por família, limiar R12,
estados, correspondência R19 e medidas. Dados sintéticos pequenos, sem o gerador (exceto a verdade contrafactual)."""
import os
from datetime import date

import numpy as np
import pandas as pd
import pytest

from aquastats_ml import explorer as ex
from aquastats_ml import explorer_eval as ev

INICIO = pd.Timestamp("2025-09-01")
DIAS = 334  # 2025-09-01 … 2026-07-31, como o gerador6


def _equipa(seed=0, n=30, efeito=None, quando=None, sd_sessao=0.8, sd_rep=1.5):
    """Equipa sintética: treino de segunda a sábado, manhã (80 %) e tarde (40 %), 2 séries × 4 reps por sessão.
    Resíduo = efeito da sessão + ruído da rep (+ `efeito`: (atletas, valor) em ginásio antes, só nos dias `quando`)."""
    rng = np.random.default_rng(seed)
    sess = []
    for a in range(n):
        for d in pd.date_range(INICIO, periods=DIAS):
            if d.day_of_week == 6:
                continue
            manha = rng.random() < .8
            for turno in ["manha"] * manha + ["tarde"] * (rng.random() < .4):
                sess.append((a, d, turno, turno == "tarde" and manha, rng.random() < .25, rng.normal(0, sd_sessao)))
    s = pd.DataFrame(sess, columns=["atleta", "data", "turno", "anterior", "gym", "dia"])
    s["sessao"] = np.arange(len(s))
    r = s.loc[s.index.repeat(8)].reset_index(drop=True)
    r["posicao"] = np.tile(np.repeat([1, 2, 3, 4], 2), len(s))
    r["residuo"] = r["dia"] + rng.normal(0, sd_rep, len(r))
    if efeito:
        atletas, valor = efeito
        dias = r["data"].isin(quando) if quando is not None else True
        r.loc[r["atleta"].isin(atletas) & r["gym"] & dias, "residuo"] += valor
    res = r[["atleta", "data", "sessao", "residuo"]]
    cat = pd.DataFrame({"posicao": ex.binar("posicao", r["posicao"]), "dia_semana": ex.binar("dia_semana", r["data"]),
                        "turno": r["turno"], "treino_anterior": np.where(r["anterior"], "sim", "nao"),
                        "ginasio_antes": np.where(r["gym"], "sim", "nao"), "grupo": "grupo-" + (r["atleta"] % 4).astype(str),
                        "sessao_equipa": r["data"].dt.strftime("%Y-%m-%d") + "-" + r["turno"]})
    cat["erros_colegas"] = ex.binar("erros_colegas", ex.erros_colegas(res, cat["sessao_equipa"]))
    return res, cat


def _corte(res):
    return ex.corte(res["data"])


def _gym(fs, estado="descoberta"):
    return [f for f in fs if f.state == estado and f.variavel == "ginasio_antes" and f.ambito == "atleta"]


# ---------- corte temporal (R18, Adenda A3 (iv)) ----------

def test_corte_59_por_cento_e_lacuna_de_28_dias():
    c = ex.corte(pd.date_range(INICIO, periods=DIAS))
    assert c.fim_hipotese == pd.Timestamp("2026-03-16") and c.inicio_confirmacao == pd.Timestamp("2026-04-14")
    c = ex.corte(pd.Series(pd.date_range("2026-01-01", periods=100)).sample(frac=1, random_state=0))
    assert c.fim_hipotese == pd.Timestamp("2026-01-01") + pd.Timedelta(days=58)  # n_h = ⌊0,59·100⌋ = 59 dias (0–58)
    assert (c.inicio_confirmacao - c.fim_hipotese).days == 29  # 28 dias de lacuna entre os dois, sem dados


def test_efeito_so_na_lacuna_nao_gera_hipotese_nem_descoberta():
    c = ex.corte(pd.date_range(INICIO, periods=DIAS))
    lacuna = pd.date_range(c.fim_hipotese + pd.Timedelta(days=1), c.inicio_confirmacao - pd.Timedelta(days=1))
    assert len(lacuna) == 28
    res, cat = _equipa(efeito=(range(10), 3.0), quando=lacuna)
    fs = ex.explore(res, cat, c)
    assert not _gym(fs) and not _gym(fs, "hipotese")


# ---------- BH por família e limiar R12 ----------

def test_bh_ajusta_como_benjamini_hochberg():
    np.testing.assert_allclose(ex.bh([0.01, 0.02, 0.03, 0.5]), [0.04, 0.04, 0.04, 0.5])
    np.testing.assert_allclose(ex.bh([0.5, 0.01]), [0.5, 0.02])


def test_bh_e_por_familia_de_ambito():
    p = np.r_[0.04, np.full(100, 0.5)]
    fam = np.r_[["sessao"], np.full(100, "atleta")]
    q = ex.bh_por_familia(p, fam)
    assert q[0] == pytest.approx(0.04)  # global daria 0,04 × 101
    assert ex.bh(p)[0] > 0.10


def test_bh_trata_p_em_falta_como_1():
    np.testing.assert_allclose(ex.bh([0.01, np.nan, 0.02]), [0.03, 1.0, 0.03])
    assert not np.isnan(ex.bh_por_familia([0.01, np.nan], ["a", "a"])).any()


def test_bh_da_confirmacao_conta_as_hipoteses_sem_teste():
    """A3 (v): o BH da confirmação é sobre todas as hipóteses levadas; as sem teste entram com p = 1."""
    testada = np.r_[True, np.zeros(9, bool)]
    q = ex.q_confirmacao(np.r_[0.01, np.full(9, np.nan)], testada, np.full(10, "atleta"))
    assert q[0] == pytest.approx(0.1) and np.isnan(q[1:]).all()  # m = 10; só com as testadas daria 0,01


@pytest.mark.parametrize(("valor", "descobre"), [(0.25, False), (0.35, True)])
def test_descoberta_exige_efeito_de_pelo_menos_0_3_por_cento(valor, descobre):
    res, cat = _equipa(efeito=(range(30), valor), sd_sessao=0.1, sd_rep=0.1)  # toda a equipa: âmbito equipa
    fs = ex.descobertas(ex.explore(res, cat, _corte(res)))
    assert any(f.ambito == "equipa" and f.variavel == "ginasio_antes" for f in fs) is descobre
    assert not _gym(fs)  # efeito comum a todos: nenhum atleta se desvia dos colegas


# ---------- estados ----------

def test_ruido_puro_nao_da_descobertas():
    res, cat = _equipa(seed=1)
    assert ex.descobertas(ex.explore(res, cat, _corte(res))) == []


def test_efeito_num_subconjunto_e_recuperado_na_confirmacao():
    res, cat = _equipa(efeito=(range(8), 1.0))
    d = _gym(ex.explore(res, cat, _corte(res)))
    assert len(d) == 1 and d[0].sinal == 1
    assert len(d[0].atletas & set(range(8))) / len(d[0].atletas | set(range(8))) >= 0.5
    assert 0.5 <= d[0].tamanho_est <= 1.5


def test_ginasio_depois_entra_como_ginasio_antes():
    """Adenda A3.1: `ginasio_depois` é testada como `ginasio_antes` (binária, nível sim)."""
    res, cat = _equipa(efeito=(range(8), 1.0))
    cat = cat.rename(columns={"ginasio_antes": "ginasio_depois"})
    d = [f for f in ex.descobertas(ex.explore(res, cat, _corte(res))) if f.variavel == "ginasio_depois"]
    assert len(d) == 1 and d[0].ambito == "atleta" and d[0].nivel == "sim" and d[0].sinal == 1


def test_efeito_so_no_periodo_de_hipotese_fica_hipotese():
    res, cat = _equipa(efeito=(range(8), 1.0), quando=pd.date_range(INICIO, "2026-03-16"))
    fs = ex.explore(res, cat, _corte(res))
    assert _gym(fs, "hipotese") and not _gym(fs)


def test_hipotese_nunca_e_apresentada_como_verdade():
    res, cat = _equipa(efeito=(range(8), 1.0), quando=pd.date_range(INICIO, "2026-03-16"))
    fs = ex.explore(res, cat, _corte(res))
    hip = [f for f in fs if f.state == "hipotese"]
    assert hip and all(f not in ex.descobertas(fs) for f in hip)
    for f in hip:
        assert f.texto().startswith("Hipótese (não confirmada")
        assert "descoberta" not in f.texto().lower()
    assert {f.state for f in fs} <= set(ex.ESTADOS)


def test_erros_colegas_exclui_o_proprio():
    res = pd.DataFrame({"atleta": [0, 0, 1, 2, 3], "sessao": [10, 10, 11, 12, 13], "residuo": [5.0, 5.0, 1.0, 2.0, 3.0],
                        "data": pd.Timestamp("2026-01-05")})
    e = ex.erros_colegas(res, pd.Series(["s"] * 5))
    assert e.tolist() == pytest.approx([2.0, 2.0, (5 + 2 + 3) / 3, (5 + 1 + 3) / 3, (5 + 1 + 2) / 3])
    assert ex.erros_colegas(res.iloc[:3], pd.Series(["s"] * 3)).isna().all()  # < 3 colegas


# ---------- correspondência R19 (Adenda A3 (vii)) ----------

def _d(atletas, est, sinal=1, var="ginasio_antes"):
    return ex.Finding("descoberta", "atleta", var, "sim", sinal, frozenset(atletas), est, est, 0.01)


def _e(tamanho, var="ginasio_antes"):
    return {"id": "e1", "tipo": "t", "variavel": var, "atletas": set(tamanho), "tamanho": tamanho}


@pytest.mark.parametrize(("est", "ok"), [(1.5, True), (1.51, False), (0.5, True), (0.49, False), (-1.0, False)])
def test_r19_tamanho_dentro_de_50_por_cento(est, ok):
    assert ev.corresponde(_d({1, 2}, est), _e({1: 1.0, 2: 1.0})) is ok


@pytest.mark.parametrize(("atletas", "ok"), [({1, 2}, True), ({1, 2, 5, 6}, True), ({1, 5, 6}, False)])
def test_r19_jaccard_de_pelo_menos_0_5(atletas, ok):
    assert ev.corresponde(_d(atletas, 1.0), _e({1: 1.0, 2: 1.0})) is ok


def test_r19_sinal_por_atleta_e_variavel():
    e = _e({1: 1.0, 2: 1.0, 3: -2.0, 4: -2.0})
    assert ev.corresponde(_d({1, 2}, 1.0), e)  # E_s = {1, 2}
    assert ev.corresponde(_d({3, 4}, -2.0, sinal=-1), e)
    assert ev.corresponde(_d({1, 2, 3, 4}, 1.0), e)  # Jaccard 2/4 = 0,5 com E_s = {1, 2}
    assert not ev.corresponde(_d({1, 2, 3, 4, 5}, 1.0), e)  # Jaccard 2/5
    assert not ev.corresponde(_d({3, 4}, 1.0), e)  # E_s do sinal + = {1, 2}: interseção vazia
    assert not ev.corresponde(_d({1, 2}, 1.0, var="turno"), e)
    assert not ev.corresponde(_d({1, 2}, 1.0), _e({1: 0.0, 2: 0.0}))


def test_r19_normaliza_o_formato_do_plantador():
    """Fronteira com o módulo: atletas como int (np.int64, texto) e "a×b" em qualquer ordem."""
    d = ex.Finding("descoberta", "equipa", "dia_semana×turno", "sex×tarde", 1, frozenset({1, 2}), 1.0, 1.0, 0.01)
    e = {"id": "e1", "tipo": "t", "variavel": "turno×dia_semana", "atletas": {np.int64(1), "2"},
         "tamanho": {"1": 1.0, np.int64(2): np.float64(1.0)}}
    assert ev.corresponde(d, e)


# ---------- classes e medidas ----------

def test_classe_verdadeira_antes_de_conhecida_antes_de_falsa():
    d, sel = _d({1, 2}, 1.0), [_e({1: 1.0, 2: 1.0})]
    assert ev.classificar(d, sel, _e({1: 1.0, 2: 1.0})) == ("verdadeira", {"e1"})
    assert ev.classificar(d, [], _e({1: 1.2, 2: 0.9})) == ("conhecida", set())
    assert ev.classificar(d, [_e({1: 3.0, 2: 3.0})], _e({1: 3.0, 2: 3.0})) == ("falsa", set())
    assert ev.classificar(d, [], None) == ("falsa", set())


def test_medidas_agregadas():
    sel = [{**_e({1: 1.0}), "id": "a", "tipo": "x"}, {**_e({1: 1.0}), "id": "b", "tipo": "x"},
           {**_e({1: 1.0}), "id": "c", "tipo": "y"}, {**_e({1: 1.0}), "id": "d", "tipo": "y"}]
    inter = ex.Finding("descoberta", "equipa", "dia_semana×turno", "seg×tarde", 1, frozenset({7, 8}), 1.0, 1.0, 0.01)
    falsa = ex.Finding("descoberta", "atleta", "posicao", "1", 1, frozenset({7}), 1.0, 1.0, 0.01)
    s1 = {"descobertas": [(_d({1}, 1.0), "verdadeira", {"a"}), (inter, "falsa", set()), (falsa, "falsa", set())],
          "selados": sel, "nulos": {7, 9}, "testadas": {"posicao", "dia_semana", "turno", "fase"}}
    s2 = {"descobertas": [(_d({1}, 1.0), "verdadeira", {"a", "c"}), (_d({2}, 1.0), "conhecida", set())],
          "selados": sel, "nulos": {3}, "testadas": {"posicao"}}
    m = ev.metricas([s1, s2], nao_plantaveis=1)  # o não plantável não vem na lista: o denominador conta-o à mesma
    assert m["sensibilidade"] == pytest.approx(2 / 5) and m["porTipo"] is True and m["tiposComDois"] == 2
    assert m["sensibilidadeSemNaoPlantaveis"] == pytest.approx(2 / 4)
    fora = {**_e({}, var="fora_do_catalogo"), "id": "z", "tipo": "z"}
    assert ev.metricas([{**s1, "selados": sel + [fora]}], nao_plantaveis=1)["sensibilidade"] == pytest.approx(1 / 5)
    assert m["paresEfeitoSemente"] == pytest.approx(3 / 8)
    assert (m["verdadeiras"], m["falsas"], m["conhecidas"]) == (2, 2, 1) and m["fdr"] == pytest.approx(0.5)
    # pares: s1 2 nulos × 4 variáveis + s2 1 × 1; falsos: (7, posicao), (7, dia_semana), (7, turno)
    assert (m["nPares"], m["falsasEmNulos"]) == (9, pytest.approx(3 / 9))


# ---------- verdade do gerador (Adenda A3 (viii)) ----------

def test_contrafactual_reproduz_o_gerador_e_isola_o_ginasio():
    from aquastats_ml import gerador6
    g = gerador6.generate(5001, 3, dias=40)
    t = ev.termos_gerador(5001, 3, dias=40)
    assert len(t) == len(g) and (t["id"].to_numpy() == ev.export6.ids(g).to_numpy()).all()
    v = pd.DataFrame(g.attrs["verdade"])
    gym = g["ginasio_antes"].to_numpy() & (g["serie_prova"].to_numpy() == False)  # noqa: E712
    ef = v["ginasio_ef"].to_numpy()[g["atleta"].to_numpy()]
    np.testing.assert_allclose(t["e11"].to_numpy()[gym], ef[gym], atol=0.25)  # arredondamento dos tempos
    assert (t["e11"].to_numpy()[~g["ginasio_antes"].to_numpy()] == 0).all()
    assert (t.loc[g["curso"].to_numpy() == "PC", "e25"] == -3.0).all()


def test_verdade_do_gerador_so_nos_atletas_da_descoberta():
    """A3 (viii) "nas mesmas reps": um efeito do gerador em todos os atletas e uma descoberta em 2 → conhecida."""
    a = np.repeat([0, 1, 2, 3], 4)
    res = pd.DataFrame({"atleta": a})
    cat = pd.DataFrame({"ginasio_antes": np.tile(["sim", "nao", "sim", "nao"], 4)})
    termos = pd.DataFrame({"e11": np.where(cat["ginasio_antes"] == "sim", 1.0, 0.0)})
    conh = ev.verdade_gerador(_d({0, 1}, 1.1), res, cat, termos)
    assert conh["atletas"] == {0, 1} and conh["tamanho"] == {0: 1.0, 1: 1.0}
    assert ev.classificar(_d({0, 1}, 1.1), [], conh) == ("conhecida", set())
    assert ev.verdade_gerador(_d({0}, 1.0, var="dia_semana"), res, cat, termos) is None


def test_verdade_do_gerador_numa_interacao_conta_cada_termo_uma_vez():
    """descanso e posicao dão ambas e26: a verdade de descanso×posicao é a DiD de e26, não de 2·e26 (A3.1)."""
    a = np.repeat([0, 1], 8)
    cat = pd.DataFrame({"descanso": np.tile(np.repeat(["0-7,5", "25-45"], 4), 2),
                        "posicao": np.tile(["1", "1", "6+", "6+"], 4)})
    termos = pd.DataFrame({"e26": np.where((cat["descanso"] == "0-7,5") & (cat["posicao"] == "6+"), -1.0, 0.0)})
    d = ex.Finding("descoberta", "equipa", "descanso×posicao", "0-7,5×6+", -1, frozenset({0, 1}), -1.0, -1.0, 0.01)
    conh = ev.verdade_gerador(d, pd.DataFrame({"atleta": a}), cat, termos)
    assert conh["tamanho"] == {0: pytest.approx(-1.0), 1: pytest.approx(-1.0)}


# ---------- script da avaliação selada (só com o módulo falso de desenvolvimento) ----------

def _selado(tmp_path, sha_modulo, linhas=()):
    import hashlib
    import subprocess
    import sys
    from pathlib import Path
    ml = Path(__file__).resolve().parents[1]
    js = ml / "scripts" / "efeitos_dev.json"
    (tmp_path / "falso.sha256").write_text(hashlib.sha256(js.read_bytes()).hexdigest() + "  efeitos_dev.json\n")
    runs = tmp_path / "runs.jsonl"
    if linhas:
        runs.write_text("".join(x + "\n" for x in linhas), encoding="utf-8")
    r = subprocess.run([sys.executable, str(ml / "scripts" / "avaliar_explorador_selado.py"), "--seeds", "tune5",
                        "--sha-modulo", sha_modulo, "--modulo", str(ml / "scripts" / "plantar_dev.py"), "--json", str(js),
                        "--sha-json-ficheiro", str(tmp_path / "falso.sha256"), "--g6", str(tmp_path / "g6"),
                        "--runs", str(runs)], capture_output=True, text=True, encoding="utf-8", cwd=ml)
    return r, runs


def test_selado_abortado_regista_so_o_tipo_e_nao_repete(tmp_path, monkeypatch, capsys):
    """Caminho `aborted` (A3 (xi)) com um módulo falso cujo `plantar` falha: `inicio` + `aborted` só com o tipo do
    erro, e a segunda corrida é recusada. Em processo, com 2 atletas e threads, para ser rápido."""
    import importlib.util
    import json
    import sys
    from concurrent.futures import ThreadPoolExecutor
    from pathlib import Path
    from aquastats_ml import v3_eval
    falso, js = tmp_path / "falso.py", tmp_path / "falso.json"
    falso.write_text("def carregar(c):\n    return []\n\n\ndef plantar(df, v, s):\n    raise KeyError('segredo-xyz')\n",
                     encoding="utf-8")
    js.write_text("[]", encoding="utf-8")
    (tmp_path / "falso.sha256").write_text(ev.sha256(js) + "  falso.json\n", encoding="utf-8")
    runs = tmp_path / "runs.jsonl"
    monkeypatch.setattr(v3_eval, "_committed_sha", lambda root, rel: "0" * 64)  # a árvore pode estar por commitar
    monkeypatch.setattr(ev, "N_ATLETAS", 2)
    monkeypatch.setattr(ev, "ProcessPoolExecutor", ThreadPoolExecutor)
    spec = importlib.util.spec_from_file_location(
        "selado", Path(__file__).resolve().parents[1] / "scripts" / "avaliar_explorador_selado.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(sys, "argv", ["x", "--seeds", "tune5", "--sha-modulo", ev.sha256(falso), "--modulo", str(falso),
                                      "--json", str(js), "--sha-json-ficheiro", str(tmp_path / "falso.sha256"),
                                      "--g6", str(tmp_path / "g6"), "--runs", str(runs), "--workers", "1"])
    saidas = []
    for _ in range(2):
        with pytest.raises(SystemExit) as e:
            mod.main()
        assert e.value.code == 1
        saidas.append(capsys.readouterr().out)
    texto = runs.read_text(encoding="utf-8")
    linhas = [json.loads(x) for x in texto.splitlines()]
    assert [x["status"] for x in linhas] == ["inicio", "aborted"] and linhas[1]["erro"] == "KeyError"
    assert "abortado: KeyError" in saidas[0] and "já correu" in saidas[1]
    assert "segredo-xyz" not in texto + "".join(saidas)


@pytest.mark.skipif(os.name != "nt", reason="caminho selado do Windows")
@pytest.mark.parametrize(("corrida", "campo"), [("gerar", "--modulo"), ("dev", "--json")])
def test_cli_dev_recusa_o_caminho_selado(tmp_path, corrida, campo):
    """R25: `gerar`/`dev` recusam módulo ou JSON dentro da pasta selada (resolvido, sem distinguir maiúsculas). O
    ficheiro dado não existe: o teste nunca aponta para conteúdo selado."""
    import subprocess
    import sys
    from pathlib import Path
    ml = Path(__file__).resolve().parents[1]
    dentro = str(ev.SELADO.parent / "x" / ".." / ev.SELADO.name.upper() / "nao-existe.py")
    args = {"--modulo": str(ml / "scripts" / "plantar_dev.py"), "--json": str(ml / "scripts" / "efeitos_dev.json"), campo: dentro}
    r = subprocess.run([sys.executable, "-m", "aquastats_ml.explorer_eval", corrida, "--out", str(tmp_path), "--plantado",
                        str(tmp_path), "--base", str(tmp_path), *[x for k, v in args.items() for x in (k, v)]],
                       capture_output=True, text=True, encoding="utf-8", cwd=ml)
    assert r.returncode == 1 and "R25" in r.stderr and not any(tmp_path.iterdir())


def test_selado_sha_errado_sai_sem_registar(tmp_path):
    r, runs = _selado(tmp_path, "0" * 64)
    assert r.returncode == 1 and "não confere" in r.stdout and not runs.exists() and not (tmp_path / "g6").exists()


def test_selado_nao_corre_segunda_vez(tmp_path):
    import hashlib
    from pathlib import Path
    sha = hashlib.sha256((Path(__file__).resolve().parents[1] / "scripts" / "plantar_dev.py").read_bytes()).hexdigest()
    antes = '{"kind": "explorador-selado", "seeds": [5001, 5002, 5003, 5004, 5005], "status": "aborted"}'
    r, runs = _selado(tmp_path, sha, [antes])
    assert r.returncode == 1 and "já correu" in r.stdout and runs.read_text(encoding="utf-8").splitlines() == [antes]
