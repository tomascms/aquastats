"""v3.0 final (docs/ml/pre-registo-v3.md, Adenda A2): v1.0.1 max-dn + pacote 1 (R = 60 s, λ = 100) com o descanso
planeado do site (`v3_model.site_rest`). Só tune5 (nunca dev5 nem confirm5). Três corridas (de ml/):

- golden (teste `apps/web/src/lib/ml/v3.test.ts`): `python -m aquastats_ml.v3_site recorte --g6 ../.local/ml/g6 --out <pasta>`
  escreve `<pasta>/v3_golden.json` (3 atletas de 5001, recorte pequeno); o v1.0.1 corre sobre ele em
  `apps/web/scripts/ml-v3.ts --v1`; `python -m aquastats_ml.v3_site golden --g6 ../.local/ml/g6 --out <pasta>` escreve a
  fixture com a saída Python.
- paridade (Adenda A2 (iii)): `python -m aquastats_ml.v3_site paridade --g6 ../.local/ml/g6 --ts <prefixo do ml-v3.ts>`
  compara com o TS na semente 5001 inteira e regista `kind: "paridade"` em runs.jsonl.
- relato (só informativo): `python -m aquastats_ml.v3_site relato --g6 ../.local/ml/g6` regista `kind: "relato"`: ΔMAPE
  dia e cobertura a 80 % por célula contra o v1.0.1 e contra o pacote 1 com o alvo exato (l.65)."""
import argparse
import json
import math
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd

from . import v3_eval
from .seeds import SEED_SETS
from .v3_model import V1, Config, _log, inputs, predict, run_seed, site_rest

V3 = Config(p1=True, R=60.0, lam=100.0)  # aceite em dev5 (runs.jsonl l.67), fixo pela Adenda A2
SEED, CONFIG, TOL = 5001, "max-dn", 1e-6
FILES = ("ml/src/aquastats_ml/v3_model.py", "ml/src/aquastats_ml/v3_site.py", "ml/src/aquastats_ml/v3_eval.py",
         "ml/src/aquastats_ml/export6.py", "apps/web/scripts/ml-v1-gerador6.ts", "apps/web/src/lib/ml/v3.ts",
         "apps/web/scripts/ml-v3.ts")
FIXTURE = Path(__file__).resolve().parents[3] / "apps" / "web" / "src" / "lib" / "ml" / "v3.fixture.json"
DIAS, SERIES, ATLETAS = 21, 2, 3


def _root() -> Path:
    return Path(__file__).resolve().parents[3]


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def recorte(ds: dict, cell_of: pd.Series, dias: int = DIAS, series: int = SERIES, atletas: int = ATLETAS) -> dict:
    """Dataset pequeno para o golden: os primeiros `dias` dias da semente e as primeiras `series` séries de cada sessão.
    Regra (declarada antes de ver qualquer saída): os `atletas` de menor id cujas reps do recorte cobrem ≥ 2 células R17
    (`cell_of` = célula por id de rep, pelo historial completo do `_g6.csv`)."""
    start = min(w["date"] for w in ds["workouts"])
    end = str((pd.Timestamp(start) + pd.Timedelta(days=dias)).date())
    work = [{**w, "blocks": w["blocks"][:series]} for w in ds["workouts"] if w["date"] < end]
    keep = {(w["id"], b["id"]) for w in work for b in w["blocks"]}
    logs = [x for x in ds["timeLogs"] if (x["workoutId"], x["blockId"]) in keep]
    cells = pd.Series([cell_of[x["id"]] for x in logs]).groupby([x["athleteId"] for x in logs]).nunique()
    chosen = sorted(a for a, n in cells.items() if n >= 2)[:atletas]
    if len(chosen) < atletas:
        raise SystemExit(f"só {len(chosen)} atletas cobrem ≥ 2 células no recorte")
    return {"kind": "synthetic", "label": f"gerador 6.0, semente {SEED}, {CONFIG}, recorte do golden v3.0",
            "athletes": [a for a in ds["athletes"] if a["id"] in chosen],
            "workouts": [w for w in work if w["athleteIds"][0] in chosen],
            "timeLogs": [x for x in logs if x["athleteId"] in chosen],
            "races": [r for r in ds.get("races", []) if r["athleteId"] in chosen and r["date"] < end]}


