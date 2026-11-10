"""uv run python -m aquastats_ml.tune_gbm [índices da grelha]: afinação do GbmCqr só em 7001–7005 (export `tune`).
Avaliação: só reps plausíveis (o export já só as traz; filtro explícito abaixo), horizonte dia, `with_fallback`,
só reps com link 0 (previsão do próprio modelo); métrica = CRPS médio normalizado pelo tempo (%) e cobertura lo-hi.
Cada tentativa é registada em runs.jsonl (seedSet v2tune) com o sha256 de gbm.py e deste ficheiro; falha = linha aborted."""
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import data, runlog
from .fallback import with_fallback
from .metrics import coverage, crps_from_quantiles
from .models import gbm
from .seeds import DEFAULT_RUNS, resolve

ROOT = Path(__file__).resolve().parents[3]
BASE = {k: v for k, v in gbm.GBM_PARAMS.items()}
# Ronda 1 (configs 0-5, só hiperparâmetros da árvore, cal_days=14, refit_days=7): ver v2tune-gbm-0..5 em runs.jsonl.
# Ronda 2 (fix 1): desatraso do ajuste (cal_days, refit_days, refit_full) com os hiperparâmetros vencedores da ronda 1.
GRID = {
    "r2-a": dict(cal_days=7, refit_days=7, refit_full=False),
    "r2-b": dict(cal_days=7, refit_days=7, refit_full=True),
    "r2-c": dict(cal_days=14, refit_days=7, refit_full=True),
    "r2-d": dict(cal_days=7, refit_days=4, refit_full=False),
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def evaluate(cfg: dict, export_dir: Path, seeds: list[int]) -> dict:
    cells = json.loads((export_dir / "manifest.json").read_text(encoding="utf-8"))["cells"]
    crps, cov = [], []
    for c in cells:
        for s in seeds:
            df = pd.read_csv(export_dir / f"{c}_{s}_reps.csv")
            df = df[df["plausible"].astype(bool)]  # só reps plausíveis
            out = with_fallback(gbm.GbmCqr(BASE, **cfg).fit_predict(df, "dia"), df, "dia")
            out = out[out["link"] == 0]
            y = df.loc[out.index, "timeS"].to_numpy()
            crps.append((crps_from_quantiles(y, out.q10, out.q50, out.q90) / y * 100).mean())
            cov.append(coverage(y, out.lo, out.hi))
    return {"meanCrpsPct": float(np.mean(crps)), "meanCoverage": float(np.mean(cov))}


def main(names: list[str], export_dir: Path = ROOT / ".local/ml", runs_path: Path = DEFAULT_RUNS) -> None:
    seeds = resolve("tune", runs_path)
    sha = data.datasheet_sha()
    shas = {"gbmSha256": sha256(Path(gbm.__file__)), "scriptSha256": sha256(Path(__file__))}
    for name in names or GRID:
        cfg, t = GRID[name], time.time()
        base = dict(experiment="T33", hypothesis="GBM_PARAMS", params={**BASE, **cfg}, **shas)
        try:
            res = evaluate(cfg, export_dir, seeds)
        except Exception as e:
            runlog.append(runlog.record("tune", seeds, f"v2tune-gbm-{name}", sha, **base, status="aborted",
                                        reason=f"{type(e).__name__}: {e}"[:300]), runs_path)
            raise
        rec = runlog.record("tune", seeds, f"v2tune-gbm-{name}", sha, **base, **res, seconds=round(time.time() - t, 1))
        runlog.append(rec, runs_path)
        print(name, cfg, round(res["meanCrpsPct"], 4), round(res["meanCoverage"], 4), rec["seconds"], flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
