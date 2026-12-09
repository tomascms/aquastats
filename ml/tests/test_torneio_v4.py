"""Runner do torneio v4 (ml/scripts/torneio_v4.py): N, grelha, dev7, decidir-dev7 e confirm7 com pastas e runs.jsonl
temporários, gerador e ponte substituídos por stubs (o confirm7 real é de uso único). Nunca toca no runs.jsonl real,
nem em dados reais de dev7/confirm7."""
import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from aquastats_ml import v4_b
from aquastats_ml.g7_formato import CELL_ORDER

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "torneio_v4.py"
REAL_RUNS = Path(__file__).resolve().parents[2] / "docs" / "ml" / "runs.jsonl"

# Stub do gerador (escreve clubes mínimos válidos para o g7_formato) e da ponte (linha no registo, manifest, e no
# confirm7 a mesma guarda que assertSingleConfirmation em runs.ts).
STUB = r'''
import json, os, sys
from pathlib import Path
from aquastats_ml.g7_formato import CELL_ORDER
modo, conj, sem, *resto = sys.argv[1:]
a, b = map(int, sem.split("-"))
seeds = list(range(a, b + 1))
if modo == "gerar":
    out = Path(resto[0]) / conj
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for s in seeds:
        f, t, d = CELL_ORDER[(s - a) % len(CELL_ORDER)]
        if os.environ.get("STUB_VIOLAR") and s == a:
            f = "limiar" if f != "limiar" else "polarizada"
        rows.append(f"{s},{f},{t},{d}")
        n = {"pequeno": 2, "medio": 20, "grande": 46}[t]
        ath = [{"id": f"a{i}"} for i in range(n)]
        w = [{"id": "w1", "date": "2025-09-01", "shift": "morning", "athleteIds": ["a0", "a1"]}]
        logs = [{"id": "t0", "workoutId": "w1", "athleteId": "a0"}, {"id": "t1", "workoutId": "w1", "athleteId": "a1"}]
        (out / f"{s}.json").write_text(json.dumps({"athletes": ath, "workouts": w, "timeLogs": logs}), encoding="utf-8")
    (out / "cells.csv").write_text("seed,filosofia,tamanho,densidade\n" + "\n".join(rows) + "\n", encoding="utf-8")
else:
    base, runs, token = resto
    lines = [json.loads(x) for x in Path(runs).read_text(encoding="utf-8").splitlines() if x.strip()]
    if conj == "confirm7":
        t = [r for r in lines if r.get("seedSet") == conj or set(r.get("seeds") or []) & set(seeds)]
        if len(t) != 1 or t[0].get("kind") != "confirmacao" or t[0].get("status") != "inicio" or t[0].get("token") != token:
            sys.exit(3)
    with open(runs, "a", encoding="utf-8") as fh:
        fh.write(json.dumps({"seedSet": "g7" + conj, "seeds": seeds, "experiment": "ponte", "token": token}) + "\n")
    lab = ("v1.0.1", "v3.0", "último valor", "v4.0")
    man = {"perSeed": [{"seed": s, "preditores": {l: {"fugasTempo": 0, "fugasAtletas": {"rep": 0, "dia": 0}} for l in lab}} for s in seeds]}
    (Path(base) / conj / f"manifest_{a}-{b}.json").write_text(json.dumps(man), encoding="utf-8")
'''


def _crit(dmape=-0.3, p=0.01, passa=True):
    """Critérios no formato de v4_eval.criteria (células como tuplos)."""
    cells = {c: (-0.1 if passa else 0.2) for c in CELL_ORDER}
    return {"leaks": 0, "c0": True, "dmape": dmape, "lo": dmape - 0.1, "hi": dmape + 0.05, "c1": passa,
            "dm": {"stat": -3.0, "p": p}, "cells": cells, "falhadas": [] if passa else list(CELL_ORDER), "c3": passa,
            "cobertura": 0.8, "c4": True, "vazias": 0, "vaziasPorCelula": {CELL_ORDER[0]: 1}, "n": 100, "clusters": 48,
            "outros": {}}


