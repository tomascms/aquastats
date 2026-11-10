"""uv run python -m aquastats_ml.tune_ridge: α da baseline Ridge só em 7001–7005 (export `tune`), antes de H1.
Métrica: MAPE (%) do horizonte dia com `with_fallback`, reps com fallback vazio fora, média das 4 células (cada célula
junta as 5 sementes). Uma linha por α em runs.jsonl (seedSet v2tune) com o sha256 de baselines.py e deste ficheiro."""
import hashlib
from pathlib import Path

import numpy as np
import pandas as pd

from . import baselines, data, runlog
from .fallback import with_fallback
from .seeds import DEFAULT_RUNS, resolve

ROOT = Path(__file__).resolve().parents[3]
ALPHAS = (0.01, 0.1, 1.0, 10.0, 100.0, 1000.0)


def main(export_dir: Path = ROOT / ".local/ml", runs_path: Path = DEFAULT_RUNS) -> None:
    seeds = resolve("tune", runs_path)
    cells = data.validate(export_dir, seeds)["cells"]
    sha = data.datasheet_sha()
    shas = {f"{Path(p).stem}Sha256": hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in (baselines.__file__, __file__)}
    reps = {(c, s): pd.read_csv(export_dir / f"{c}_{s}_reps.csv") for c in cells for s in seeds}
    for a in ALPHAS:
        per_cell = {}
        for c in cells:
            ape = []
            for s in seeds:
                df = reps[c, s]
                out = with_fallback(baselines.Ridge(a).fit_predict(df, "dia"), df, "dia")
                out = out[out["link"] != -1]
                y = df.loc[out.index, "timeS"].to_numpy(float)
                ape.append(np.abs(out["mean"].to_numpy() - y) / y * 100)
            per_cell[c] = float(np.concatenate(ape).mean())
        res = {"mapePct": float(np.mean(list(per_cell.values()))), "mapePctByCell": per_cell}
        runlog.append(runlog.record("tune", seeds, f"v2tune-ridge-{a:g}", sha, experiment="T36", hypothesis="RIDGE_ALPHA",
                                    params={"alpha": a}, **shas, **res, status="ok"), runs_path)
        print(a, round(res["mapePct"], 4), {k: round(v, 3) for k, v in per_cell.items()}, flush=True)


if __name__ == "__main__":
    main()
