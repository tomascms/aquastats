"""Recontagem das fugas de dev7 do v4 (adenda 2026-11-30 de docs/ml/pre-registo-v4.md).

O `checkSessionLeak` (rep) tinha um falso positivo: mexia em séries que o próprio atleta já tinha nadado. Esta recontagem
corre uma só vez o teste corrigido sobre as 984 sementes de dev7 (v3.0 e v4.0), refaz (0) e a decisão de dev7, e
reescreve v4-dev7-decisao.json com a chave `adenda`. Dados, previsões e critérios (1)-(4) não mudam. Reutiliza o
torneio_v4; não o muda. De ml/:
  UV_NATIVE_TLS=1 uv run python scripts/adenda_fugas_dev7_v4.py
"""
import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import torneio_v4 as t  # noqa: E402

EXP = "v4-fugas"
DECISAO = "v4-dev7-decisao"
SECAO = "Adenda 2026-11-30 (falso positivo no teste de fugas entre atletas)"
MOTIVO = "recontagem das fugas rep com o checkSessionLeak corrigido (falso positivo do teste, adenda 2026-11-30)"
LABEL = {"v4": "v4.0", "B": "v3.0"}  # ENTRADA, pelo nome do preditor nos ficheiros


def checar(runs: Path, resultados: Path, d: Path, seeds: list[int]) -> None:
    """Todas as recusas, antes de escrever qualquer linha (o congelado() é de quem chama)."""
    linhas = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines() if x.strip()]
    if any(r.get("experiment") == EXP for r in linhas):
        raise ValueError(f"runs.jsonl já tem uma linha {EXP}: a recontagem é de uso único")
    dec = resultados / f"{DECISAO}.json"
    if not dec.exists():
        raise ValueError(f"falta {dec.name}")
    j = json.loads(dec.read_text(encoding="utf-8"))
    if "adenda" in j:
        raise ValueError(f"{dec.name} já tem adenda")
    if j.get("confirm7") is not None:
        raise ValueError(f"{dec.name}: confirm7 não é nulo ({j.get('confirm7')})")
    if falta := [n for n in ("v4-dev7-v4", "v4-dev7-B") if not (resultados / f"{n}.json").exists()]:
        raise ValueError(f"faltam resultados de dev7: {falta}")
    if falta := [s for s in seeds if not (d / f"{s}.json").exists()]:
        raise ValueError(f"faltam os <semente>.json de dev7: {falta[:5]}")
    manifestos(d, seeds)
    if velhos := sorted(p.name for p in d.glob("fugas-rep_*.json")):
        raise ValueError(f"já existem ficheiros de recontagem: {velhos[:3]}")


def manifestos(d: Path, seeds: list[int]) -> dict[int, dict]:
    """Entrada de cada semente nos manifest_*.json: exatamente uma por semente."""
    got: dict[int, dict] = {}
    rep = 0
    for p in sorted(d.glob("manifest_*.json")):
        for e in json.loads(p.read_text(encoding="utf-8")).get("perSeed", []):
            rep += e["seed"] in got
            got[e["seed"]] = e
    if rep:
        raise ValueError(f"{rep} sementes em mais de um manifest")
    if falta := [s for s in seeds if s not in got]:
        raise ValueError(f"sem manifest para as sementes {falta[:5]}")
    return got


def recontagem(d: Path, seeds: list[int]) -> dict[int, dict]:
    """Entrada de cada semente nos fugas-rep_*.json: exatamente uma por semente."""
    got: dict[int, dict] = {}
    for p in sorted(d.glob("fugas-rep_*.json")):
        for e in json.loads(p.read_text(encoding="utf-8")).get("perSeed", []):
            if e["seed"] in got:
                raise ValueError(f"semente {e['seed']} em mais de um fugas-rep")
            got[e["seed"]] = e
    if falta := [s for s in seeds if s not in got]:
        raise ValueError(f"sem fugas-rep para as sementes {falta[:5]}")
    return got


def somar(d: Path, seeds: list[int]) -> dict[str, dict[str, int]]:
    """Por concorrente: fugasTempo e fugasAtletas.dia dos manifests originais, rep da recontagem, somados em `seeds`."""
    man, novo = manifestos(d, seeds), recontagem(d, seeds)
    out = {}
    for c, nome in t.ENTRADA.items():
        tempo = sum(man[s]["preditores"][nome]["fugasTempo"] for s in seeds)
        dia = sum(man[s]["preditores"][nome]["fugasAtletas"]["dia"] for s in seeds)
        rep = sum(novo[s]["preditores"][nome]["rep"] for s in seeds)
        out[c] = {"tempo": int(tempo), "rep": int(rep), "dia": int(dia), "total": int(tempo + rep + dia)}
    return out


