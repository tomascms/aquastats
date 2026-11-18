"""Avaliador comum do pré-registo v3 (docs/ml/pre-registo-v3.md §2, linhas 31–37): horizonte dia, 4 células R17,
ΔMAPE/ΔCRPS com IC BCa por cluster atleta-na-semente (B = 2000, default_rng(0)), DM-HLN agregado com Bonferroni
0,05/8 (R1), fallback como experiments.md §4.5 e guarda de cobertura R16. Subconjunto S2 e decisão em subconjunto
(pacotes 2 e 3): `s2`, `s3`, `decide_subset`. S5 e horizonte mês ficam para os pacotes 5/7.

Seleção da referência v1.0.1 da ponte gerador 6 (Adenda A1): `select_reference`; corrida sobre as tabelas já
exportadas, com registo em runs.jsonl: `python -m aquastats_ml.v3_eval --g6 ../.local/ml/g6` (de ml/)."""
import argparse
import hashlib
import json
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from . import h1, runlog
from .fallback import with_fallback
from .metrics import coverage
from .seeds import SEED_SETS
from .stats import cluster_bootstrap_bca, dm_hln, week_index

CELLS = h1.CELLS  # arranque, esparso, tipico, denso
DECIDE_H = h1.DECIDE_H  # "dia" (HORIZONS.day.name no TS)
V1 = h1.V1
ARRANQUE_D, JANELA_D, ESPARSO, DENSO = 14, 28, 400, 1000  # R17
GAIN, MIN_CELLS, FAMILY = 0.05, 3, 8  # (b)/(d) em pp; ≥ 3/4 células; m = 8 da família (§7)
COV_ACUM, COV_V1 = 0.020, 0.030  # R16, em fração (2,0 pp e 3,0 pp)
EPS = 1e-12  # só erro de vírgula flutuante nas fronteiras inclusivas da guarda (como §4.5.4), não é arredondamento


def cells(reps: pd.DataFrame) -> pd.Series:
    """Célula R17 de cada rep com tempo (colunas `atleta`, `data`), pelo historial do atleta **antes** da sua data:
    arranque = < 14 d desde a 1.ª rep cronometrada; senão reps cronometradas nos 28 d anteriores (data − 28 … data − 1):
    esparso < 400, tipico 400–999, denso ≥ 1000. Índice = o de `reps`."""
    day = (pd.to_datetime(reps["data"]).to_numpy("datetime64[D]") - np.datetime64("1970-01-01")).astype(int)
    out = pd.Series("", index=reps.index, dtype=object)
    for _, idx in reps.groupby("atleta").indices.items():
        d = day[idx]
        first = d.min()
        counts = np.bincount(d - first)  # reps por dia desde a 1.ª
        cum = np.concatenate([[0], np.cumsum(counts)])  # cum[k] = reps nos dias first … first + k − 1
        k = d - first
        n28 = cum[k] - cum[np.maximum(k - JANELA_D, 0)]
        out.iloc[idx] = np.where(k < ARRANQUE_D, "arranque", np.where(n28 < ESPARSO, "esparso", np.where(n28 < DENSO, "tipico", "denso")))
    return out


def frame(df: pd.DataFrame, preds: dict[str, pd.DataFrame], cell_of: pd.Series, seed: int) -> pd.DataFrame:
    """Uma semente, horizonte dia: `df` = reps do TS (`<seed>_reps.csv`), `preds` = {modelo: previsões alinhadas com
    `df` (mean, lo, hi, q10, q50, q90; sd/df opcionais)}, `cell_of` = célula R17 por id de rep. Aplica a cadeia de
    fallback (§4.5) e devolve o formato de `h1.frame` (o `h1.pair` serve sem alterações)."""
    rows = []
    for name, p in preds.items():
        out = with_fallback(p, df, DECIDE_H).rename(columns={"df": "tdf"})
        rows.append(pd.concat([df.loc[out.index, ["id", "data", "atleta", "timeS"]], out], axis=1).assign(model=name, horizon=DECIDE_H, seed=seed))
    f = pd.concat(rows, ignore_index=True)
    f["cell"] = f["id"].map(cell_of)
    if f["cell"].isna().any():
        raise ValueError(f"{int(f['cell'].isna().sum())} reps do TS sem célula (junção por id incompleta)")
    return f


