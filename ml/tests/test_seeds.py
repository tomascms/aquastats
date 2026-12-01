import json
import re
from pathlib import Path

import pytest

from aquastats_ml.seeds import SEED_SETS, check_confirm7, check_dev_once, resolve

ROOT = Path(__file__).resolve().parents[2]


def test_refuses_spent_seeds(tmp_path):
    for spent in ("4001", "2001-2003", "6215"):
        with pytest.raises(ValueError):
            resolve(spent, tmp_path / "runs.jsonl")


@pytest.mark.parametrize("spec", ["dev", "confirm", "7101", "7101-7114", "7100-7115", "8001-8015", "8015"])
def test_closed_dev_and_confirm_are_spent_for_any_spec(tmp_path, spec):
    with pytest.raises(ValueError, match="gastas"):
        resolve(spec, tmp_path / "runs.jsonl")


def test_tune_still_runs(tmp_path):
    assert resolve("tune", tmp_path / "runs.jsonl") == list(range(7001, 7006))
    assert resolve("7001-7005", tmp_path / "runs.jsonl") == list(range(7001, 7006))


def _line(save, seed_set="v2confirm"):
    return json.dumps({"seedSet": seed_set, "seeds": [8001], "save": save}) + "\n"


@pytest.mark.parametrize("spec", ["confirm", "8001-8015", "8001"])
def test_confirm_needs_ts_export_and_runs_once(tmp_path, spec, guards_before_close):
    runs = tmp_path / "runs.jsonl"
    with pytest.raises(ValueError, match="exportação"):  # sem registo de exportação TS ou sem ficheiro
        resolve(spec, runs)
    runs.write_text(_line("export-ml-confirm"), encoding="utf-8")
    assert resolve(spec, runs)[0] == 8001  # só a exportação TS: ainda livre
    runs.write_text(_line("export-ml-confirm") + _line("py-confirm"), encoding="utf-8")  # pré-registo (ou abortada)
    with pytest.raises(ValueError, match="uso único"):
        resolve(spec, runs)
    assert resolve("dev", runs) == list(range(7101, 7116))


def test_export_prefix_is_exact(tmp_path, guards_before_close):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(_line("export-ml-confirm") + _line("xexport-ml-confirm"), encoding="utf-8")
    with pytest.raises(ValueError, match="uso único"):
        resolve("confirm", runs)


def test_seed_sets_match_ts():
    src = (ROOT / "apps/web/src/lib/ml/runs.ts").read_text(encoding="utf-8")
    ts = {}
    for name in ("V2_SEED_SETS", "V3_SEED_SETS", "V4_SEED_SETS"):
        body = re.search(name + r" = \{(.*?)\} as const", src).group(1)
        ts |= {k: (int(a), int(b)) for k, a, b in re.findall(r"(\w+): \[(\d+), (\d+)\]", body)}
    assert ts == {k: (r.start, r.stop - 1) for k, r in SEED_SETS.items()}


def test_dev_once_per_experiment(tmp_path):
    from aquastats_ml.seeds import check_dev_once
    runs = tmp_path / "runs.jsonl"
    line = lambda **k: json.dumps({"seedSet": "v2dev", "seeds": list(range(7101, 7116)), **k}) + "\n"  # noqa: E731
    runs.write_text(line(save="export-ml-dev") + line(save="v2-h1-ensaio", experiment="H1", ensaio=True), encoding="utf-8")
    check_dev_once("H1", [7101], runs)  # 1.ª corrida: a exportação TS e um ensaio não contam
    with runs.open("a", encoding="utf-8") as f:
        f.write(line(save="v2-h1", experiment="H1", status="aborted"))
    with pytest.raises(ValueError, match="uma corrida por experiência"):
        check_dev_once("H1", [7101], runs)  # 2.ª recusada, mesmo depois de abortada
    with pytest.raises(ValueError, match="uma corrida por experiência"):
        check_dev_once("H1", [7115], runs)  # qualquer spec que toque 7101–7115
    check_dev_once("H2", [7101], runs)  # outra experiência continua livre
    check_dev_once("H1", [7001], runs)  # ajuste pode repetir-se


