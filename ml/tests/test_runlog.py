import json
import re
from pathlib import Path

from aquastats_ml import runlog

ROOT = Path(__file__).resolve().parents[2]


def test_runlog_has_run_record_keys(tmp_path):
    ts = (ROOT / "apps/web/src/lib/ml/runs.ts").read_text(encoding="utf-8")
    block = re.search(r"export type RunRecord = \{(.*?)\n\};", ts, re.S).group(1)
    required = re.findall(r"^\s+(\w+): ", block, re.M)
    optional = set(re.findall(r"^\s+(\w+)\?: ", block, re.M))
    path = tmp_path / "runs.jsonl"
    runlog.append(runlog.record("dev", [7101], "x", "ab" * 32, experiment="H1", hypothesis="H1", decision="d", result="r"), path)
    rec = json.loads(path.read_text(encoding="utf-8"))
    assert {k for k in required if k not in optional and k != "spentOk"} <= rec.keys()
    assert rec["seedSet"] == "v2dev" and rec["generator"] == "5.0" and rec["experiment"] == "H1"


def test_record_v3_generator_and_prefix():
    r = runlog.record("gerador6-realismo", [5001], "x", "ab" * 32, generator="6.0", prefix="")
    assert r["generator"] == "6.0" and r["seedSet"] == "gerador6-realismo"