def _coverage(f: pd.DataFrame, model: str, k: pd.DataFrame) -> pd.Series:
    """Cobertura do intervalo a 80 % [lo, hi] de `model` por célula, sobre as reps `k` do par (N4); fallback = não coberta."""
    key = ["cell", "seed", "id"]
    m = f[(f["horizon"] == DECIDE_H) & (f["model"] == model)].set_index(key)[["lo", "hi"]].reindex(pd.MultiIndex.from_frame(k[key]))
    hit = pd.Series((k["timeS"].to_numpy(float) >= m["lo"].to_numpy(float)) & (k["timeS"].to_numpy(float) <= m["hi"].to_numpy(float)), index=k.index)
    return hit.groupby(k["cell"]).mean()


def evaluate(f: pd.DataFrame, test: str, ref: str, v1: str = V1) -> dict:
    """Par (test, ref) no horizonte dia: ΔX = X(test) − X(ref) por célula com IC BCa, DM-HLN agregado e as coberturas
    da guarda (test e ref nas reps do par; test e v1 nas reps do par test–v1)."""
    k, empty = h1.pair(f, ref, DECIDE_H, test)
    kv = k if ref == v1 else h1.pair(f, v1, DECIDE_H, test)[0]
    cov = {"test": _coverage(f, test, k), "ref": _coverage(f, ref, k), "testV1": _coverage(f, test, kv), "v1": _coverage(f, v1, kv)}
    out = {}
    for c, g in k.groupby("cell"):
        m, lo, hi = cluster_bootstrap_bca(g["ape"] - g["ape_b"], g["cluster"])
        cm, clo, chi = cluster_bootstrap_bca(g["crps"] - g["crps_b"], g["cluster"])
        out[c] = {"n": len(g), "clusters": int(g["cluster"].nunique()), "mapeTeste": float(g["ape"].mean()),
                  "mapeRef": float(g["ape_b"].mean()), "dmape": m, "lo": lo, "hi": hi, "dcrps": cm, "dcrps_lo": clo, "dcrps_hi": chi,
                  **{f"cob_{n}": float(v.get(c, np.nan)) for n, v in cov.items()}}
    stat, p = dm_hln(k["ape"] - k["ape_b"], week_index(k["data"]))
    return {"test": test, "ref": ref, "v1": v1, "cells": out, "fallbackVazio": empty.to_dict("index"),
            "dm": {"stat": stat, "p": p, "weeks": len(np.unique(week_index(k["data"])))}}


def guard(cells: dict) -> dict:
    """R16: cob(test) ≥ cob(acumulado) − 2,0 pp em ≥ 3/4 células **e** cob(test) ≥ cob(v1.0.1) − 3,0 pp em ≥ 3/4."""
    acum = [c for c in CELLS if c in cells and cells[c]["cob_test"] - cells[c]["cob_ref"] >= -COV_ACUM - EPS]
    v1 = [c for c in CELLS if c in cells and cells[c]["cob_testV1"] - cells[c]["cob_v1"] >= -COV_V1 - EPS]
    ok = len(acum) >= MIN_CELLS and len(v1) >= MIN_CELLS
    return {"ok": ok, "acumulado": acum, "v1": v1,
            "reason": f"guarda R16: ≥ −2,0 pp vs acumulado em {len(acum)}/4 ({', '.join(acum) or '—'}), ≥ −3,0 pp vs v1.0.1 em "
                      f"{len(v1)}/4 ({', '.join(v1) or '—'}); exige ≥ {MIN_CELLS} em cada"}