def test_benchmark_refuses_second_dev_run(tmp_path, guards_before_close):
    from aquastats_ml import benchmark
    runs = tmp_path / "runs.jsonl"
    runs.write_text(json.dumps({"seedSet": "v2dev", "seeds": [7101], "save": "v2-h1", "experiment": "H1"}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="uma corrida por experiência"):
        benchmark.main(["--seeds", "dev", "--experiment", "H1"], runs, tmp_path, tmp_path / "nao-existe")
    assert len(runs.read_text(encoding="utf-8").splitlines()) == 1  # recusa antes de registar


def test_v3_sets_dev5_once_and_confirm5_spent(tmp_path):
    from aquastats_ml.seeds import SPENT, check_dev_once
    runs = tmp_path / "runs.jsonl"
    assert resolve("tune5", runs) == list(range(5001, 5006))
    assert resolve("dev5", runs) == list(range(5101, 5116))
    with pytest.raises(ValueError, match="gastas"):  # confirmação única do v3.0 feita (2026-11-19)
        resolve("confirm5", runs)
    assert SPENT & set(range(5001, 5300)) == set(range(5201, 5216))
    check_dev_once("P1", [5101], runs)
    runs.write_text(json.dumps({"seedSet": "dev5", "seeds": list(range(5101, 5116)), "save": "p1", "experiment": "P1"}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="uma corrida por experiência"):
        check_dev_once("P1", [5115], runs)
    check_dev_once("P2", [5101], runs)
    check_dev_once("P1", [5001], runs)


def test_v4_sets():
    assert len(resolve("tune7")) == 200
    d = resolve("dev7")
    assert d[0] == 21001 and d[-1] == 22000


def test_confirm7_gasto_resolve_recusa(tmp_path):
    for s in ("23001", "24000", "confirm7"):  # confirm7 gasto em 2026-12-01: recusa mesmo com o registo vazio
        with pytest.raises(ValueError, match="gastas"):
            resolve(s, tmp_path / "runs.jsonl")


def test_confirm7_fresh(tmp_path):
    check_confirm7(tmp_path / "runs.jsonl")  # a guarda de uso único continua a valer por si


def _anuladas():
    base = {"experiment": "v4-B", "fase": "confirm7", "seedSet": "g7confirm7", "seeds": [23001, 23002]}
    return [{**base, "date": "2026-11-30T21:29:31.940Z", "status": "inicio", "kind": "confirmacao", "token": "73c10ebfafe812ef76cd3c91bf9c2459"},
            {**base, "date": "2026-11-30T21:29:33.452Z", "status": "aborted", "kind": "confirmacao", "token": "73c10ebfafe812ef76cd3c91bf9c2459"}]


def _escrever(p, rows):
    p.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return p


def _inicio(token):
    return {"experiment": "v4-B", "fase": "confirm7", "seedSet": "g7confirm7", "seeds": [23001], "date": "2026-12-01T10:00:00.000Z",
            "status": "inicio", "kind": "confirmacao", "token": token}


def test_confirm7_anuladas_nao_contam(tmp_path):
    check_confirm7(_escrever(tmp_path / "r.jsonl", _anuladas()))


def test_confirm7_aborted_com_outra_data_conta(tmp_path):
    rows = _anuladas()[:1] + [{**_anuladas()[1], "date": "2026-11-30T21:29:33.453Z"}]
    with pytest.raises(ValueError, match="confirm7"):
        check_confirm7(_escrever(tmp_path / "r.jsonl", rows))


def test_confirm7_token_da_corrida(tmp_path, monkeypatch):
    monkeypatch.delenv("AQUASTATS_CONFIRM7_TOKEN", raising=False)
    runs = _escrever(tmp_path / "r.jsonl", _anuladas() + [_inicio("T")])
    with pytest.raises(ValueError, match="confirm7"):
        check_confirm7(runs)  # sem a variável, o inicio gasta
    monkeypatch.setenv("AQUASTATS_CONFIRM7_TOKEN", "T")
    check_confirm7(runs)
    monkeypatch.setenv("AQUASTATS_CONFIRM7_TOKEN", "outro")
    with pytest.raises(ValueError, match="confirm7"):
        check_confirm7(runs)
    monkeypatch.setenv("AQUASTATS_CONFIRM7_TOKEN", "T")
    with pytest.raises(ValueError, match="confirm7"):  # qualquer outra linha continua a gastar
        check_confirm7(_escrever(tmp_path / "r2.jsonl", _anuladas() + [_inicio("T"), {**_inicio("T"), "status": "aborted"}]))


def test_confirm7_gerador_em_subprocesso_com_token(tmp_path):
    """Reprodução do erro de 2026-11-30: o gerador (outro processo) chama check_confirm7 depois do inicio da corrida."""
    import os
    import subprocess
    import sys
    runs = _escrever(tmp_path / "r.jsonl", _anuladas() + [_inicio("T")])
    code = "import sys; from pathlib import Path; from aquastats_ml.seeds import check_confirm7; check_confirm7(Path(sys.argv[1]))"
    env = {k: v for k, v in os.environ.items() if k != "AQUASTATS_CONFIRM7_TOKEN"}
    assert subprocess.run([sys.executable, "-c", code, str(runs)], env={**env, "AQUASTATS_CONFIRM7_TOKEN": "T"}).returncode == 0
    assert subprocess.run([sys.executable, "-c", code, str(runs)], env=env).returncode != 0


def test_confirm7_once(tmp_path):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(json.dumps({"seedSet": "g7confirm7", "seeds": [23005], "status": "aborted"}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="confirm7"):
        check_confirm7(runs)


def test_dev7_once(tmp_path):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(json.dumps({"seedSet": "g7dev7", "experiment": "v4-v4", "seeds": [21001]}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError):
        check_dev_once("v4-v4", [21001], runs)
    check_dev_once("v4-B", [21001], runs)
