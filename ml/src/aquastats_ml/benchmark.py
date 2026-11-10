"""uv run python -m aquastats_ml.benchmark --seeds dev [--experiment H1] [--save nome]

Regista a corrida antes de começar e acrescenta uma linha `abortada` se falhar. Por agora só o v1.0.1 exportado."""
import argparse
import hashlib
import json
from pathlib import Path

from . import data, runlog
from .seeds import DEFAULT_RUNS, resolve, seed_set_name

ROOT = Path(__file__).resolve().parents[3]


def run(seeds: list[int], export_dir: Path) -> dict:
    df = data.load(export_dir, seeds)
    df = df[df["plausible"] & df["limpa"]].assign(erro=lambda d: (d["mean"] - d["verdade"]).abs())
    g = df.groupby(["preditor", "horizonte"]).agg(n=("erro", "size"), mae=("erro", "mean"))
    return {f"{p} | {h}": {"n": int(r.n), "maeVsVerdade": float(r.mae)} for (p, h), r in g.iterrows()}


def main(argv: list[str] | None = None, runs_path: Path = DEFAULT_RUNS, results_dir: Path = ROOT / "docs/ml/results",
         export_dir: Path = ROOT / ".local/ml") -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", required=True)
    ap.add_argument("--experiment", default="")
    ap.add_argument("--save", default="")
    a = ap.parse_args(argv)
    seeds = resolve(a.seeds, runs_path)
    name = seed_set_name(seeds, a.seeds)
    save = a.save or f"py-{a.seeds}"
    base = {"experiment": a.experiment, "hypothesis": a.experiment,
            **{f"{p.stem}Sha256": hashlib.sha256(p.read_bytes()).hexdigest() for p in (Path(__file__), Path(data.__file__))}}
    sha = "unknown"
    runlog.append(runlog.record(name, seeds, save, sha, **base), runs_path)  # o pré-registo conta como uso
    try:
        sha = data.datasheet_sha()
        result = run(seeds, export_dir)
    except Exception as e:
        runlog.append(runlog.record(name, seeds, save, sha, **base, status="aborted",
                                    reason=f"{type(e).__name__}: {e}"[:300]), runs_path)
        raise
    results_dir.mkdir(parents=True, exist_ok=True)
    (results_dir / f"{save}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    rows = "\n".join(f"| {k.replace('|', chr(92) + '|')} | {v['n']} | {v['maeVsVerdade']:.3f} |" for k, v in result.items())
    (results_dir / f"{save}.md").write_text(
        f"# {save}\n\nSementes: {a.seeds} ({len(seeds)})\n\n"
        f"| preditor / horizonte | n | MAE vs verdade (s) |\n|---|---|---|\n{rows}\n", encoding="utf-8")
    return result


if __name__ == "__main__":
    main()
