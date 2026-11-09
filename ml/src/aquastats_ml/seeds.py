"""Conjuntos de sementes v2 (espelham V2_SEED_SETS em apps/web/src/lib/ml/runs.ts) e recusa de sementes gastas."""
import json
from pathlib import Path

SEED_SETS = {"tune": range(7001, 7006), "dev": range(7101, 7116), "confirm": range(8001, 8016)}
SPENT = {*range(2001, 2016), *range(4001, 4016), *range(6201, 6216)}
DEFAULT_RUNS = Path(__file__).resolve().parents[3] / "docs" / "ml" / "runs.jsonl"


def _confirm_used(runs_path: Path) -> bool:
    if not runs_path.exists():
        return False
    for line in runs_path.read_text(encoding="utf-8").splitlines():
        if line.strip() and json.loads(line).get("seedSet") == "v2confirm":
            return True
    return False


def resolve(name: str, runs_path: Path = DEFAULT_RUNS) -> list[int]:
    """Nome de conjunto, ou sementes explícitas ("4001" / "4001-4003"); recusa gastas e a confirmação já usada."""
    if name in SEED_SETS:
        seeds = list(SEED_SETS[name])
    else:
        try:
            a, _, b = name.partition("-")
            seeds = list(range(int(a), int(b or a) + 1))
        except ValueError:
            raise ValueError(f"Conjunto de sementes desconhecido: {name}") from None
    if bad := sorted(set(seeds) & SPENT):
        raise ValueError(f"Sementes gastas nunca decidem nada: {bad[:3]}...")
    if name == "confirm" and _confirm_used(runs_path):
        raise ValueError("Sementes 8001-8015 são de uso único e já foram usadas (runs.jsonl tem v2confirm).")
    return seeds
