"""Retoma de dev7 do v4 depois de o PC se desligar a meio da ponte (adenda 2026-11-29 de docs/ml/pre-registo-v4.md).

É a mesma corrida (a linha `inicio` de v4-v4 já existe), não uma segunda: refaz com a ponte congelada as gamas de
np.array_split(dev7, 12) sem manifest, compara com os hashes das sementes que já tinham acabado, e fecha como o
`fase_dev7` do v4 (avaliar → v4-dev7-v4.json → linha `feito`). Reutiliza o torneio_v4; não o muda. De ml/:
  AQUASTATS_G7_SELADO=<pasta> UV_NATIVE_TLS=1 uv run python scripts/retomar_dev7_v4.py
"""
import argparse
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import torneio_v4 as t  # noqa: E402

EXP, CSV = "v4-v4", ("reps", "pred", "ctx")
MOTIVO = ("o PC desligou-se a meio da ponte (2026-11-29, cerca das 06:10Z): 963 de 984 trios escritos, 8 gamas com "
          "manifest; sem manifest 21083-21164, 21247-21328, 21329-21410 e 21821-21902")


def gamas(seeds: list[int]) -> list[tuple[int, int]]:
    """As 12 gamas da ponte original de dev7."""
    return [(int(p[0]), int(p[-1])) for p in np.array_split(np.array(seeds), 12)]


def por_cobrir(seeds: list[int], cobertas: set[int]) -> list[tuple[int, int]]:
    """Gamas inteiras sem nenhuma semente coberta; recusa sementes cobertas fora das 984 e gamas parcialmente cobertas."""
    if bad := sorted(cobertas - set(seeds)):
        raise ValueError(f"sementes com manifest fora de dev7: {bad[:5]}")
    out = []
    for a, b in gamas(seeds):
        n = len(cobertas & set(range(a, b + 1)))
        if n == b - a + 1:
            continue
        if n:
            raise ValueError(f"gama {a}-{b} parcialmente coberta ({n} sementes com manifest)")
        out.append((a, b))
    return out


def partes(a: int, b: int, n: int = 3) -> list[tuple[int, int]]:
    """Um bloco em n partes contíguas e disjuntas."""
    return [(int(p[0]), int(p[-1])) for p in np.array_split(np.arange(a, b + 1), n)]


def checar_runs(runs: Path) -> None:
    """Exatamente uma linha de v4-v4 e é o `inicio`: nem `feito`, nem `aborted`, nem uma retoma anterior."""
    linhas = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines() if x.strip()]
    estados = [r.get("status") for r in linhas if r.get("experiment") == EXP]
    if estados != ["inicio"]:
        raise ValueError(f"runs.jsonl: v4-v4 tem de ter só a linha inicio (tem {estados})")


def cobertas(d: Path) -> set[int]:
    return {e["seed"] for p in d.glob("manifest_*.json") for e in json.loads(p.read_text(encoding="utf-8")).get("perSeed", [])}


def hashes(d: Path, s: int) -> tuple[str, ...]:
    """SHA-256 dos bytes dos três CSV da semente (nunca os valores)."""
    return tuple(hashlib.sha256((d / f"{s}_{k}.csv").read_bytes()).hexdigest() for k in CSV)


def acabadas(d: Path, a: int, b: int) -> set[int]:
    """Sementes da gama com a linha JSON {"seed": …} no log da ponte: essas acabaram de escrever."""
    log = d / f"ponte_{a}-{b}.log"
    out = set()
    for x in log.read_text(encoding="utf-8", errors="replace").splitlines() if log.exists() else []:
        try:
            j = json.loads(x)
        except ValueError:
            continue
        if isinstance(j, dict) and isinstance(j.get("seed"), int):
            out.add(j["seed"])
    return out


def lancar(d: Path, runs: Path, intervalos: list[tuple[int, int]]) -> None:
    """Todos os processos em paralelo como em torneio_v4.ponte: cada um só arranca depois de o anterior escrever a sua linha."""
    procs = []
    for a, b in intervalos:
        n0 = t._linhas(runs)
        log = open(d / f"ponte_{a}-{b}.log", "w", encoding="utf-8")
        p = subprocess.Popen(t.bridge_cmd("dev7", a, b, d.parent, runs), cwd=t.WEB, stdout=log, stderr=subprocess.STDOUT)
        while p.poll() is None and t._linhas(runs) == n0:
            time.sleep(0.2)
        procs.append((p, log, f"{a}-{b}"))
    falhas = []
    for p, log, g in procs:
        if p.wait():
            falhas.append(g)
        log.close()
    if falhas:
        raise RuntimeError(f"a ponte falhou em {falhas}")


def retomar(a) -> None:
    seeds, d = t._sementes("dev7"), a.dados / "dev7"
    t.sha_gerador()
    info = dict(experiment=EXP, fase="dev7", concorrente="v4", n=len(seeds), congelado=t.congelado(), preRegisto=t.PRE_REGISTO)
    checar_runs(a.runs)
    if bad := [n for n in ("v4-dev7-v4", "v4-dev7-B", "v4-dev7-decisao") if (a.resultados / f"{n}.json").exists()]:
        raise ValueError(f"já existe resultado de dev7: {bad}")
    if falta := [s for s in seeds if not (d / f"{s}.json").exists()]:
        raise ValueError(f"faltam os <semente>.json de dev7: {falta[:5]}")
    blocos = por_cobrir(seeds, cobertas(d))
    antes = {s: hashes(d, s) for x, y in blocos for s in acabadas(d, x, y) if all((d / f"{s}_{k}.csv").exists() for k in CSV)}
    save = "docs/ml/results/v4-dev7-v4.json"
    t._linha(a.runs, "dev7", seeds, save, status="retoma", motivo=MOTIVO, gamas=[f"{x}-{y}" for x, y in blocos], **info)
    seg, t0 = {}, time.time()
    try:
        lancar(d, a.runs, [p for x, y in blocos for p in partes(x, y)])
        seg["ponte"] = t._s(t0)
        dif = sorted(s for s, h in antes.items() if hashes(d, s) != h)
        if dif:
            raise RuntimeError(f"ponte não determinística: {dif}")
        r = t._json(t.avaliar(d, seeds, "v4"))
        seg["total"] = t._s(t0)
        retoma = {"gamas": [f"{x}-{y}" for x, y in blocos], "iguais": len(antes), "comparadas": len(antes)}
        t._escrever(a.resultados / "v4-dev7-v4.json",
                    {"titulo": "Torneio v4, dev7, concorrente v4 (dados sintéticos do gerador 7)", "concorrente": "v4",
                     "teste": t.TESTE["v4"], "referencia": t.REF, "sementes": [seeds[0], seeds[-1]], "criteria": r,
                     "segundos": seg, "retoma": retoma})
    except BaseException as e:
        t._linha(a.runs, "dev7", seeds, save, status="aborted", reason=t._motivo(e), segundos=seg, **info)
        raise
    t._linha(a.runs, "dev7", seeds, save, status="feito", criteria=r, segundos=seg, retomado=True,
             iguais=retoma["iguais"], comparadas=retoma["comparadas"], **info)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Retoma de dev7 do v4 (adenda 2026-11-29 do pré-registo).")
    ap.add_argument("--runs", type=Path, default=t.RUNS)
    ap.add_argument("--resultados", type=Path, default=t.RESULTADOS)
    ap.add_argument("--dados", type=Path, default=t.TORNEIO)
    a = ap.parse_args(argv)
    for k in ("runs", "resultados", "dados"):
        setattr(a, k, getattr(a, k).resolve())
    retomar(a)


if __name__ == "__main__":
    main()
