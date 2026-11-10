"""uv run python -m aquastats_ml.benchmark --seeds dev [--experiment H1] [--save nome]

Regista a corrida antes de começar, acrescenta `aborted` se falhar e `ok` (com o resumo) se acabar. Sem
`--experiment`: só o v1.0.1 exportado (MAE vs verdade). `--experiment H1`: avaliador pré-registado (h1.py)."""
import argparse
import hashlib
import json
from pathlib import Path

from . import baselines, causality, data, fallback, h1, metrics, runlog, stats
from .seeds import DEFAULT_RUNS, check_dev_once, resolve, seed_set_name

ROOT = Path(__file__).resolve().parents[3]
CODE = (Path(__file__), *(Path(m.__file__) for m in (data, h1, metrics, stats, baselines, fallback, causality)))
ENSAIO = "ensaio em sementes de ajuste: valida o avaliador, não decide nada"


def run(seeds: list[int], export_dir: Path) -> dict:
    df = data.load(export_dir, seeds)
    df = df[df["plausible"] & df["limpa"]].assign(erro=lambda d: (d["mean"] - d["verdade"]).abs())
    g = df.groupby(["preditor", "horizonte"]).agg(n=("erro", "size"), mae=("erro", "mean"))
    return {f"{p} | {h}": {"n": int(r.n), "maeVsVerdade": float(r.mae)} for (p, h), r in g.iterrows()}


def main(argv: list[str] | None = None, runs_path: Path = DEFAULT_RUNS, results_dir: Path = ROOT / "docs/ml/results",
         export_dir: Path = ROOT / ".local/ml") -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", required=True)
    ap.add_argument("--experiment", default="", choices=["", "H1"])
    ap.add_argument("--save", default="")
    a = ap.parse_args(argv)
    seeds = resolve(a.seeds, runs_path)
    name = seed_set_name(seeds, a.seeds)
    save = a.save or f"py-{a.seeds}"
    base = {"experiment": a.experiment, "hypothesis": a.experiment,
            **{f"{p.stem}Sha256": hashlib.sha256(p.read_bytes()).hexdigest() for p in CODE},
            **({"ensaio": True, "note": ENSAIO} if name == "tune" else {})}
    if a.experiment:
        check_dev_once(a.experiment, seeds, runs_path)
    sha = data.datasheet_sha()  # leitura de ficheiro: falhar aqui não gasta sementes
    pre = runlog.record(name, seeds, save, sha, **base)
    runlog.append(pre, runs_path)  # o pré-registo conta como uso
    try:
        result = h1.run(seeds, export_dir) if a.experiment == "H1" else run(seeds, export_dir)
        results_dir.mkdir(parents=True, exist_ok=True)
        (results_dir / f"{save}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        if a.experiment == "H1":
            md = h1.markdown(result, save, f"*{ENSAIO}.*\n" if name == "tune" else "")
            summary = {"decision": result["decision"]["decision"], "reasons": result["decision"]["reasons"]}
        else:
            rows = "\n".join(f"| {k.replace('|', chr(92) + '|')} | {v['n']} | {v['maeVsVerdade']:.3f} |" for k, v in result.items())
            md = (f"# {save}\n\nSementes: {a.seeds} ({len(seeds)})\n\n"
                  f"| preditor / horizonte | n | MAE vs verdade (s) |\n|---|---|---|\n{rows}\n")
            summary = {"result": {k: v["maeVsVerdade"] for k, v in result.items()}}
        (results_dir / f"{save}.md").write_text(md, encoding="utf-8")
        runlog.append(runlog.record(name, seeds, save, sha, **base, status="ok", preRunDate=pre["date"], **summary), runs_path)
    except Exception as e:
        runlog.append(runlog.record(name, seeds, save, sha, **base, status="aborted",
                                    reason=f"{type(e).__name__}: {e}"[:300]), runs_path)
        raise
    return result


if __name__ == "__main__":
    main()
