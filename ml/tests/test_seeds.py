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


def test_confirm_runs_once(tmp_path):
    runs = tmp_path / "runs.jsonl"
    assert resolve("confirm", runs) == list(range(8001, 8016))  # ficheiro inexistente: ainda não usada
    runs.write_text(json.dumps({"seedSet": "v2confirm", "seeds": [8001]}) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="uso único"):
        resolve("confirm", runs)
    assert resolve("dev", runs) == list(range(7101, 7116))


def test_seed_sets_match_ts():
    src = (ROOT / "apps/web/src/lib/ml/runs.ts").read_text(encoding="utf-8")
    body = re.search(r"V2_SEED_SETS = \{(.*?)\} as const", src).group(1)
    ts = {k: (int(a), int(b)) for k, a, b in re.findall(r"(\w+): \[(\d+), (\d+)\]", body)}
    assert ts == {k: (r.start, r.stop - 1) for k, r in SEED_SETS.items()}
