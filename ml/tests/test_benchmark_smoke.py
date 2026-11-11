import json
from pathlib import Path

import pandas as pd
import pytest

from aquastats_ml import benchmark

FIX = Path(__file__).parent / "fixtures"


def test_benchmark_smoke(tmp_path):
    runs = tmp_path / "runs.jsonl"
    benchmark.main(["--seeds", "7001", "--save", "smoke"], runs, tmp_path, FIX)
    assert "v1.0.1" in (tmp_path / "smoke.md").read_text(encoding="utf-8")
    df = pd.read_csv(FIX / "arranque_7001_pred.csv").merge(pd.read_csv(FIX / "arranque_7001_reps.csv"), left_on="rep", right_on="id")
    df = df[(df.preditor == "v1.0.1") & df.plausible & df.limpa]
    exp = (df["mean"] - df["verdade"]).abs().groupby(df["horizonte"]).mean()
    res = json.loads((tmp_path / "smoke.json").read_text(encoding="utf-8"))
    assert res and all(abs(res[f"v1.0.1 | {h}"]["maeVsVerdade"] - m) < 1e-9 for h, m in exp.items())
    assert json.loads(runs.read_text(encoding="utf-8").splitlines()[0])["seedSet"] == "v2" + "7001"


def test_benchmark_logs_even_on_failure(tmp_path):
    runs = tmp_path / "runs.jsonl"
    with pytest.raises(FileNotFoundError):
        benchmark.main(["--seeds", "tune"], runs, tmp_path, tmp_path / "nao-existe")
    last = json.loads(runs.read_text(encoding="utf-8").splitlines()[-1])
    assert last["status"] == "aborted" and "decision" not in last and last["seedSet"] == "v2tune"


def test_datasheet_failure_spends_nothing(tmp_path, monkeypatch):
    """O SHA do gerador lê-se antes da linha de pré-corrida: a linha que decide nunca leva "unknown"."""
    runs = tmp_path / "runs.jsonl"
    monkeypatch.setattr(benchmark.data, "datasheet_sha", lambda: (_ for _ in ()).throw(ValueError("sem sha")))
    with pytest.raises(ValueError):
        benchmark.main(["--seeds", "7001"], runs, tmp_path, FIX)
    assert not runs.exists()
    monkeypatch.undo()
    benchmark.main(["--seeds", "7001", "--save", "s"], runs, tmp_path, FIX)
    assert all(json.loads(x)["generatorSha256"] != "unknown" for x in runs.read_text(encoding="utf-8").splitlines())


def test_failure_after_evaluation_is_logged(tmp_path):
    runs, out = tmp_path / "runs.jsonl", tmp_path / "ficheiro"
    out.write_text("não é pasta", encoding="utf-8")  # escrever os resultados falha depois da avaliação
    with pytest.raises(OSError):
        benchmark.main(["--seeds", "7001", "--save", "s"], runs, out, FIX)
    assert [json.loads(x).get("status") for x in runs.read_text(encoding="utf-8").splitlines()] == [None, "aborted"]


def test_confirm_once_through_range_specs(tmp_path, guards_before_close):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(json.dumps({"seedSet": "v2confirm", "seeds": [8001], "save": "export-ml-confirm"}) + chr(10), encoding="utf-8")
    with pytest.raises(ValueError, match="não exportadas"):  # passa a guarda; falha depois, nos dados
        benchmark.main(["--seeds", "8001-8015"], runs, tmp_path, FIX)
    assert json.loads(runs.read_text(encoding="utf-8").splitlines()[1])["seedSet"] == "v2confirm"
    with pytest.raises(ValueError, match="uso único"):
        benchmark.main(["--seeds", "8001"], runs, tmp_path, FIX)


def test_save_refuses_to_overwrite_a_result(tmp_path):
    runs = tmp_path / "runs.jsonl"
    (tmp_path / "v2-h1.md").write_text("resultado de dev", encoding="utf-8")
    with pytest.raises(ValueError, match="já existe"):
        benchmark.main(["--seeds", "7001", "--save", "v2-h1"], runs, tmp_path, FIX)
    assert not runs.exists() and (tmp_path / "v2-h1.md").read_text(encoding="utf-8") == "resultado de dev"


def test_markdown_table_has_constant_columns(tmp_path):
    benchmark.main(["--seeds", "7001", "--save", "smoke"], tmp_path / "runs.jsonl", tmp_path, FIX)
    rows = [l for l in (tmp_path / "smoke.md").read_text(encoding="utf-8").splitlines() if l.startswith("|")]
    assert {len(l.replace("\|", "").split("|")) for l in rows} == {5}
