import json
from pathlib import Path

import pytest

from aquastats_ml import benchmark

FIX = Path(__file__).parent / "fixtures"


def test_benchmark_smoke(tmp_path):
    runs = tmp_path / "runs.jsonl"
    benchmark.main(["--seeds", "7001", "--save", "smoke"], runs, tmp_path, FIX)
    assert "v1.0.1" in (tmp_path / "smoke.md").read_text(encoding="utf-8")
    assert json.loads(runs.read_text(encoding="utf-8").splitlines()[0])["seedSet"] == "v2" + "7001"


def test_benchmark_logs_even_on_failure(tmp_path):
    runs = tmp_path / "runs.jsonl"
    with pytest.raises(FileNotFoundError):
        benchmark.main(["--seeds", "dev"], runs, tmp_path, tmp_path / "nao-existe")
    last = json.loads(runs.read_text(encoding="utf-8").splitlines()[-1])
    assert last["status"] == "aborted" and last["decision"] == "abortada" and last["seedSet"] == "v2dev"
