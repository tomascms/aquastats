import json
import re
from pathlib import Path

import pytest

from aquastats_ml.seeds import SEED_SETS, resolve

ROOT = Path(__file__).resolve().parents[2]


def test_refuses_spent_seeds(tmp_path):
    for spent in ("4001", "2001-2003", "6215"):
        with pytest.raises(ValueError):
            resolve(spent, tmp_path / "runs.jsonl")


def _line(save, seed_set="v2confirm"):
    return json.dumps({"seedSet": seed_set, "seeds": [8001], "save": save}) + "\n"


@pytest.mark.parametrize("spec", ["confirm", "8001-8015", "8001"])
def test_confirm_needs_ts_export_and_runs_once(tmp_path, spec):
    runs = tmp_path / "runs.jsonl"
    with pytest.raises(ValueError, match="exportação"):  # sem registo de exportação TS ou sem ficheiro
        resolve(spec, runs)
    runs.write_text(_line("export-ml-confirm"), encoding="utf-8")
    assert resolve(spec, runs)[0] == 8001  # só a exportação TS: ainda livre
    runs.write_text(_line("export-ml-confirm") + _line("py-confirm"), encoding="utf-8")  # pré-registo (ou abortada)
    with pytest.raises(ValueError, match="uso único"):
        resolve(spec, runs)
    assert resolve("dev", runs) == list(range(7101, 7116))


def test_export_prefix_is_exact(tmp_path):
    runs = tmp_path / "runs.jsonl"
    runs.write_text(_line("export-ml-confirm") + _line("xexport-ml-confirm"), encoding="utf-8")
    with pytest.raises(ValueError, match="uso único"):
        resolve("confirm", runs)


def test_seed_sets_match_ts():
    src = (ROOT / "apps/web/src/lib/ml/runs.ts").read_text(encoding="utf-8")
    body = re.search(r"V2_SEED_SETS = \{(.*?)\} as const", src).group(1)
    ts = {k: (int(a), int(b)) for k, a, b in re.findall(r"(\w+): \[(\d+), (\d+)\]", body)}
    assert ts == {k: (r.start, r.stop - 1) for k, r in SEED_SETS.items()}