def _modulo():
    spec = importlib.util.spec_from_file_location("torneio_v4", SCRIPT)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


@pytest.fixture
def env(tmp_path, monkeypatch):
    m = _modulo()
    # confirm7 real já gasto (2026-12-01): os testes ensaiam o runner com registo temporário, por isso levantam só aqui o SPENT
    from aquastats_ml import seeds as seeds_mod
    monkeypatch.setattr(seeds_mod, "SPENT", {s for s in seeds_mod.SPENT if not 23001 <= s <= 24000})
    sel = tmp_path / "selado"
    sel.mkdir()
    linhas = []
    for nome in ("gerador7.py", "gerar7.py", "bateria7.py"):
        (sel / nome).write_text(f"# falso {nome}\n", encoding="utf-8")
        linhas.append(f"{hashlib.sha256((sel / nome).read_bytes()).hexdigest()}  {nome}")
    (tmp_path / "g7.sha256").write_text("\n".join(linhas) + "\n", encoding="utf-8")
    stub = tmp_path / "stub.py"
    stub.write_text(STUB, encoding="utf-8")
    monkeypatch.setenv("AQUASTATS_G7_SELADO", str(sel))
    monkeypatch.setattr(m, "SHA_FILE", tmp_path / "g7.sha256")
    monkeypatch.setattr(m, "N_CLUBES", 48)  # 2 clubes por célula
    monkeypatch.setattr(m, "congelado", lambda: {"ficheiro": "sha"})
    calls = {"gerar": [], "ponte": [], "b": [], "avaliar": []}
    runs = tmp_path / "runs.jsonl"

    def gen(conjunto, a, b, out):
        calls["gerar"].append(len(_lines(runs)))  # linhas no registo no momento em que o gerador corre
        return [sys.executable, str(stub), "gerar", conjunto, f"{a}-{b}", str(out)]

    def bridge(conjunto, a, b, base, runs_, token=None, **kw):
        calls["ponte"].append((a, b, token))
        return [sys.executable, str(stub), "ponte", conjunto, f"{a}-{b}", str(base), str(runs_), token or ""]

    crit = {"v4": _crit(), "B": _crit()}

    def avaliar(d, seeds, concorrente, workers=1):
        calls["avaliar"].append((Path(d).name, seeds[0], seeds[-1], concorrente))
        return crit[concorrente]

    monkeypatch.setattr(m, "gen_cmd", gen)
    monkeypatch.setattr(m, "bridge_cmd", bridge)
    monkeypatch.setattr(m, "avaliar", avaliar)
    monkeypatch.setattr(m, "correr_b", lambda d, seeds, params=None: calls["b"].append((Path(d).name, seeds[0], seeds[-1])))
    real = hashlib.sha256(REAL_RUNS.read_bytes()).hexdigest()
    ns = type("E", (), {})()
    ns.m, ns.calls, ns.crit, ns.runs, ns.res, ns.dados, ns.tmp = m, calls, crit, runs, tmp_path / "res", tmp_path / "dados", tmp_path
    yield ns
    assert hashlib.sha256(REAL_RUNS.read_bytes()).hexdigest() == real, "o runs.jsonl real mudou"


def _lines(runs: Path) -> list[dict]:
    return [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines() if x.strip()] if runs.exists() else []


def _run(e, *argv):
    return e.m.main([*argv, "--runs", str(e.runs), "--resultados", str(e.res), "--dados", str(e.dados), "--workers", "2"])


# ---------- N e grelha ----------

def test_compute_n(env):
    n = env.m.compute_n
    assert n(130) == 984  # 48 h / 130 s = 1329 → teto 1000 → múltiplo de 24
    assert n(250) == 672  # 691 → 672
    assert n(360) == 480  # exatamente o chão
    with pytest.raises(env.m.Bloqueado):
        n(361)  # 480 × 361 s > 48 h: pára e pergunta ao dono


@pytest.mark.parametrize("ponto", [{"form": {"qTrend": 0}}, {"form": {"qLevel": -1e-6}}, {"form": {"phii": 0.9}},
                                   {"refitDays": 21}, {"nuu": 3}, {"iterations": 0}])