def decide(ev: dict, leak: int | None) -> dict:
    """"Ganho" (pré-registo l.35): (a)+(b) nas mesmas ≥ 3/4 células, (c) DM-HLN p < 0,05/8 com sinal a favor, (d) IC
    sup. de ΔCRPS < +0,05 pp em ≥ 3/4, (g) 0 fugas (None = não verificada = falha) e a guarda R16. Sem arredondar."""
    p_bonf = min(1.0, FAMILY * ev["dm"]["p"]) if np.isfinite(ev["dm"]["p"]) else float("nan")  # p·8 < 0,05 ⟺ p < 0,05/8 (exato: ×8)
    crit = h1.superiority(ev["cells"], ev["dm"], p_bonf)
    crit["c"]["reason"] = f"(c) DM-HLN estat. {ev['dm']['stat']:.3f}, p {ev['dm']['p']:.4g} (× 8 = {p_bonf:.4g}); exige p < 0,05/8 e estat. < 0"
    crit["g"] = {"ok": leak == 0, "violations": leak,
                 "reason": "(g) fuga não verificada" if leak is None else f"(g) {leak} violações de fuga; exige 0"}
    crit["guarda"] = guard(ev["cells"])
    fails = [v["reason"] for v in crit.values() if not v["ok"]]
    return {"ganho": not fails, "criteria": crit, "reasons": fails}


S_MIN = 200  # R5: n mínimo de reps do subconjunto (S2/S3) por célula


def s2(reps: pd.DataFrame) -> pd.Series:
    """Subconjunto S2 (pré-registo §3, pacote 2): rep cujo tipo (estilo × distância da rep) o atleta não tem em nenhuma
    rep com tempo estritamente anterior à data da previsão. `reps` = todas as reps com tempo do gerador (treino e
    provas, colunas `atleta`, `data`, `estilo`, `distancia`), como nas contagens da §2; o curso não entra no tipo.
    Índice = o de `reps`. As reps do 1.º dia de um tipo são todas S2 (nenhuma é anterior à data)."""
    first = reps.groupby(["atleta", "estilo", "distancia"])["data"].transform("min")
    return reps["data"] == first


S3_COLEGAS = 3  # pré-registo §3, linha 53


def s3(reps: pd.DataFrame) -> pd.Series:
    """Subconjunto S3 (pré-registo §3, pacote 3, linha 53): reps de uma série nova para o atleta — tipo de série = estilo
    × distância × máximo do índice `rep` entre as reps com tempo da série (chave só de avaliação, nunca entra no modelo),
    sem nenhuma série igual com tempo antes do início da sessão — com ≥ 3 colegas do mesmo grupo de treino (param 27,
    coluna `grupo`) que fizeram esse tipo com tempo antes do início da sessão. `reps` = todas as reps com tempo do gerador
    (treino e provas, como o S2 e as contagens da §2; colunas atleta, data, turno, sessao, serie, rep, estilo, distancia,
    grupo). Início da sessão = (data, turno), manhã antes de tarde: as séries da mesma sessão e as dos colegas à mesma
    hora não são anteriores. Não depende da ordem das linhas. Índice = o de `reps`."""
    if reps["grupo"].isna().any() or not reps["turno"].isin(["manha", "tarde"]).all():
        raise ValueError("S3 precisa do grupo de treino de cada atleta e do turno (manha/tarde) de cada rep")
    day = (pd.to_datetime(reps["data"]).to_numpy("datetime64[D]") - np.datetime64("1970-01-01")).astype(int)
    key, tipo = ["atleta", "sessao", "serie"], ["estilo", "distancia", "top"]
    ser = (reps.assign(ts=2 * day + (reps["turno"] == "tarde").to_numpy())
           .groupby(key, sort=False).agg(ts=("ts", "first"), grupo=("grupo", "first"), estilo=("estilo", "first"),
                                         distancia=("distancia", "first"), top=("rep", "max")).reset_index())
    nova = ser[ser["ts"] == ser.groupby(["atleta", *tipo])["ts"].transform("min")]
    primeira = ser.groupby(["grupo", *tipo, "atleta"], as_index=False)["ts"].min().rename(columns={"atleta": "colega", "ts": "ts_c"})
    j = nova.merge(primeira, on=["grupo", *tipo])
    n = j[j["ts_c"] < j["ts"]].groupby(key).size()  # o próprio atleta não entra: numa série nova, a sua 1.ª sessão é esta
    return pd.Series(pd.MultiIndex.from_frame(reps[key]).isin(n.index[n >= S3_COLEGAS]), index=reps.index)


