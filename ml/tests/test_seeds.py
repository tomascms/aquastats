import json
import re
from pathlib import Path

import pytest

from aquastats_ml.seeds import SEED_SETS, check_dev_once, resolve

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


def test_confirm7_fresh(tmp_path):
    assert len(resolve("confirm7", tmp_path / "runs.jsonl")) == 1000


def test_confirm7_once(tmp_path):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(json.dumps({"seedSet": "g7confirm7", "seeds": [23005], "status": "aborted"}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="confirm7"):
        resolve("confirm7", runs)


def test_dev7_once(tmp_path):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(json.dumps({"seedSet": "g7dev7", "experiment": "v4-v4", "seeds": [21001]}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError):
        check_dev_once("v4-v4", [21001], runs)
    check_dev_once("v4-B", [21001], runs)