def test_grelha_invalida(env, ponto):
    with pytest.raises(ValueError):
        env.m.validar_grelha([{}, ponto])


def test_grelha_valida(env):
    env.m.validar_grelha([{}, {"form": {"qTrend": 1e-8, "phi": 0.95}, "refitDays": 7, "nu": 6, "iterations": 5}])


# ---------- congelado (o código que corre é o do pré-registo) ----------

@pytest.fixture
def repo(tmp_path, monkeypatch):
    """Repositório git temporário: um ficheiro de código x/a.py e o pré-registo com a tabela de SHA-256."""
    m = _modulo()
    r = tmp_path / "repo"
    (r / "x").mkdir(parents=True)
    (r / "docs" / "ml").mkdir(parents=True)

    def git(*a):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", *a], cwd=r,
                       check=True, capture_output=True)

    def pre(sha, tabela=True):
        linha = f"| `x/a.py` | `{sha}` |\n" if tabela else ""
        (r / m.PRE_REGISTO).write_bytes(("# pré-registo\n\n| Ficheiro | SHA-256 |\n|---|---|\n" + linha).encode())  # blob LF

    def commit():
        git("add", "-A")
        git("commit", "-q", "-m", "c")

    git("init", "-q")
    codigo = b"print(1)\n"
    (r / "x" / "a.py").write_bytes(codigo)
    monkeypatch.setattr(m, "ROOT", r)
    ns = type("R", (), {})()
    ns.m, ns.r, ns.pre, ns.commit, ns.sha = m, r, pre, commit, hashlib.sha256(codigo).hexdigest()
    return ns


def test_congelado_passa_com_tabela_e_disco_iguais_a_head(repo):
    repo.pre(repo.sha)
    repo.commit()
    out = repo.m.congelado()
    assert out["x/a.py"] == repo.sha and set(out) == {repo.m.PRE_REGISTO, "x/a.py"}
    (repo.r / "x" / "a.py").write_bytes(b"print(1)\r\n")  # só o fim de linha (checkout com CRLF): é o mesmo código
    assert repo.m.congelado()["x/a.py"] == repo.sha


def test_congelado_recusa_codigo_mudado_e_commitado_depois(repo):
    repo.pre(repo.sha)
    repo.commit()
    (repo.r / "x" / "a.py").write_bytes(b"print(2)\n")
    repo.commit()
    with pytest.raises(ValueError, match="x/a.py mudou desde o pré-registo"):
        repo.m.congelado()


def test_congelado_adenda_substitui_a_linha_antiga(repo):
    antigo = repo.sha
    (repo.r / "x" / "a.py").write_bytes(b"print(2)\n")
    novo = hashlib.sha256(b"print(2)\n").hexdigest()
    repo.pre(antigo)
    with (repo.r / repo.m.PRE_REGISTO).open("ab") as f:
        f.write(f"\n## Adenda\n\n| Ficheiro | SHA-256 |\n|---|---|\n| `x/a.py` | `{novo}` |\n".encode())
    repo.commit()
    assert repo.m.congelado()["x/a.py"] == novo
    (repo.r / "x" / "a.py").write_bytes(b"print(1)\n")  # de volta ao código da §9: já não é o congelado
    repo.commit()
    with pytest.raises(ValueError, match="x/a.py mudou desde o pré-registo"):
        repo.m.congelado()


def test_congelado_recusa_sem_tabela(repo):
    repo.pre(repo.sha, tabela=False)
    repo.commit()
    with pytest.raises(ValueError, match="sem a tabela"):
        repo.m.congelado()


def test_congelado_recusa_codigo_por_commitar(repo):
    repo.pre(repo.sha)
    repo.commit()
    (repo.r / "x" / "a.py").write_bytes(b"print(2)\n")  # HEAD bate com a tabela, mas o que correria é outro
    with pytest.raises(ValueError, match="x/a.py em disco"):
        repo.m.congelado()


def test_congelado_recusa_pre_registo_por_commitar(repo):
    repo.pre(repo.sha)
    repo.commit()
    repo.pre("0" * 64)
    with pytest.raises(ValueError, match="pre-registo-v4.md em disco"):
        repo.m.congelado()


