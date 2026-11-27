"""Contrato do formato observável do gerador 7: o que um clube simulado tem de cumprir.

Layout: `<dir>/<conjunto>/<semente>.json` (Dataset, como `export6.dataset()`, sem `truth` nem `athleteTypes`)
e `<dir>/<conjunto>/cells.csv` com as colunas `seed,filosofia,tamanho,densidade`.
"""
import argparse
import itertools
import json
import sys
from datetime import date
from pathlib import Path

import pandas as pd

FILOSOFIAS = ["polarizada", "limiar", "piramidal", "alta"]
TAMANHOS = ["pequeno", "medio", "grande"]
DENSIDADES = ["baixa", "alta"]
CELL_ORDER: list[tuple[str, str, str]] = list(itertools.product(FILOSOFIAS, TAMANHOS, DENSIDADES))
MAX_SPAN_DAYS = 333  # 334 dias inclusivos


def size_label(n_athletes: int) -> str:
    return "pequeno" if n_athletes < 20 else "medio" if n_athletes <= 45 else "grande"


def _dups(ids: list) -> bool:
    return len(ids) != len(set(ids))


def check_observable(path: Path, cell: dict) -> list[str]:
    d = json.loads(Path(path).read_text(encoding="utf-8"))
    v: list[str] = []
    for k in ("truth", "athleteTypes"):
        if k in d:
            v.append(f"chave proibida: {k}")
    athletes, workouts, logs = d.get("athletes", []), d.get("workouts", []), d.get("timeLogs", [])
    wk = {w["id"]: w for w in workouts}
    for name, items in (("atletas", athletes), ("workouts", workouts), ("timeLogs", logs)):
        if _dups([x["id"] for x in items]):
            v.append(f"ids duplicados em {name}")
    for t in logs:
        w = wk.get(t["workoutId"])
        if w is None:
            v.append(f"timeLog {t['id']}: workout {t['workoutId']} inexistente")
        elif t["athleteId"] not in w["athleteIds"]:
            v.append(f"timeLog {t['id']}: atleta {t['athleteId']} fora do workout {w['id']}")
    for w in workouts:
        if w.get("shift") not in ("morning", "afternoon"):
            v.append(f"workout {w['id']}: shift inválido {w.get('shift')!r}")
    por_workout: dict[str, set] = {}
    for t in logs:
        por_workout.setdefault(t["workoutId"], set()).add(t["athleteId"])
    if not any(len(s) >= 2 for s in por_workout.values()):
        v.append("nenhum workout tem >= 2 atletas com tempos")
    if size_label(len(athletes)) != cell["tamanho"]:
        v.append(f"tamanho {size_label(len(athletes))} != {cell['tamanho']} ({len(athletes)} atletas)")
    datas = [date.fromisoformat(w["date"][:10]) for w in workouts]
    if datas and (max(datas) - min(datas)).days > MAX_SPAN_DAYS:
        v.append(f"época de {(max(datas) - min(datas)).days + 1} dias (máximo 334)")
    for a in athletes:
        for e in a.get("wellness", []):
            if e.get("gymWhen") not in ("before", "after", None):
                v.append(f"atleta {a['id']}: gymWhen inválido {e.get('gymWhen')!r}")
    return v


def check_stratified(cells: pd.DataFrame, first_seed: int) -> list[str]:
    v: list[str] = []
    for r in cells.itertuples(index=False):
        esperado = CELL_ORDER[(int(r.seed) - first_seed) % len(CELL_ORDER)]
        if (r.filosofia, r.tamanho, r.densidade) != esperado:
            v.append(f"semente {r.seed}: célula {(r.filosofia, r.tamanho, r.densidade)} != {esperado}")
    return v


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("conjunto", type=Path)
    ap.add_argument("--estratificado", type=int, metavar="PRIMEIRA_SEMENTE")
    a = ap.parse_args(argv)
    cells = pd.read_csv(a.conjunto / "cells.csv")
    v: list[str] = []
    for r in cells.to_dict("records"):
        f = a.conjunto / f"{r['seed']}.json"
        v += [f"{r['seed']}: {m}" for m in check_observable(f, r)]
    if a.estratificado is not None:
        v += check_stratified(cells, a.estratificado)
    for m in v:
        print(m)
    print(f"{len(v)} violações em {len(cells)} clubes")
    return 1 if v else 0


if __name__ == "__main__":
    sys.exit(main())
