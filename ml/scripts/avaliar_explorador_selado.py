"""Avaliação selada do explorador de erros (pré-registo v3 §6, Adenda A3 (i), (ii), (ix), (xi)). Corre UMA vez, isolada.

O módulo do plantador (fora do repositório) planta a lista selada sobre `gerador6.generate(efeitos=None)` em dev5. A
cadeia é a de `aquastats_ml.explorer_eval`: ponte v1.0.1, v3.0 com a entrada do site e explorador. O script só escreve
métricas agregadas: em runs.jsonl (`kind: "explorador-selado"`, linha `inicio` e depois `feito` ou `aborted`) e no
ecrã. Nunca escreve nomes, tamanhos, atletas nem resultados por efeito. Os dados ficam em `.local/ml/g6-selado/`
(git-ignorado). Quem constrói nunca abre o JSON selado nem o módulo: só este script os lê.

De ml/:
  .venv/Scripts/python.exe scripts/avaliar_explorador_selado.py --sha-modulo <SHA-256 dado pelo controlador>
Ensaio do script (só tune5 e só com um módulo falso; nunca o real):
  ... --seeds tune5 --modulo <falso.py> --json <falso.json> --sha-json-ficheiro <falso.sha256> --g6 <pasta> --runs <falso.jsonl>
"""
import argparse
import json
import sys
import time
from pathlib import Path

from aquastats_ml import explorer_eval as ev
from aquastats_ml import v3_eval
from aquastats_ml.seeds import SEED_SETS, check_dev_once
from aquastats_ml.v3_model import _log

ROOT = Path(__file__).resolve().parents[2]
SELADO = ev.SELADO
MODULO, JSON = SELADO / "plantar_selado.py", SELADO / "efeitos-escondidos.json"  # A3 (ii): caminho fixo
SHA_JSON = ROOT / "docs" / "ml" / "sealed-efeitos.sha256"
G6, RUNS = ROOT / ".local" / "ml" / "g6-selado", ROOT / "docs" / "ml" / "runs.jsonl"
EXPERIMENT = "explorador-selado"
FICHEIROS = ("ml/src/aquastats_ml/explorer.py", "ml/src/aquastats_ml/explorer_eval.py", "ml/scripts/avaliar_explorador_selado.py",
             "ml/src/aquastats_ml/v3_model.py", "ml/src/aquastats_ml/v3_site.py", "ml/src/aquastats_ml/v3_eval.py",
             "ml/src/aquastats_ml/export6.py", "ml/src/aquastats_ml/seeds.py", "ml/src/aquastats_ml/runlog.py",
             "apps/web/scripts/ml-v1-gerador6.ts", "apps/web/src/lib/ml/v1.ts")


def _sair(msg: str) -> None:
    print(msg)
    sys.exit(1)


def main() -> None:
    ap = argparse.ArgumentParser(description="Avaliação selada do explorador (uma vez, só métricas agregadas).")
    ap.add_argument("--sha-modulo", required=True, help="SHA-256 do módulo do plantador, dado pelo controlador")
    ap.add_argument("--seeds", default="dev5", choices=["dev5", "tune5"], help="tune5 só para ensaiar com um módulo falso")
    ap.add_argument("--modulo", type=Path, default=MODULO)
    ap.add_argument("--json", type=Path, default=JSON)
    ap.add_argument("--sha-json-ficheiro", type=Path, default=SHA_JSON)
    ap.add_argument("--g6", type=Path, default=G6)
    ap.add_argument("--runs", type=Path, default=RUNS)
    ap.add_argument("--workers", type=int, default=5)
    a = ap.parse_args()
    real = a.seeds == "dev5"
    fixos = (a.modulo, a.json, a.sha_json_ficheiro, a.g6, a.runs) == (MODULO, JSON, SHA_JSON, G6, RUNS)
    if real and not fixos:
        _sair("dev5 só com os caminhos fixos (A3 (ii), (xi)): módulo, JSON, SHA, .local/ml/g6-selado e docs/ml/runs.jsonl")
    if not real and (a.modulo.resolve() == MODULO or a.json.resolve() == JSON or a.g6.resolve() in (G6, ROOT / ".local" / "ml" / "g6")
                     or a.runs.resolve() == RUNS):
        _sair("o ensaio em tune5 usa só um módulo falso, uma pasta própria e um runs.jsonl de ensaio")

    # (xi) SHA-256 antes de qualquer registo ou geração
    try:
        ok = (ev.sha256(a.json) == a.sha_json_ficheiro.read_text(encoding="utf-8").split()[0]
              and ev.sha256(a.modulo) == a.sha_modulo.strip().lower())
    except (OSError, IndexError):
        ok = False
    if not ok:
        _sair("SHA-256 do JSON selado ou do módulo não confere (ou ficheiro em falta): não corre nem regista")

    seeds = list(SEED_SETS[a.seeds])
    check_dev_once(EXPERIMENT, seeds, a.runs)
    if a.runs.exists() and any(json.loads(x).get("kind") == EXPERIMENT and json.loads(x).get("seeds") == seeds
                               for x in a.runs.read_text(encoding="utf-8").splitlines() if x.strip()):
        _sair("a avaliação selada já correu nestas sementes (também se abortada): sem segunda tentativa")
    sha = {p: v3_eval._committed_sha(ROOT, p) for p in (*FICHEIROS, v3_eval.GERADOR6)}  # recusa código por commitar
    base = dict(generator="6.0", prefix="", kind=EXPERIMENT, experiment=EXPERIMENT, config=ev.CONFIG,
                sha256={p: sha[p] for p in FICHEIROS}, shaModulo=ev.sha256(a.modulo), shaJson=ev.sha256(a.json),
                refersTo=["pré-registo v3 §6", "Adenda A3"])
    _log(a.runs, a.seeds, seeds, EXPERIMENT, sha[v3_eval.GERADOR6], status="inicio", **base)
    t0 = time.time()
    try:
        with ev._silencio():
            prep = ev.preparar(a.g6, a.seeds, a.modulo, a.json, a.workers)
            m, _ = ev.avaliar(a.g6, a.seeds, a.modulo, a.json, a.g6 / "explorador", a.workers)  # por semente: descartado
    except BaseException as e:  # noqa: BLE001 — só o tipo: a mensagem podia trazer conteúdo selado
        _log(a.runs, a.seeds, seeds, EXPERIMENT, sha[v3_eval.GERADOR6], status="aborted", erro=type(e).__name__,
             segundos=round(time.time() - t0), **base)
        _sair(f"abortado: {type(e).__name__}")
    _log(a.runs, a.seeds, seeds, EXPERIMENT, sha[v3_eval.GERADOR6], status="feito", metricas=m,
         reutilizado=prep["reutilizado"], segundos=round(time.time() - t0), **base)
    print(json.dumps(m, ensure_ascii=False, indent=1, default=float))


if __name__ == "__main__":
    main()