# ---------- chave da cache da afinação ----------

def test_chave_v4_muda_com_o_codigo(env, monkeypatch):
    m = env.m
    assert "apps/web/src/lib/ml/v4/model.ts" in m.CODIGO_V4  # onde vivem os valores por omissão (V4_DEFAULT_HYPER)
    assert not any(p.endswith(".test.ts") for p in m.CODIGO_V4)
    k = m.chave_v4({"iterations": 2}, [20001, 20048], "v4")
    assert k == m.chave_v4({"iterations": 2}, [20001, 20048], "v4")
    assert k != m.chave_v4({"iterations": 3}, [20001, 20048], "v4") != m.chave_v4({"iterations": 2}, [20001, 20024], "v4")
    monkeypatch.setattr(m, "_sha_codigo", lambda paths: "outro")
    assert m.chave_v4({"iterations": 2}, [20001, 20048], "v4") != k


def test_chave_b_muda_com_os_valores_por_omissao_e_o_codigo(env, monkeypatch):
    m = env.m
    assert "ml/src/aquastats_ml/v4_b.py" in m.CODIGO_B
    k = m.chave_b({}, [20001, 20048], "t")
    assert k == m.chave_b({"learning_rate": v4_b.LGB_PARAMS["learning_rate"]}, [20001, 20048], "t")  # o ponto efetivo
    monkeypatch.setitem(v4_b.LGB_PARAMS, "learning_rate", 0.5)
    k2 = m.chave_b({}, [20001, 20048], "t")
    assert k2 != k
    monkeypatch.setattr(m, "_sha_codigo", lambda paths: "outro")
    assert m.chave_b({}, [20001, 20048], "t") != k2


def test_sha_codigo_muda_com_os_bytes_e_ignora_o_fim_de_linha(env, monkeypatch, tmp_path):
    m = env.m
    (tmp_path / "x").mkdir()
    f = tmp_path / "x" / "a.ts"
    f.write_bytes(b"export const A = 1;\n")
    monkeypatch.setattr(m, "ROOT", tmp_path)
    s = m._sha_codigo(["x/a.ts"])
    f.write_bytes(b"export const A = 1;\r\n")
    assert m._sha_codigo(["x/a.ts"]) == s
    f.write_bytes(b"export const A = 2;\n")
    assert m._sha_codigo(["x/a.ts"]) != s


def test_afinar_so_tune7(env):
    with pytest.raises(ValueError):
        _run(env, "--fase", "afinar", "--sementes", "21001-21002")
    assert not env.runs.exists() and env.calls["ponte"] == []


def test_params_b_chegam_ao_lightgbm(monkeypatch):
    vistos = []

    class Falso:
        def __init__(self, **kw):
            vistos.append(kw)

        def fit(self, X, y):
            return self

        def predict(self, X):
            return np.zeros(len(X))

    monkeypatch.setattr(v4_b.lgb, "LGBMRegressor", Falso)
    from test_v4_b import _club
    reps, ctx, v3 = _club(n_days=60)
    v4_b.predict_b(reps, ctx, v3, "dia", 1)
    v4_b.predict_b(reps, ctx, v3, "dia", 1, params={"num_leaves": 7})
    n = len(vistos) // 2
    assert vistos[0]["num_leaves"] == v4_b.LGB_PARAMS["num_leaves"]
    assert all(v["num_leaves"] == 7 and v["n_estimators"] == v4_b.LGB_PARAMS["n_estimators"] for v in vistos[n:])


# ---------- dev7 ----------

def test_dev7_aborta_com_violacao_estratificada(env, monkeypatch):
    monkeypatch.setenv("STUB_VIOLAR", "1")
    with pytest.raises(RuntimeError, match="g7_formato"):
        _run(env, "--fase", "dev7", "--concorrente", "v4")
    st = [(r.get("experiment"), r.get("status")) for r in _lines(env.runs)]
    assert st == [("v4-v4", "inicio"), ("v4-v4", "aborted")]
    assert env.calls["ponte"] == [] and not (env.res / "v4-dev7-v4.json").exists()


