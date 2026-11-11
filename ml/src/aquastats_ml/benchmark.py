"""uv run python -m aquastats_ml.benchmark --seeds tune [--experiment H1|H2|H3a|H3b|H4] [--save nome] [--export-dir d]

Regista a corrida antes de começar, acrescenta `aborted` se falhar e `ok` (com o resumo) se acabar. Sem
`--experiment`: só o v1.0.1 exportado (MAE vs verdade). `--experiment H1`: avaliador pré-registado (h1.py); H2–H4:
h234.py. Em desenvolvimento, H2–H4 só correm pela ordem de §4.5 e se a regra de paragem o permitir (antes do registo)."""
import argparse
import hashlib
import json
from pathlib import Path

from . import baselines, causality, data, fallback, h1, h234, metrics, runlog, stats
from .models import gbm, mixed
from .seeds import DEFAULT_RUNS, check_dev_once, resolve, seed_set_name

ROOT = Path(__file__).resolve().parents[3]
CODE = (Path(__file__), *(Path(m.__file__) for m in (data, h1, h234, metrics, stats, baselines, fallback, causality, gbm, mixed)))
ENSAIO = "ensaio em sementes de ajuste: valida o avaliador, não decide nada"


def run(seeds: list[int], export_dir: Path) -> dict:
    df = data.load(export_dir, seeds)
    df = df[df["plausible"] & df["limpa"]].assign(erro=lambda d: (d["mean"] - d["verdade"]).abs())
    g = df.groupby(["preditor", "horizonte"]).agg(n=("erro", "size"), mae=("erro", "mean"))
    return {f"{p} | {h}": {"n": int(r.n), "maeVsVerdade": float(r.mae)} for (p, h), r in g.iterrows()}


def _rows(runs_path: Path) -> list[dict]:
    return [json.loads(x) for x in runs_path.read_text(encoding="utf-8").splitlines() if x.strip()] if runs_path.exists() else []


def check_order_and_stop(experiment: str, history: list[tuple[str, str]]) -> None:
    """Desenvolvimento: os pacotes anteriores (desde H2) têm de ter corrido e a regra de paragem não pode ter parado."""
    first = experiment if experiment != "H4" else "H4-E2"
    need = [p for p in h234.PACOTES[: h234.PACOTES.index(first)]]
    if missing := [p for p in need if p not in dict(history)]:
        raise ValueError(f"{experiment} fora de ordem (§4.5): faltam {missing}")
    if stop := h234.stop_reason(history):
        raise ValueError(f"Regra de paragem (§4.5): {stop}; {experiment} não corre")


def other_h3_p(experiment: str, name: str, runs_path: Path, results_dir: Path) -> float | None:
    """p cru do DM-HLN do outro membro da família H3 no mesmo conjunto (última linha `ok`), para o Holm."""
    other = {"H3a": "H3b", "H3b": "H3a"}[experiment]
    ok = [r for r in _rows(runs_path) if r.get("seedSet") == "v2" + name and r.get("experiment") == other and r.get("status") == "ok"]
    if not ok or not (results_dir / f"{ok[-1]['save']}.json").exists():
        return None
    return json.loads((results_dir / f"{ok[-1]['save']}.json").read_text(encoding="utf-8"))["comparison"]["dm"]["p"]


def main(argv: list[str] | None = None, runs_path: Path = DEFAULT_RUNS, results_dir: Path = ROOT / "docs/ml/results",
         export_dir: Path = ROOT / ".local/ml") -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", required=True)
    ap.add_argument("--experiment", default="", choices=["", "H1", *h234.MODELS, "H4"])
    ap.add_argument("--save", default="")
    ap.add_argument("--export-dir", default="")
    a = ap.parse_args(argv)
    export_dir = Path(a.export_dir) if a.export_dir else export_dir
    seeds = resolve(a.seeds, runs_path)
    name = seed_set_name(seeds, a.seeds)
    save = a.save or f"py-{a.seeds}"
    base = {"experiment": a.experiment, "hypothesis": a.experiment,
            **{f"{p.stem}Sha256": hashlib.sha256(p.read_bytes()).hexdigest() for p in CODE},
            **({"ensaio": True, "note": ENSAIO} if name == "tune" else {})}
    if a.experiment:
        check_dev_once(a.experiment, seeds, runs_path)
    history = h234.history_from_runs(_rows(runs_path), name)
    if a.experiment == "H3b" and name == "dev":
        raise ValueError("H3b não é executável (§4.5.5): conta como sem ganho na paragem e não gasta orçamento")
    if a.experiment not in ("", "H1") and name == "dev":
        check_order_and_stop(a.experiment, history)
    if a.save and (taken := [f"{save}{ext}" for ext in (".json", ".md") if (results_dir / f"{save}{ext}").exists()]):
        raise ValueError(f"--save {save}: {taken[0]} já existe em {results_dir}; escolhe outro nome")  # antes do registo
    sha = data.datasheet_sha()  # leitura de ficheiro: falhar aqui não gasta sementes
    pre = runlog.record(name, seeds, save, sha, **base)
    runlog.append(pre, runs_path)  # o pré-registo conta como uso
    try:
        if a.experiment == "H1":
            result = h1.run(seeds, export_dir)
        elif a.experiment in h234.MODELS:
            other = other_h3_p(a.experiment, name, runs_path, results_dir) if a.experiment != "H2" else None
            result = h234.run_model(a.experiment, seeds, export_dir, other)
        elif a.experiment == "H4":
            result = h234.run_h4(seeds, export_dir, history, enforce_stop=name == "dev")
        else:
            result = run(seeds, export_dir)
        results_dir.mkdir(parents=True, exist_ok=True)
        (results_dir / f"{save}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        if a.experiment == "H1":
            md = h1.markdown(result, save, f"*{ENSAIO}.*\n" if name == "tune" else "")
            summary = {"decision": result["decision"]["decision"], "reasons": result["decision"]["reasons"]}
        elif a.experiment:
            md = h234.markdown(result, save, f"*{ENSAIO}.*\n" if name == "tune" else "")
            dec = result["decision"]
            summary = {"decision": dec["outcome"], **({"pacotes": result["pacotes"]} if a.experiment == "H4" else {"reasons": dec["reasons"]})}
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
