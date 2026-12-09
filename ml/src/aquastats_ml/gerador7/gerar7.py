"""CLI do gerador 7.0 (selado). Corre de ml/: UV_NATIVE_TLS=1 uv run python <selado>/gerar7.py --conjunto tune7 --sementes 20001-20200 --out ../.local/ml/g7/obs

Escreve <out>/<conjunto>/<semente>.json (observável) e <out>/<conjunto>/cells.csv; a verdade vai para <selado>/verdade/<conjunto>/.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from multiprocessing import Pool
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))

import gerador7  # noqa: E402
from aquastats_ml.g7_formato import CELL_ORDER  # noqa: E402
from aquastats_ml.seeds import SEED_SETS, check_confirm7  # noqa: E402

SELADO = Path(os.environ.get("AQUASTATS_G7_SELADO", Path.home() / "Documents" / "aquastats-g7-selado"))
COLS = ["seed", "filosofia", "tamanho", "densidade"]


def celula(conjunto: str, seed: int) -> dict | None:
    if conjunto == "tune7":
        return None  # mistura realista, sorteada pelo gerador
    f, t, d = CELL_ORDER[(seed - SEED_SETS[conjunto].start) % len(CELL_ORDER)]
    return {"filosofia": f, "tamanho": t, "densidade": d}


def _um(job):
    seed, conjunto, out, selado = job
    t0 = time.perf_counter()
    obs, ver = gerador7.clube(seed, celula(conjunto, seed))
    p = Path(out) / conjunto / f"{seed}.json"
    p.write_text(json.dumps(obs, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (Path(selado) / "verdade" / conjunto / f"{seed}.json").write_text(
        json.dumps(ver, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return {"seed": seed, **ver["celula"]}, time.perf_counter() - t0, p.stat().st_size


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--conjunto", required=True, choices=["tune7", "dev7", "confirm7"])
    ap.add_argument("--sementes", required=True, help="a-b inclusivo")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    ap.add_argument("--selado", type=Path, default=SELADO)
    a = ap.parse_args(argv)
    lo, hi = (int(x) for x in a.sementes.split("-"))
    seeds = list(range(lo, hi + 1))
    if not seeds or set(seeds) - set(SEED_SETS[a.conjunto]):
        ap.error(f"sementes {a.sementes} fora de {a.conjunto}")
    if a.conjunto == "confirm7":
        check_confirm7()
    (a.out / a.conjunto).mkdir(parents=True, exist_ok=True)
    (a.selado / "verdade" / a.conjunto).mkdir(parents=True, exist_ok=True)
    jobs = [(s, a.conjunto, str(a.out), str(a.selado)) for s in seeds]
    t0 = time.perf_counter()
    with Pool(a.jobs) as pool:
        res = pool.map(_um, jobs, chunksize=1)
    cells_p = a.out / a.conjunto / "cells.csv"
    cells = {}
    if cells_p.exists():
        with cells_p.open(encoding="utf-8") as f:
            cells = {int(r["seed"]): r for r in csv.DictReader(f)}
    cells.update({r["seed"]: r for r, _, _ in res})
    with cells_p.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, COLS)
        w.writeheader()
        w.writerows(cells[s] for s in sorted(cells))
    secs = [s for _, s, _ in res]
    print(f"{len(res)} clubes em {time.perf_counter() - t0:.0f} s (parede, {a.jobs} processos); "
          f"{sum(secs) / len(secs):.1f} s/clube (CPU médio); {sum(b for *_, b in res) / 1e6:.0f} MB observáveis")
    return 0


if __name__ == "__main__":
    sys.exit(main())