def test_dev7_uma_vez_por_concorrente(env):
    _run(env, "--fase", "dev7", "--concorrente", "v4")
    linhas = _lines(env.runs)
    assert [r["seeds"][0] for r in linhas if r.get("experiment") == "ponte"] == [21001, 21025]  # 2 trabalhadores
    assert linhas[0]["seeds"] == list(range(21001, 21049)) and linhas[0]["seedSet"] == "g7dev7"
    assert linhas[-1]["status"] == "feito"
    out = json.loads((env.res / "v4-dev7-v4.json").read_text(encoding="utf-8"))
    assert "sintético" in out["titulo"] and out["criteria"]["falhadas"] == []
    antes = len(linhas)
    with pytest.raises(ValueError, match="uma corrida por experiência"):
        _run(env, "--fase", "dev7", "--concorrente", "v4")
    assert len(_lines(env.runs)) == antes
    # o B corre a sua dev7 nas tabelas já escritas, sem gerar nem correr a ponte
    _run(env, "--fase", "dev7", "--concorrente", "B")
    assert len(env.calls["gerar"]) == 1 and len(env.calls["ponte"]) == 2
    assert env.calls["b"] == [("dev7", 21001, 21048)]
    assert (env.res / "v4-dev7-B.json").exists()
    with pytest.raises(ValueError, match="uma corrida por experiência"):
        _run(env, "--fase", "dev7", "--concorrente", "B")


def test_dev7_b_sem_tabelas_recusa_sem_linha(env):
    with pytest.raises(ValueError):
        _run(env, "--fase", "dev7", "--concorrente", "B")
    assert not env.runs.exists()


# ---------- decidir-dev7 ----------

def _dev7_json(e, c, crit):
    e.res.mkdir(exist_ok=True)
    (e.res / f"v4-dev7-{c}.json").write_text(json.dumps({"criteria": e.m._json(crit)}), encoding="utf-8")


@pytest.mark.parametrize("v4,b,vai", [
    (_crit(dmape=-0.2, p=0.02), _crit(dmape=-0.4, p=0.03), "B"),   # passam os dois (Holm): o de maior ganho
    (_crit(dmape=-0.5, p=0.02), _crit(dmape=-0.4, p=0.03), "v4"),
    (_crit(dmape=-0.2, p=0.02), _crit(dmape=-0.9, passa=False), "v4"),  # só passa um: vai esse, mesmo com menor ganho
    (_crit(passa=False), _crit(passa=False), None),                 # nenhum passa: confirm7 fica por gastar
    (_crit(dmape=-0.2, p=0.04), _crit(dmape=-0.9, p=0.045), None),  # p brutos < 0,05, mas Holm (0,045 × 2) chumba
])
def test_decidir_dev7(env, v4, b, vai):
    _dev7_json(env, "v4", v4)
    _dev7_json(env, "B", b)
    _run(env, "--fase", "decidir-dev7")
    out = json.loads((env.res / "v4-dev7-decisao.json").read_text(encoding="utf-8"))
    assert out["confirm7"] == vai
    assert _lines(env.runs)[-1]["experiment"] == "v4-decisao"
    if vai is None:
        for c in ("v4", "B"):
            with pytest.raises(ValueError, match="confirm7"):
                _run(env, "--fase", "confirm7", "--concorrente", c)
        assert all(r.get("seedSet") != "g7confirm7" for r in _lines(env.runs))


# ---------- confirm7 ----------

def _decisao(e, vai):
    e.res.mkdir(exist_ok=True)
    (e.res / "v4-dev7-decisao.json").write_text(json.dumps({"confirm7": vai}), encoding="utf-8")