def decide_subset(sub: dict, total: dict, leak: int | None) -> dict:
    """Pacotes 2/3 (pré-registo §3, R4/R5): "ganho" + guarda **no subconjunto**, com células de n < 200 não avaliáveis
    (contam como não cumpridas no ≥ 3/4 sobre as 4), e NI no total (IC sup. de ΔMAPE < +0,05 pp em ≥ 3/4 células)."""
    sub = {**sub, "cells": {c: v for c, v in sub["cells"].items() if v["n"] >= S_MIN}}
    dec = decide(sub, leak)
    ni = [c for c in CELLS if c in total["cells"] and total["cells"][c]["hi"] < GAIN]
    dec["criteria"]["avaliaveis"] = {"ok": len(sub["cells"]) >= MIN_CELLS, "cells": list(sub["cells"]),
                                     "reason": f"células avaliáveis (n ≥ {S_MIN}) {len(sub['cells'])}/4; exige ≥ {MIN_CELLS}"}
    dec["criteria"]["ni"] = {"ok": len(ni) >= MIN_CELLS, "cells": ni,
                             "reason": f"NI no total: IC sup. de ΔMAPE < +{GAIN} pp em {len(ni)}/4 células ({', '.join(ni) or '—'}); exige ≥ {MIN_CELLS}"}
    dec["reasons"] = [v["reason"] for v in dec["criteria"].values() if not v["ok"]]
    dec["ganho"] = not dec["reasons"]
    return dec


REF_CONFIGS = ("zona-dn", "zona", "max-dn", "max")  # Adenda A1 (export6.CONFIGS); empate → zona-dn
REF_TIE = 0.01  # pp
REF_FILES = ("ml/src/aquastats_ml/v3_eval.py", "ml/src/aquastats_ml/export6.py", "apps/web/scripts/ml-v1-gerador6.ts")
GERADOR6 = "ml/src/aquastats_ml/gerador6.py"


def reference_metrics(f: pd.DataFrame) -> dict:
    """v1 no horizonte dia sobre um `frame` de todas as sementes (Adenda A1): MAPE (%) com o fallback a contar com o seu
    erro; cobertura do intervalo a 80 % com o fallback como não coberto; fallback vazio fora do MAPE, contado."""
    ok = f["link"].to_numpy() >= 0
    ape = ((f["mean"] - f["timeS"]).abs() / f["timeS"] * 100).to_numpy()
    cov = (f["timeS"] >= f["lo"]) & (f["timeS"] <= f["hi"])
    return {"n": len(f), "fallback": int((f["link"] > 0).sum()), "vazio": int((~ok).sum()),
            "MAPE": float(ape[ok].mean()), "cob80": float(cov.mean())}


def select_reference(mape: dict[str, float]) -> str:
    """Regra da Adenda A1: menor MAPE do v1 no dia; se `zona-dn` ficar a menos de 0,01 pp da melhor, fica `zona-dn`."""
    if sorted(mape) != sorted(REF_CONFIGS):
        raise ValueError(f"a regra exige as 4 configurações {REF_CONFIGS}, não {sorted(mape)}")
    best = min(REF_CONFIGS, key=lambda c: mape[c])
    return "zona-dn" if mape["zona-dn"] - mape[best] < REF_TIE else best


