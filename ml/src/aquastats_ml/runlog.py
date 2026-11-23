"""Acrescenta registos a docs/ml/runs.jsonl no mesmo formato que o RunRecord de runs.ts."""
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from .seeds import DEFAULT_RUNS

REQUIRED = ("date", "commit", "dirty", "generator", "generatorSha256", "seedSet", "seeds", "node", "args", "save")


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()


def record(seed_set: str, seeds: list[int], save: str, generator_sha: str, generator: str = "5.0", prefix: str = "v2", **extra) -> dict:
    """Registo base; `node` guarda a versão de Python (campo do RunRecord TS)."""
    try:
        commit, dirty = _git("rev-parse", "HEAD"), bool(_git("status", "--porcelain"))
    except (OSError, subprocess.CalledProcessError):
        commit, dirty = "unknown", True
    return {
        "date": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "commit": commit, "dirty": dirty, "generator": generator, "generatorSha256": generator_sha,
        "seedSet": prefix + seed_set, "seeds": seeds, "node": "python " + sys.version.split()[0],
        "args": sys.argv[1:], "save": save, **extra,
    }


def append(rec: dict, path: Path = DEFAULT_RUNS) -> None:
    if missing := [k for k in REQUIRED if k not in rec]:
        raise ValueError(f"Registo sem chaves de RunRecord: {missing}")
    with path.open("a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n")
