"""Conjuntos de sementes v2 (espelham V2_SEED_SETS em apps/web/src/lib/ml/runs.ts) e recusa de sementes gastas."""
import json
import os
from pathlib import Path

SEED_SETS = {"tune": range(7001, 7006), "dev": range(7101, 7116), "confirm": range(8001, 8016),
             # v3 (gerador 6.0, pré-registo-v3 §2): dev5 uma corrida por experiência (check_dev_once); confirm5 gasta
             "tune5": range(5001, 5006), "dev5": range(5101, 5116), "confirm5": range(5201, 5216),
             # v4 (torneio em clubes simulados, aprovadas pelo dono em 2026-11-27): cada semente é um clube.
             # dev7 uma corrida por experiência (check_dev_once); confirm7 de uso único (check_confirm7)
             "tune7": range(20001, 20201), "dev7": range(21001, 22001), "confirm7": range(23001, 24001)}
# Desenvolvimento e confirmação fechados (2026-11-11): gastas por pertença, seja qual for o spec (nome, "7101-7114"…).
# confirm5 (5201–5215) gasta na confirmação única do v3.0 (2026-11-19, ml/scripts/confirmar_v3.py).
SPENT = {*range(2001, 2016), *range(4001, 4016), *range(6201, 6216), *range(7101, 7116), *range(8001, 8016), *range(5201, 5216),
         # confirm7 gasto em 2026-12-01 (docs/ml/v4-resultados.md)
         *range(23001, 24001)}
# Tentativa de confirm7 anulada (abortou 1,5 s depois, sem gerar dados): docs/ml/pre-registo-v4.md, adenda 2026-11-30.
# Espelha CONFIRM7_ANULADAS em apps/web/src/lib/ml/runs.ts.
CONFIRM7_ANULADAS = {("2026-11-30T21:29:31.940Z", "inicio"), ("2026-11-30T21:29:33.452Z", "aborted")}
DEFAULT_RUNS = Path(__file__).resolve().parents[3] / "docs" / "ml" / "runs.jsonl"


def _confirm_lines(runs_path: Path) -> list[dict]:
    if not runs_path.exists():
        return []
    rows = (json.loads(x) for x in runs_path.read_text(encoding="utf-8").splitlines() if x.strip())
    conf = set(SEED_SETS["confirm"])
    # seedSet igual ao do exportador TS (export-synthetic.ts); a pertença por `seeds` é defesa em profundidade
    return [r for r in rows if r.get("seedSet") == "v2confirm" or conf & set(r.get("seeds", []))]


def _check_confirm(runs_path: Path) -> None:
    """1 confirmação = 1 exportação TS (save `export-ml-*`, guardada pelo TS) + 1 avaliação Python (qualquer outra linha)."""
    lines = _confirm_lines(runs_path)
    if not any(str(r.get("save", "")).startswith("export-ml-") for r in lines):
        raise ValueError("Confirmação sem exportação TS registada em runs.jsonl: os dados vêm dessa única exportação.")
    if any(not str(r.get("save", "")).startswith("export-ml-") for r in lines):
        raise ValueError("Sementes 8001-8015 são de uso único e a avaliação Python já foi usada (também se abortada).")


def check_confirm7(runs_path: Path = DEFAULT_RUNS) -> None:
    """confirm7 (23001–24000) é de uso único: recusa se qualquer linha do registo o tocar, abortada incluída."""
    if not runs_path.exists():
        return
    rows = (json.loads(x) for x in runs_path.read_text(encoding="utf-8").splitlines() if x.strip())
    conf = set(SEED_SETS["confirm7"])
    token = os.environ.get("AQUASTATS_CONFIRM7_TOKEN")

    def gasta(r: dict) -> bool:
        if not (r.get("seedSet") == "g7confirm7" or conf & set(r.get("seeds", []))):
            return False
        if (r.get("date"), r.get("status")) in CONFIRM7_ANULADAS and r.get("experiment") == "v4-B" and r.get("fase") == "confirm7":
            return False
        # o gerador selado corre dentro da corrida: só o `inicio` desta corrida (mesmo token) passa
        return not (token and r.get("status") == "inicio" and r.get("kind") == "confirmacao" and r.get("token") == token)

    if any(gasta(r) for r in rows):
        raise ValueError("Sementes 23001-24000 (confirm7) são de uso único e já há uma linha no registo (também se abortada).")


def check_dev_once(experiment: str, seeds: list[int], runs_path: Path = DEFAULT_RUNS) -> None:
    """Desenvolvimento 7101-7115: uma corrida por experiência (§4.3). Conta qualquer linha não-ensaio dessa experiência
    em v2dev, também abortada; a exportação TS (`export-ml-*`) não conta."""
    dev = set(SEED_SETS["dev"]) | set(SEED_SETS["dev5"]) | set(SEED_SETS["dev7"])
    if not dev & set(seeds) or not runs_path.exists():
        return
    rows = (json.loads(x) for x in runs_path.read_text(encoding="utf-8").splitlines() if x.strip())
    if any((r.get("seedSet") in ("v2dev", "dev5", "g7dev7") or dev & set(r.get("seeds", []))) and r.get("experiment") == experiment
           and not r.get("ensaio") and not str(r.get("save", "")).startswith("export-ml-") for r in rows):
        raise ValueError(f"Sementes 7101-7115/5101-5115/21001-22000: uma corrida por experiência e {experiment} já correu (também se abortada).")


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
    if set(seeds) & set(SEED_SETS["confirm"]):
        _check_confirm(runs_path)
    if set(seeds) & set(SEED_SETS["confirm7"]):
        check_confirm7(runs_path)
    return seeds


def seed_set_name(seeds: list[int], spec: str) -> str:
    """Nome canónico para o registo: `confirm` se tocar 8001-8015; nome do conjunto se for igual; senão o spec."""
    if set(seeds) & set(SEED_SETS["confirm"]):
        return "confirm"
    return next((n for n, r in SEED_SETS.items() if seeds == list(r)), spec)
