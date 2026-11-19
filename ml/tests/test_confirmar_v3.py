"""Guarda da confirmação única (ml/scripts/confirmar_v3.py, Task 15 R3): recusa com qualquer linha das sementes,
recusa da segunda corrida e caminho `aborted` só com o tipo do erro. Nunca toca no runs.jsonl real nem em 5201–5215."""
import hashlib
import importlib.util
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from aquastats_ml import export6
from aquastats_ml.seeds import SEED_SETS

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "confirmar_v3.py"
REAL_RUNS = Path(__file__).resolve().parents[2] / "docs" / "ml" / "runs.jsonl"


@pytest.fixture
def mod():
    spec = importlib.util.spec_from_file_location("confirmar_v3", SCRIPT)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def _main(mod, monkeypatch, capsys, *argv):
    monkeypatch.setattr(sys, "argv", ["confirmar_v3.py", *argv])
    with pytest.raises(SystemExit) as e:
        mod.main()
    return e.value.code, capsys.readouterr().out


def _real_intacto():
    return hashlib.sha256(REAL_RUNS.read_bytes()).hexdigest()


@pytest.mark.parametrize("linha", [{"seedSet": "confirm5", "seeds": [], "status": "inicio"},
                                   {"seedSet": "confirm5", "status": "aborted"},
                                   {"seedSet": "outro", "seeds": [5001, 5207]}])
def test_guarda_recusa_qualquer_linha_das_sementes(tmp_path, mod, linha):
    runs = tmp_path / "runs.jsonl"
    runs.write_text('{"seedSet": "tune5", "seeds": [5001]}\n' + json.dumps(linha) + "\n", encoding="utf-8")
    assert mod.ja_correu(runs, "confirm5", list(SEED_SETS["confirm5"]))


def test_guarda_deixa_passar_sem_linhas_das_sementes(tmp_path, mod):
    runs = tmp_path / "runs.jsonl"
    assert not mod.ja_correu(runs, "confirm5", list(SEED_SETS["confirm5"]))
    runs.write_text('{"seedSet": "dev5", "seeds": [5101, 5115]}\n\n', encoding="utf-8")
    assert not mod.ja_correu(runs, "confirm5", list(SEED_SETS["confirm5"]))


def test_real_recusa_segunda_corrida_antes_de_tudo(tmp_path, mod, monkeypatch, capsys):
    """Modo real (sem --ensaio), com os caminhos fixos desviados para tmp: uma linha `inicio` de confirm5 basta."""
    antes = '{"seedSet": "confirm5", "seeds": [5201], "status": "inicio"}'
    runs = tmp_path / "runs.jsonl"
    runs.write_text(antes + "\n", encoding="utf-8")
    monkeypatch.setattr(mod, "RUNS", runs)
    monkeypatch.setattr(mod, "G6", tmp_path / "g6")
    monkeypatch.setattr(mod, "RESULTADOS", tmp_path / "res")
    monkeypatch.setattr(mod, "_verificar", lambda: pytest.fail("verificou antes da guarda"))
    code, out = _main(mod, monkeypatch, capsys)
    assert code == 1 and "já correu" in out
    assert runs.read_text(encoding="utf-8").splitlines() == [antes] and not (tmp_path / "g6").exists()


def test_real_so_com_os_caminhos_fixos(tmp_path, mod, monkeypatch, capsys):
    code, out = _main(mod, monkeypatch, capsys, "--runs", str(tmp_path / "runs.jsonl"))
    assert code == 1 and "caminhos fixos" in out and not any(tmp_path.iterdir())


@pytest.mark.parametrize("campo", ["--runs", "--g6", "--resultados"])
def test_ensaio_recusa_os_caminhos_reais(tmp_path, mod, monkeypatch, capsys, campo):
    real = {"--runs": mod.RUNS, "--g6": mod.G6, "--resultados": mod.RESULTADOS}[campo]
    args = {"--runs": tmp_path / "runs.jsonl", "--g6": tmp_path / "g6", "--resultados": tmp_path / "res", campo: real}
    sha = _real_intacto()
    code, out = _main(mod, monkeypatch, capsys, "--ensaio", *[str(x) for k, v in args.items() for x in (k, v)])
    assert code == 1 and "ensaio" in out and _real_intacto() == sha and not any(tmp_path.iterdir())


def test_ensaio_recusa_pasta_de_dados_usada(tmp_path, mod, monkeypatch, capsys):
    (tmp_path / "g6").mkdir()
    (tmp_path / "g6" / "5001_g6.csv").write_text("x", encoding="utf-8")
    monkeypatch.setattr(mod, "_verificar", lambda: {p: "0" * 64 for p in mod.FROZEN})
    code, out = _main(mod, monkeypatch, capsys, "--ensaio", "--g6", str(tmp_path / "g6"), "--runs",
                      str(tmp_path / "runs.jsonl"), "--resultados", str(tmp_path / "res"))
    assert code == 1 and "pasta nova" in out and not (tmp_path / "runs.jsonl").exists()


def test_abortado_regista_so_o_tipo_e_nao_repete(tmp_path, mod, monkeypatch, capsys):
    """`inicio` e depois `aborted` só com o tipo do erro (a geração falha); a segunda corrida é recusada sem escrever."""
    def falha(*a, **k):
        raise KeyError("segredo-xyz")

    monkeypatch.setattr(mod, "_verificar", lambda: {p: "0" * 64 for p in mod.FROZEN})
    monkeypatch.setattr(mod, "ProcessPoolExecutor", ThreadPoolExecutor)
    monkeypatch.setattr(export6, "export", falha)
    runs = tmp_path / "runs.jsonl"
    args = ("--ensaio", "--g6", str(tmp_path / "g6"), "--runs", str(runs), "--resultados", str(tmp_path / "res"))
    monkeypatch.setattr(sys, "argv", ["confirmar_v3.py", *args])
    with pytest.raises(KeyError):
        mod.main()
    capsys.readouterr()
    linhas = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines()]
    assert [x["status"] for x in linhas] == ["inicio", "aborted"]
    assert all(x["seedSet"] == "tune5" and x["kind"] == "confirmacao" and x["ensaio"] for x in linhas)
    assert linhas[1]["erro"] == "KeyError" and len(linhas[0]["token"]) == 32
    assert "segredo-xyz" not in runs.read_text(encoding="utf-8") and not (tmp_path / "res").exists()
    texto = runs.read_text(encoding="utf-8")
    code, out = _main(mod, monkeypatch, capsys, *args)
    assert code == 1 and "já correu" in out and runs.read_text(encoding="utf-8") == texto