def montar(crit: dict, fugas: dict) -> tuple[dict, str | None]:
    """Decisão com os critérios originais, trocando só `leaks` e `c0`; o `vai` como em fase_decidir."""
    res = {c: {**crit[c], "leaks": fugas[c]["total"], "c0": fugas[c]["total"] == 0} for c in crit}
    d = t.ev.decide(res)
    passam = [c for c in res if d[c]["ganho"]]
    vai = min(passam, key=lambda c: res[c]["dmape"]) if passam else None
    return d, vai


def lancar(d: Path, runs: Path, seeds: list[int], processos: int = 12) -> None:
    """Processos em gamas contíguas, como torneio_v4.ponte: cada um só arranca depois de o anterior escrever a sua linha."""
    procs = []
    for parte in np.array_split(np.array(seeds), min(processos, len(seeds))):
        a, b = int(parte[0]), int(parte[-1])
        cmd = [shutil.which("node") or "node", "--max-old-space-size=49152", "--import", "tsx", "scripts/ml-g7-fugas.ts",
               "--dir", str(d), "--sementes", f"{a}-{b}", "--runs", str(runs)]
        n0 = t._linhas(runs)
        log = open(d / f"fugas_{a}-{b}.log", "w", encoding="utf-8")
        p = subprocess.Popen(cmd, cwd=t.WEB, stdout=log, stderr=subprocess.STDOUT)
        while p.poll() is None and t._linhas(runs) == n0:
            time.sleep(0.2)
        procs.append((p, log, f"{a}-{b}"))
    falhas = []
    for p, log, g in procs:
        if p.wait():
            falhas.append(g)
        log.close()
    if falhas:
        raise RuntimeError(f"a recontagem falhou em {falhas}")


def recontar(a) -> None:
    seeds, d = t._sementes("dev7"), a.dados / "dev7"
    info = dict(experiment=EXP, fase="dev7", n=len(seeds), motivo=MOTIVO, congelado=t.congelado(), preRegisto=t.PRE_REGISTO)
    checar(a.runs, a.resultados, d, seeds)
    antigo = json.loads((a.resultados / f"{DECISAO}.json").read_text(encoding="utf-8"))
    crit = {c: json.loads((a.resultados / f"v4-dev7-{c}.json").read_text(encoding="utf-8"))["criteria"] for c in ("v4", "B")}
    save = f"docs/ml/results/{DECISAO}.json"
    t._linha(a.runs, "dev7", seeds, save, status="inicio", **info)
    t0 = time.time()
    try:
        lancar(d, a.runs, seeds)
        fugas = somar(d, seeds)
        dec, vai = montar(crit, fugas)
        adenda = {"data": "2026-11-30", "secao": SECAO,
                  "fugas": {c: {"antes": crit[c]["leaks"], "depois": fugas[c]["total"], "tempo": fugas[c]["tempo"],
                                "rep": fugas[c]["rep"], "dia": fugas[c]["dia"]} for c in crit},
                  "original": {"commit": "4a4ab9c", "confirm7": antigo["confirm7"],
                               "ganho": {c: antigo["decisao"][c]["ganho"] for c in crit}}}
        t._escrever(a.resultados / f"{DECISAO}.json",
                    {"titulo": "Torneio v4, decisão de dev7 (dados sintéticos do gerador 7)", "decisao": dec, "confirm7": vai,
                     "regra": antigo["regra"], "adenda": adenda})
    except BaseException as e:
        t._linha(a.runs, "dev7", seeds, save, status="aborted", reason=t._motivo(e), segundos={"total": t._s(t0)}, **info)
        raise
    t._linha(a.runs, "dev7", seeds, save, status="feito", confirm7=vai, ganho={c: dec[c]["ganho"] for c in dec},
             fugas={c: fugas[c]["total"] for c in fugas}, segundos={"total": t._s(t0)}, **info)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Recontagem das fugas rep de dev7 do v4 (adenda 2026-11-30 do pré-registo).")
    ap.add_argument("--runs", type=Path, default=t.RUNS)
    ap.add_argument("--resultados", type=Path, default=t.RESULTADOS)
    ap.add_argument("--dados", type=Path, default=t.TORNEIO)
    a = ap.parse_args(argv)
    for k in ("runs", "resultados", "dados"):
        setattr(a, k, getattr(a, k).resolve())
    recontar(a)


if __name__ == "__main__":
    main()