def load_config(g6: Path, config: str, seeds) -> pd.DataFrame:
    """`frame` do v1 (dia) de uma configuração da ponte; células R17 pelo `<s>_g6.csv` (historial com treino e provas, §2)."""
    fs = []
    for s in seeds:
        g = pd.read_csv(g6 / f"{s}_g6.csv", usecols=["atleta", "data", "id"])
        df = pd.read_csv(g6 / config / f"{s}_reps.csv")
        pred = pd.read_csv(g6 / config / f"{s}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df"])
        fs.append(frame(df, {V1: h1.v1_pred(pred, df, DECIDE_H)}, pd.Series(cells(g).to_numpy(), index=g["id"]), s))
    return pd.concat(fs, ignore_index=True)


def _metrics(g6: Path, config: str, seeds: list[int]) -> dict:
    return reference_metrics(load_config(g6, config, seeds))


def _committed_sha(root: Path, path: str) -> str:
    """SHA-256 do blob em HEAD; recusa se o ficheiro em disco for outro (o registo tem de apontar para código commitado)."""
    blob = subprocess.run(["git", "show", f"HEAD:{path}"], cwd=root, capture_output=True, check=True).stdout
    if (root / path).read_bytes().replace(b"\r\n", b"\n") != blob.replace(b"\r\n", b"\n"):
        raise SystemExit(f"{path} difere de HEAD: commita antes de avaliar")
    return hashlib.sha256(blob).hexdigest()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Seleção da referência v1.0.1 (Adenda A1) sobre as tabelas da ponte em tune5.")
    ap.add_argument("--g6", required=True, help="pasta do export6 com <config>/<s>_reps.csv, _pred.csv e o manifest")
    g6 = Path(ap.parse_args().g6)
    root = Path(__file__).resolve().parents[3]
    runs = root / "docs" / "ml" / "runs.jsonl"
    seeds = list(SEED_SETS["tune5"])
    sha = {p: _committed_sha(root, p) for p in (*REF_FILES, GERADOR6)}
    lines = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines() if x.strip()]
    mans = {c: json.loads((g6 / c / f"manifest_{seeds[0]}-{seeds[-1]}.json").read_text(encoding="utf-8")) for c in REF_CONFIGS}
    with ProcessPoolExecutor(len(REF_CONFIGS)) as ex:
        configs = dict(zip(REF_CONFIGS, ex.map(_metrics, [g6] * 4, REF_CONFIGS, [seeds] * 4)))
    refers = []
    for c, m in configs.items():
        man = mans[c]
        if man["seeds"] != seeds or man["predictors"] != [V1] or man["generatorSha256"] != sha[GERADOR6]:
            raise SystemExit(f"{c}: manifest não é a corrida v1.0.1 de tune5 sobre o gerador 6.0 congelado")
        if m["n"] != sum(x["timeLogs"] for x in man["perSeed"]):
            raise SystemExit(f"{c}: n avaliado {m['n']} ≠ reps de treino com tempo do export")
        m["fugas"] = sum(x["violations"] for x in man["perSeed"])
        line = next(i + 1 for i, r in enumerate(lines) if r.get("date") == man["date"] and r.get("save") == man["save"])
        refers.append({"line": line, "date": man["date"], "save": man["save"]})
        print(c, json.dumps(m), flush=True)
    escolhida = select_reference({c: m["MAPE"] for c, m in configs.items()})
    print("escolhida:", escolhida)
    runlog.append(runlog.record("tune5", seeds, f"selecao-referencia:{escolhida}", sha[GERADOR6], generator="6.0", prefix="",
                                kind="selecao-referencia", configs=configs, escolhida=escolhida, refersTo=refers,
                                sha256={p: sha[p] for p in REF_FILES}), runs)