def v3_predict(df: pd.DataFrame, pred: pd.DataFrame, g6: pd.DataFrame, ds: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(entrada, saída) do v3.0 no horizonte dia, alinhadas com `df`."""
    m = inputs(df, pred, g6, rest=site_rest(df, ds))
    return m, predict(m, V3)


def _tables(prefix: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    df = pd.read_csv(f"{prefix}_reps.csv")
    pred = pd.read_csv(f"{prefix}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"])
    return df, pred


def paridade(g6: Path, ts: Path) -> dict:
    """max |Δ| Python − TS (s) em mean, lo e hi por rep na semente 5001 inteira, sobre as tabelas do v1.0.1 da ponte."""
    df, pred = _tables(g6 / CONFIG / str(SEED))
    m, out = v3_predict(df, pred, pd.read_csv(g6 / f"{SEED}_g6.csv", usecols=["id", "rep", "zona", "descanso"]),
                        _read(g6 / CONFIG / f"{SEED}.json"))
    t = pd.read_csv(f"{ts}_v3.csv").set_index("rep").reindex(out["id"])
    if t["mean"].isna().any():
        raise SystemExit(f"{int(t['mean'].isna().sum())} reps sem previsão do TS")
    d = {c: float(np.nanmax(np.abs(out[c].to_numpy(float) - t[c].to_numpy(float)))) for c in ("mean", "lo", "hi")}
    # Um NaN só de um dos lados escaparia ao nanmax: conta-se à parte e chumba a paridade.
    nan = sum(int((out[c].isna().to_numpy() != t[c].isna().to_numpy()).sum()) for c in ("mean", "lo", "hi"))
    moved = int((out["mean"].to_numpy() != m["mean"].to_numpy()).sum())
    return {"n": len(out), "corrigidas": moved, "semDescanso": int(m["rest"].isna().sum()), "maxAbsS": d,
            "nanSoDeUmLado": nan, "ok": nan == 0 and all(v <= TOL for v in d.values())}


def relato(g6: Path, workers: int) -> dict:
    """tune5 com a entrada do site: v3.0 contra o v1.0.1 e contra o pacote 1 com o alvo exato, por célula (só relato)."""
    seeds = list(SEED_SETS["tune5"])
    jobs = [(g6, CONFIG, s, [V3], ["v3.0"], True) for s in seeds]
    with ProcessPoolExecutor(min(workers, len(seeds))) as ex:
        out = list(ex.map(run_seed, jobs))
    f = pd.concat([o.pop("frame") for o in out], ignore_index=True)
    keep = ("n", "mapeTeste", "mapeRef", "dmape", "lo", "hi", "cob_test", "cob_ref")
    cmp = {name: {c: {k: v[k] for k in keep} for c, v in v3_eval.evaluate(f, "v3.0", ref)["cells"].items()}
           for name, ref in (("vsV1", V1), ("vsAlvo", "alvo"))}
    return {**cmp, "fugas": sum(o["leaks"] for o in out), "perSeed": out}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="v3.0 final (Adenda A2): golden, paridade Python/TS e relato tune5.")
    ap.add_argument("corrida", choices=["recorte", "golden", "paridade", "relato"])
    ap.add_argument("--g6", required=True)
    ap.add_argument("--out", help="pasta do golden (recorte e golden)")
    ap.add_argument("--ts", help="prefixo das saídas do ml-v3.ts (paridade)")
    ap.add_argument("--workers", type=int, default=3)
    a = ap.parse_args()
    g6, root = Path(a.g6), _root()
    runs = root / "docs" / "ml" / "runs.jsonl"
    if a.corrida == "recorte":
        g = pd.read_csv(g6 / f"{SEED}_g6.csv", usecols=["atleta", "data", "id"])
        small = recorte(_read(g6 / CONFIG / f"{SEED}.json"), pd.Series(v3_eval.cells(g).to_numpy(), index=g["id"]))
        Path(a.out).mkdir(parents=True, exist_ok=True)
        (Path(a.out) / "v3_golden.json").write_text(json.dumps(small, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print({"atletas": [x["id"] for x in small["athletes"]], "reps": len(small["timeLogs"])})
    elif a.corrida == "golden":
        ds = _read(Path(a.out) / "v3_golden.json")
        df, pred = _tables(Path(a.out) / "v3_golden")
        m, out = v3_predict(df, pred, pd.read_csv(g6 / f"{SEED}_g6.csv", usecols=["id", "rep", "zona", "descanso"]), ds)
        expected = {i: [float(x), float(lo), float(hi), float(v)] for i, x, lo, hi, v in
                    zip(out["id"], out["mean"], out["lo"], out["hi"], m["mean"])}
        if any(not math.isfinite(x) for r in expected.values() for x in r):
            raise SystemExit("golden com valores não finitos")
        FIXTURE.write_text(json.dumps({"fonte": "ml/src/aquastats_ml/v3_site.py golden (pré-registo v3, Adenda A2): "
                                       "[mean, lo, hi, mean do v1.0.1] por rep, horizonte dia", "dataset": ds,
                                       "expected": expected}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        print({"reps": len(expected), "corrigidas": int((out["mean"] != m["mean"]).sum()), "bytes": FIXTURE.stat().st_size})
    else:
        sha = {p: v3_eval._committed_sha(root, p) for p in (*FILES, v3_eval.GERADOR6)}
        base = dict(generator="6.0", prefix="", experiment="v3.0", config=CONFIG, cfg=asdict(V3),
                    sha256={p: sha[p] for p in FILES})
        if a.corrida == "paridade":
            meta = _read(Path(f"{a.ts}_v3.meta.json"))
            if meta["v3Sha256"] != sha["apps/web/src/lib/ml/v3.ts"]:
                raise SystemExit("o ml-v3.ts correu com outro v3.ts: corre-o de novo sobre o commit")
            res = paridade(g6, Path(a.ts))
            _log(runs, "tune5", [SEED], f"v3.0-paridade-{SEED}", sha[v3_eval.GERADOR6], kind="paridade", tolerancia=TOL,
                 status="ok" if res["ok"] else "acima da tolerância", ts={k: meta[k] for k in ("reps", "violations", "seconds")},
                 refersTo=["pré-registo v3, Adenda A2 (iii)"], **res, **base)
            print(json.dumps(res, ensure_ascii=True))
            if not res["ok"]:
                raise SystemExit(1)
        else:
            man = _read(g6 / CONFIG / "manifest_5001-5005.json")
            if man["seeds"] != list(SEED_SETS["tune5"]) or man["predictors"] != [V1] or man["generatorSha256"] != sha[v3_eval.GERADOR6]:
                raise SystemExit("manifest do v1 não é a corrida v1.0.1 de tune5 sobre o gerador 6.0 congelado")
            res = relato(g6, a.workers)
            (g6 / "v3").mkdir(exist_ok=True)
            (g6 / "v3" / "v3.0-relato-tune5.json").write_text(json.dumps(res, ensure_ascii=False, indent=1, default=float), encoding="utf-8")
            _log(runs, "tune5", list(SEED_SETS["tune5"]), "v3.0-relato-tune5", sha[v3_eval.GERADOR6], kind="relato",
                 status="feito", decide="nada (só informativo, Adenda A2)", refersTo=[65, "pré-registo v3, Adenda A2"],
                 fugas={"v1": sum(x["violations"] for x in man["perSeed"]), "v3": res["fugas"]},
                 vsV1=res["vsV1"], vsAlvo=res["vsAlvo"], perSeed=res["perSeed"], **base)
            print(json.dumps({k: res[k] for k in ("vsV1", "vsAlvo", "fugas")}, ensure_ascii=True, indent=1, default=float))