def test_confirm7_recusas_sem_linha(env):
    with pytest.raises(ValueError):  # sem decisão dev7
        _run(env, "--fase", "confirm7", "--concorrente", "v4")
    _decisao(env, "v4")
    with pytest.raises(ValueError):  # não é o escolhido
        _run(env, "--fase", "confirm7", "--concorrente", "B")
    assert not env.runs.exists()
    env.runs.write_text(json.dumps({"seedSet": "g7confirm7", "seeds": [23001], "status": "aborted"}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="uso único"):  # já gasta (também por uma linha aborted)
        _run(env, "--fase", "confirm7", "--concorrente", "v4")
    assert len(_lines(env.runs)) == 1 and env.calls["gerar"] == []


def test_confirm7_inicio_com_token_depois_da_guarda(env, monkeypatch):
    _decisao(env, "B")
    vistos = []
    guarda = env.m.check_confirm7

    def espia(runs):
        vistos.append(len(_lines(runs)))
        return guarda(runs)

    monkeypatch.setattr(env.m, "check_confirm7", espia)
    _run(env, "--fase", "confirm7", "--concorrente", "B")
    linhas = _lines(env.runs)
    ini = linhas[0]
    assert vistos and vistos[0] == 0  # a guarda correu antes de qualquer linha
    assert (ini["kind"], ini["status"], ini["seedSet"], ini["experiment"]) == ("confirmacao", "inicio", "g7confirm7", "v4-B")
    assert ini["seeds"] == list(range(23001, 23049)) and len(ini["token"]) == 32
    assert env.calls["gerar"] == [1]  # gerou depois do `inicio`
    assert [t for *_, t in env.calls["ponte"]] == [ini["token"]] * 2  # os dois trabalhadores passaram a guarda da ponte
    assert env.calls["b"] == [("confirm7", 23001, 23048)]
    assert linhas[-1]["status"] == "feito"
    out = json.loads((env.res / "v4-confirm7.json").read_text(encoding="utf-8"))
    assert "sintético" in out["titulo"] and out["concorrente"] == "B"
    assert out["decisao"]["criteria"]["p_holm"] == pytest.approx(0.01)  # um só teste: p bruto, sem Holm
    with pytest.raises(ValueError, match="uso único"):
        _run(env, "--fase", "confirm7", "--concorrente", "B")


def test_confirm7_inicio_passa_a_guarda_da_ponte_real(env, monkeypatch):
    """A ponte TS verdadeira aceita o `inicio` do runner (assertSingleConfirmation) com 2 trabalhadores; depois falha no
    SHA (a pasta selada é a falsa do teste) e a corrida fica `aborted`. Gerador falso, pasta e registo temporários."""
    _decisao(env, "v4")
    spec = importlib.util.spec_from_file_location("t4", SCRIPT)
    real = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(real)
    monkeypatch.setattr(env.m, "bridge_cmd", real.bridge_cmd)
    with pytest.raises(RuntimeError, match="ponte"):
        _run(env, "--fase", "confirm7", "--concorrente", "v4")
    linhas = _lines(env.runs)
    ponte = [r for r in linhas if r.get("experiment") == "ponte"]
    assert [r["seeds"][0] for r in ponte if "status" not in r] == [23001, 23025]  # as 2 passaram a guarda
    # no confirm7 a ponte só regista o tipo do erro (o SHA da pasta falsa não bate)
    assert [(r["seeds"][0], r["status"], r["reason"]) for r in ponte if "status" in r] == [(23001, "aborted", "Error"), (23025, "aborted", "Error")]
    assert linhas[-1]["status"] == "aborted" and linhas[-1]["experiment"] == "v4-v4"
    assert str(env.tmp / "selado") not in env.runs.read_text(encoding="utf-8")


def test_gerar_passa_o_token_ao_gerador(env, monkeypatch):
    m, vistos = env.m, []

    class Parou(Exception):
        pass

    def falso(cmd, **kw):
        vistos.append(kw.get("env"))
        raise Parou

    monkeypatch.setattr(m.subprocess, "run", falso)
    monkeypatch.delenv("AQUASTATS_CONFIRM7_TOKEN", raising=False)
    for token in ("T", None):
        with pytest.raises(Parou):
            m._gerar("confirm7", [23001, 23002], env.dados, token)
    assert vistos[0]["AQUASTATS_CONFIRM7_TOKEN"] == "T"
    assert vistos[1] is None
