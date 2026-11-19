"""Confirmação única do v3.0 (pré-registo v3 §8 "Confirmação (F18, G2, H2)", Adenda A2 (iv); Task 15, rulings R1–R3).

Corre UMA vez em confirm5 (5201–5215): v3.0 final (A2) contra o v1.0.1 `max-dn`, superioridade no total com a decisão
que decidiu o pacote 1 (`v3_eval.evaluate` + `v3_eval.decide`, runs.jsonl l.67). Cadeia (R1): `export6.export`
(`efeitos=None`) → ponte `apps/web/scripts/ml-v1-gerador6.ts --confirmacao-unica <token>` → v3.0 com a entrada do site
(`v3_model.run_seed`, o caminho do relato tune5, l.85). Ordem (R3): recusa se o registo tiver qualquer linha destas
sementes; `inicio`; dados, ponte, v3.0 e decisão; `feito` ou `aborted` (só o tipo do erro); resultados em
`docs/ml/results/v3-confirmacao.json` e `.md`. Dados em `.local/ml/g6-confirmacao/` (git-ignorado, pasta nova).

De ml/:
  .venv/Scripts/python.exe scripts/confirmar_v3.py
Ensaio (tune5; registo, dados e resultados de rascunho, nunca os reais):
  .venv/Scripts/python.exe scripts/confirmar_v3.py --ensaio --g6 <pasta nova> --runs <rascunho.jsonl> --resultados <pasta>
"""
import argparse
import json
import os
import secrets
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd

from aquastats_ml import export6, h1, v3_eval
from aquastats_ml.fallback import with_fallback
from aquastats_ml.metrics import by_group, coverage, pit_ks_p
from aquastats_ml.seeds import SEED_SETS
from aquastats_ml.v3_model import _log, run_seed
from aquastats_ml.v3_site import CONFIG, V3

ROOT = Path(__file__).resolve().parents[2]
RUNS, G6, RESULTADOS = ROOT / "docs" / "ml" / "runs.jsonl", ROOT / ".local" / "ml" / "g6-confirmacao", ROOT / "docs" / "ml" / "results"
NOME, SAVE, KIND = "v3.0", "v3-confirmacao", "confirmacao"
PRE_REGISTO = "docs/ml/pre-registo-v3.md"
ADENDAS = ("## Adenda A1 ", "## Adenda A2 ", "## Adenda A3 ", "## Adenda A3.1 ")
# Código congelado (R3; Task 15, ronda 1): o fecho dos imports deste script em ml/src e da ponte TS, como blobs em
# HEAD; outro valor recusa a corrida. Fora: este script (a entrada; o SHA fica registado) e o pré-registo (texto,
# com as Adendas verificadas).
FROZEN = {
    "apps/web/scripts/ml-v1-gerador6.ts": "ad3fbedd6887a101e39d9da8d89cd21345341edd2bbf3b54a538a333cd8ece67",
    "apps/web/src/i18n/en.ts": "2e8b2c83fa577c943e60c78c4921ed4305c6940844eb53cef6d4b1d95212146b",
    "apps/web/src/i18n/index.ts": "26f887a3caaccc9a0965259bf1c57fc89b21efd662eac615bbad47763ed902a1",
    "apps/web/src/i18n/pt.ts": "ec7bedd548e64c7191a873852925d859cd6edc0997dbd720bf3c9c2a9103c160",
    "apps/web/src/lib/athlete-volume.ts": "5ccdb0e6e1a5f7b9b2533eee72f01632c6ce7c845e072a134f7064603699b4e3",
    "apps/web/src/lib/coach-analysis.ts": "e6036bbc9eda72afdc3479f381b94f87ae9d1d46e12204f321c9e0781e4ee843",
    "apps/web/src/lib/coach-verdict.ts": "7db7970d901cb4659e6ceec82ee92c57df37fbc2e711e1bc87290bfbbb4e2d61",
    "apps/web/src/lib/dates.ts": "93eafe57859daed8368bda73cc9740b2db524ff3b8ff30b803e3d47b7f31e43f",
    "apps/web/src/lib/distances.ts": "f35cdcea174724582a528b846b261e1afa10b9be6da801a27d5986e84beebff5",
    "apps/web/src/lib/groups.ts": "d14ad88492d157bcdaed2088d4ec312f53e5df2feb393566eb16e70ab28a9422",
    "apps/web/src/lib/indicators.ts": "d4ada8c4079f13ffb4512a71b548139bd266dc69d7c99a0f63688a89ff5af6c2",
    "apps/web/src/lib/labels.ts": "90aeef184479c0cca2cf037f86a21f80e46a3440f3c05e9bd7681470fc83f503",
    "apps/web/src/lib/load.ts": "e325d688693474409deaf8657f5b4326377e75d812596bfc7b856a698bc76573",
    "apps/web/src/lib/ml/backtest.ts": "69b5094ed4341b2fb1c5c4e24eb051f1cdcb8f7998ab6f0f03b453a577644edb",
    "apps/web/src/lib/ml/calibration.ts": "856049f7c315655dc822bed6678213c322870ef70a2a7eb8f02b1afa35531500",
    "apps/web/src/lib/ml/ensemble.ts": "17ae36a583917ffc5b153834a1af06cfba1c1356f4bc1b59a4d44098bc5ae374",
    "apps/web/src/lib/ml/fatigue.ts": "09fb226baa26dd48e35d4e60625cd35885422ebb6dda4ed67aacffceef2aa0f1",
    "apps/web/src/lib/ml/forecaster.ts": "e18242fc6ffa0172e9ad2a17cf3cbf2fb246058e4d862caeba29fff050ad9f9a",
    "apps/web/src/lib/ml/legacy-baseline.ts": "a89ca47c41dd905d8eb176d2d6f828528a1dada118467b1547bbe9106ff1db12",
    "apps/web/src/lib/ml/ml-export.ts": "7b67bad0873d9baa8a14308d4e88ad2d09d0802f10c3d8bcee508387bb0527ec",
    "apps/web/src/lib/ml/predictors.ts": "7e71a62632c8fb4a1940a4ab5ef8362ea4ad8682e5ba4e1169d3483984807012",
    "apps/web/src/lib/ml/quality.ts": "9ba6895f40f5405e82d58a0bacad862bbc9f9740c3ffe599fba69ad7ff8495b2",
    "apps/web/src/lib/ml/realism.ts": "6fc4f655d102e7148780b02a1e7f76cce30ed69c980e8d5d04feb4b604678b40",
    "apps/web/src/lib/ml/registry.ts": "6aa7ca29fc692cdf4673965f6edd45e2c757e9abb5dd79a3dac11bba2b8f69be",
    "apps/web/src/lib/ml/rng.ts": "e8411c4d7d0398a1ff0b78a63e326267ab93ee4599de37e9e7792f2d7aedf3b0",
    "apps/web/src/lib/ml/runs.ts": "3034dfd8c99f0bb6161317098298499da4f160634c6b62f0c59df66f0df89a2b",
    "apps/web/src/lib/ml/state-model.ts": "c8782e9a2eb6e119f31a0abb3504c651fad48a6633912a8f1f1d0b9874f0bdb3",
    "apps/web/src/lib/ml/synthetic.ts": "6c6bec19c5c0586dfb460a1cb90ac99d79afb0193f01a18a2aff0cc761c00d0b",
    "apps/web/src/lib/ml/v1.ts": "9910c7cb3b2dfc46bfc1be10ff2de53adcac689d91bc754b35fbbdcaec14dfb1",
    "apps/web/src/lib/ml/v3.ts": "f2bee6111bf194a6ff42aba610ebd8f4593680aca0eded6a772c88740179a938",
    "apps/web/src/lib/race-analysis.ts": "4687c9b9fb669a6875dd63030083148cadb87c6bb37f4e79d88c23e0079e1313",
    "apps/web/src/lib/race.ts": "dfb01c74e928894bf7f77c76d205317293b31411d15779697e40ee1e8886fa41",
    "apps/web/src/lib/rankings.ts": "e54c1141ecd5ef678e28a9bd47e6598be9bf4257cda4ad1c1a2d754977af2869",
    "apps/web/src/lib/season.ts": "d3df41c2ddcf21ce42f9b7829878c288a848101344c0b5fa486aa95df2a6e2a1",
    "apps/web/src/lib/send-off.ts": "903472a43d2ba0655c52ec5858791c6979f754df9703f00a1645d2a3547da468",
    "apps/web/src/lib/set.ts": "fb0955dd308d024294b51ce9d4e3262deaf2615740608b0048e24f9e5df64296",
    "apps/web/src/lib/swim-time.ts": "87726ef13c4757549fdb085ca231d955519e07bb5a6a551d45c7655bba7e9d17",
    "apps/web/src/lib/training-context.ts": "ca3152f8ac40d6c90be77b8b82ee760dba1c3c006354450dc2cf65e273bda0e9",
    "apps/web/src/lib/training-prediction.ts": "2a88fe352317b71c1e1bf6dab205e183b6eae407a04fe9f94876fddb5cfee316",
    "apps/web/src/lib/types.ts": "a2da003f0c3ccd0960104874c48d29bc9da56b058788fb573cf2c6abc31f168a",
    "ml/src/aquastats_ml/baselines.py": "152e3f4ddd0e053531eda2a2b32d5d17feda2480efa5e9e5d761ac08be0b306e",
    "ml/src/aquastats_ml/causality.py": "2057351dccff25f758e6bb9effed5090c7516eb3d969b530e0565f2a4b034a33",
    "ml/src/aquastats_ml/data.py": "582ff5dc8bd9cea60b168ed193e2f495585b8284c62902f497f7194c6a65e2d9",
    "ml/src/aquastats_ml/export6.py": "be33617a341fd3103be02427e323df5f891197db9960802a12bc7776e8965874",
    "ml/src/aquastats_ml/fallback.py": "f99222a641013edde0308edf7ffc8d27c232cf9efd860add9c25580ba9d40313",
    "ml/src/aquastats_ml/gerador6.py": "424dc1e548accbfb953553f74802d0117cee966de1fe0e3bd935c4cf76857e06",
    "ml/src/aquastats_ml/h1.py": "f82e701fbbe2447c7a1f7242d629db0cf03e2658d96168fa1807b38047b29894",
    "ml/src/aquastats_ml/metrics.py": "f60a4b6dfb1f4a669d01cfb7db441a778f63f41370c6d8559810bf06d540490a",
    "ml/src/aquastats_ml/runlog.py": "500d169284451204ebbcf31d26fe95ece6ec5c756989cec6f77926ca46d7a9e1",
    "ml/src/aquastats_ml/seeds.py": "64c18e3a2ca4684842fe6ef3712844e58316183ff64aabbe1591faeeadb593d0",
    "ml/src/aquastats_ml/stats.py": "694a2931c583f762441165a54bc1e188b2c4eb1cc782fd7bef0037925d948b56",
    "ml/src/aquastats_ml/v3_eval.py": "4d742bfb69c03ad0b94ea5b6f5e4c36868b2db2ca5a7739ddcff76163ceb6f69",
    "ml/src/aquastats_ml/v3_model.py": "f6e39faafdcc6da7126e9a671b063b883eaa0d8b0ff2f20c1cd2abd7638a4862",
    "ml/src/aquastats_ml/v3_site.py": "9ca04004e0e5bf062dd2784de196956cbbf0312b6fb232b9858d8ab09497559d",
}
OUTROS = ("ml/scripts/confirmar_v3.py", PRE_REGISTO)
REP = h1.HORIZONS[0]  # "próxima rep"
BANDA, X_E, TAUS_E = (0.77, 0.83), 0.030, np.arange(1, 10) / 10  # (f) [77, 83] %; (e) teto X = 3,0 pp; τ = 0,1 … 0,9


def _sair(msg: str) -> None:
    print(msg)
    sys.exit(1)


def ja_correu(runs: Path, seed_set: str, seeds: list[int]) -> bool:
    """R3.1: qualquer linha com este `seedSet` ou com sementes do conjunto, seja qual for o estado (`inicio` incluído)."""
    if not runs.exists():
        return False
    s = set(seeds)
    return any(r.get("seedSet") == seed_set or s & set(r.get("seeds") or [])
               for r in (json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines() if x.strip()))


def _verificar() -> dict:
    """R3: árvore sem alterações por commitar, pré-registo commitado com A1, A2, A3 e A3.1 e o modelo congelado."""
    st = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    if st.strip():
        _sair(f"árvore com alterações por commitar (commita antes da confirmação):\n{st}")
    sha = {p: v3_eval._committed_sha(ROOT, p) for p in (*FROZEN, *OUTROS)}  # recusa ficheiros diferentes de HEAD
    if falta := [a.strip("# ") for a in ADENDAS if a not in (ROOT / PRE_REGISTO).read_text(encoding="utf-8")]:
        _sair(f"pré-registo sem {falta}")
    if difere := [p for p, s in FROZEN.items() if sha[p] != s]:
        _sair(f"código fora do congelado: {difere}")
    return sha


def _mesmo(p: Path, q: Path) -> bool:
    return os.path.normcase(str(p.resolve())) == os.path.normcase(str(q.resolve()))


# ---------- uma semente (processo filho) ----------

def _faixas(g6: Path, seed: int) -> pd.Series:
    """Faixa de cada atleta (o grupo de (f), pré-registo §2), invertida do `dateOfBirth` do Dataset `max-dn`, que o
    export6 escreve como 1.ª sessão − round(idade × 365,25) dias (`export6.IDADE`). Exata: recusa se não for 1 faixa."""
    g = pd.read_csv(g6 / f"{seed}_g6.csv", usecols=["atleta", "data"])
    first = pd.to_datetime(g.groupby("atleta")["data"].min())
    dob = {a["id"]: a["dateOfBirth"] for a in json.loads((g6 / CONFIG / f"{seed}.json").read_text(encoding="utf-8"))["athletes"]}
    out = {}
    for a, d in first.items():
        aid = f"g6-a{a:03d}"
        f = [k for k, anos in export6.IDADE.items() if (d - pd.Timedelta(days=round(anos * 365.25))).strftime("%Y-%m-%d") == dob[aid]]
        if len(f) != 1:
            raise ValueError(f"faixa não recuperável do dateOfBirth ({aid})")
        out[aid] = f[0]
    return pd.Series(out)


def _cobertura_rep(g6: Path, seed: int, fx: pd.Series) -> dict:
    """(f) no horizonte rep (lá o v3.0 = v1.0.1, A2): reps cobertas e total, por faixa."""
    df = pd.read_csv(g6 / CONFIG / f"{seed}_reps.csv")
    pred = pd.read_csv(g6 / CONFIG / f"{seed}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df"])
    p = with_fallback(h1.v1_pred(pred, df, REP), df, REP)
    p = p[p["link"] >= 0]  # fallback vazio fora, como no par
    y = df.loc[p.index, "timeS"].to_numpy(float)
    hit = pd.Series((y >= p["lo"].to_numpy(float)) & (y <= p["hi"].to_numpy(float)), index=p.index)  # lo/hi NaN = não coberta
    return hit.groupby(df.loc[p.index, "atleta"].map(fx)).agg(["sum", "count"]).to_dict("index")


def _semente(job: tuple) -> dict:
    """O `run_seed` do relato tune5 (entrada do site) sem o "alvo" do gerador, que não entra na confirmação; mais a
    faixa no frame e a cobertura do horizonte rep por faixa, só para relatar (f). Um erro de (f) fica como
    {"erro": tipo} em `coberturaRep` (faixa vazia no frame) e nunca aborta a corrida: o par e a decisão não usam a faixa."""
    g6, seed = job
    out = run_seed((g6, CONFIG, seed, [V3], [NOME], True))
    f = out["frame"]
    f = f[f["model"] != "alvo"].copy()
    try:
        fx = _faixas(g6, seed)
        f["faixa"] = f["atleta"].map(fx)
        out["coberturaRep"] = _cobertura_rep(g6, seed, fx)
    except Exception as e:  # (f) só se relata
        f["faixa"] = None
        out["coberturaRep"] = {"erro": type(e).__name__}
    out["frame"] = f
    return out


# ---------- (e) e (f): só relatados, nunca abortam a corrida ----------

def _so_relato(fn, *a):
    """(e) e (f) não decidem: um erro aqui fica como {"erro": tipo} e a corrida segue até ao `feito`."""
    try:
        return fn(*a)
    except Exception as e:
        return {"erro": type(e).__name__}

def _calibracao(k: pd.DataFrame) -> dict:
    """(e) do v3.0 por célula: D = max_τ |F_PIT(τ) − τ|, τ ∈ {0,1; …; 0,9}, com o PIT t onde deu a sua própria
    distribuição (`h1.model_pit`), e o p do KS."""
    out = {}
    for c, g in k.groupby("cell"):
        u = h1.model_pit(g, "t")
        D = float(max(abs(np.mean(u <= t) - t) for t in TAUS_E))
        out[c] = {"n": len(u), "D": D, "tetoX": D <= X_E, "ksP": pit_ks_p(u)}
    return out


def _faixa_row(faixa, n, value) -> dict:
    return {"faixa": faixa, "n": int(n), "value": float(value), "n200": n >= 200, "dentro": BANDA[0] <= value <= BANDA[1]}


def _por_faixa(k: pd.DataFrame, reps: list[dict]) -> dict:
    """(f): cobertura a 80 % por horizonte × faixa; rep somado das sementes, dia sobre as reps do par."""
    if erro := next((r["erro"] for r in reps if "erro" in r), None):
        return {"erro": erro}
    if k["faixa"].isna().any():
        raise ValueError("reps sem faixa")
    rep = {}
    for r in reps:
        for fx, v in r.items():
            rep[fx] = [a + b for a, b in zip(rep.get(fx, [0, 0]), (v["sum"], v["count"]))]
    cv = lambda s: coverage(s["timeS"], s["lo"], s["hi"])  # noqa: E731 lo/hi NaN (fallback) = não coberta
    return {REP: [_faixa_row(fx, n, h / n) for fx, (h, n) in sorted(rep.items())],
            v3_eval.DECIDE_H: [_faixa_row(r["faixa"], r["n"], r["value"]) for r in by_group(k, ["faixa"], cv, min_n=1).to_dict("records")],
            "mês": None}


# ---------- corrida ----------

def correr(g6: Path, runs: Path, seed_set: str, seeds: list[int], token: str, ensaio: bool, workers: int, gsha: str) -> dict:
    t, t0 = {}, time.time()
    g6.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(min(workers, len(seeds))) as ex:
        list(ex.map(export6.export, seeds, [g6] * len(seeds), [(CONFIG,)] * len(seeds)))
    t["gerar"] = round(time.time() - t0)
    cmd = ["node", "--max-old-space-size=49152", "--import", "tsx", "scripts/ml-v1-gerador6.ts", "--seeds", seed_set,
           "--dir", str((g6 / CONFIG).resolve()), "--v1-only", "--confirmacao-unica", token,
           *(["--runs", str(runs.resolve())] if ensaio else [])]
    if subprocess.run(cmd, cwd=ROOT / "apps" / "web", shell=os.name == "nt").returncode:
        raise RuntimeError("a ponte falhou")
    t["ponte"] = round(time.time() - t0) - t["gerar"]
    man = json.loads((g6 / CONFIG / f"manifest_{seeds[0]}-{seeds[-1]}.json").read_text(encoding="utf-8"))
    if man["seedSet"] != seed_set or man["seeds"] != seeds or man["predictors"] != [v3_eval.V1] or man["generatorSha256"] != gsha:
        raise ValueError("o manifest da ponte não é a corrida v1.0.1 destas sementes sobre o gerador 6.0 congelado")
    with ProcessPoolExecutor(min(workers, len(seeds))) as ex:
        out = list(ex.map(_semente, [(g6, s) for s in seeds]))
    f = pd.concat([o.pop("frame") for o in out], ignore_index=True)
    reps = [o.pop("coberturaRep") for o in out]
    ev = v3_eval.evaluate(f, NOME, v3_eval.V1)
    v1_leak, v3_leak = sum(x["violations"] for x in man["perSeed"]), sum(o["leaks"] for o in out)
    dec = v3_eval.decide(ev, v1_leak + v3_leak)
    # Daqui ao return só relato: (e) e (f) ficam {"erro": tipo} se falharem, a decisão já está tomada.
    k = _so_relato(lambda: h1.pair(f, v3_eval.V1, v3_eval.DECIDE_H, NOME)[0])
    del f
    e = k if isinstance(k, dict) else _so_relato(_calibracao, k)
    fr = k if isinstance(k, dict) else _so_relato(_por_faixa, k, reps)
    p = ev["dm"]["p"]
    t["v3"] = round(time.time() - t0) - t["gerar"] - t["ponte"]
    return {"ganho": dec["ganho"], "reasons": dec["reasons"], "criteria": dec["criteria"],
            "dm": {**ev["dm"], "pBonferroni": min(1.0, v3_eval.FAMILY * p), "limiar": 0.05 / v3_eval.FAMILY},
            "cells": ev["cells"], "fallbackVazio": ev["fallbackVazio"],
            "fugas": {"v1": v1_leak, "v3": v3_leak, "exemplos": [e for o in out for e in o["examples"]][:5]},
            "e": e, "f": fr,
            "perSeed": out, "ponte": [{c: x[c] for c in ("seed", "reps", "timeLogs", "violations", "seconds", "maxRssMB")} for x in man["perSeed"]],
            "segundos": t}


# ---------- relato (texto fixo escrito antes da corrida; só os números vêm dela) ----------

def _n(x, d: int = 3) -> str:
    return "—" if x is None or not np.isfinite(x) else f"{x:.{d}f}".replace(".", ",")


def _g(x) -> str:
    return "—" if x is None or not np.isfinite(x) else f"{x:.3g}".replace(".", ",")


def _sim(ok: bool) -> str:
    return "passa" if ok else "não passa"


def relato_md(r: dict) -> str:
    crit, cells, dm, fug = r["criteria"], r["cells"], r["dm"], r["fugas"]
    ab, d, gu = crit["ab"]["cells"], crit["d"]["cells"], crit["guarda"]
    L = [f"# Confirmação única do v3.0 (sementes {r['seeds'][0]}–{r['seeds'][-1]}){' — ENSAIO, não é a confirmação' if r['ensaio'] else ''}", "",
         "**Dados sintéticos** do gerador 6.0 (`efeitos=None`, sem efeitos selados), 100 atletas × 334 dias por semente. "
         "Não são dados reais: as conclusões valem para o gerador, não para o mundo real (pré-registo v3 §1).", "",
         "- Modelo em teste: **v3.0** final (Adenda A2) = v1.0.1 `max-dn` + pacote 1 com o descanso do site, "
         "max(0, `sendOffSeconds` − ritmo causal), R = 60 s, λ = 100.",
         "- Referência: **v1.0.1** `max-dn` (Adenda A1).",
         "- Critério (Adenda A2 (iv); pré-registo §8, \"Confirmação (F18, G2, H2)\"): superioridade no total, (a)–(d), (g) e a "
         "guarda R16, horizonte dia, 4 células. Decide `v3_eval.decide`, a função que decidiu o pacote 1 (runs.jsonl l.67). "
         "(e) e (f) só se relatam: o pacote 7 não foi aceite.",
         f"- Corrida única: {r['date']}, commit `{r['commit'][:7]}`; `runs.jsonl` `kind: \"confirmacao\"` (`inicio`, depois `feito`).", "",
         f"## Veredicto: **{'PASSA' if r['ganho'] else 'NÃO PASSA'}**", ""]
    if r["ganho"]:
        L.append("Todos os critérios pré-registados passam: (a)+(b), (c), (d), (g) e a guarda R16.")
    else:
        L += ["Critérios que não passam:", "", *[f"- {x}" for x in r["reasons"]], "",
              "Sem passe, o produto fica com o `atual`, como manda o pré-registo (§8, F18)."]
    L += ["", "## Critérios (horizonte dia, 4 células)", "",
          "| critério | valor | exige | resultado |", "|---|---|---|---|",
          f"| (a)+(b) | {len(ab)}/4 células ({', '.join(ab) or '—'}) | IC sup. de ΔMAPE < 0 e ΔMAPE ≤ −0,05 pp, nas mesmas ≥ 3/4 | {_sim(crit['ab']['ok'])} |",
          f"| (c) DM-HLN agregado | estat. {_n(dm['stat'])}, p {_g(dm['p'])} (× 8 = {_g(dm['pBonferroni'])}), {dm['weeks']} semanas | p < 0,05/8 e estat. < 0 | {_sim(crit['c']['ok'])} |",
          f"| (d) | {len(d)}/4 células ({', '.join(d) or '—'}) | IC sup. de ΔCRPS < +0,05 pp em ≥ 3/4 | {_sim(crit['d']['ok'])} |",
          f"| (g) | fugas: v1.0.1 {fug['v1']} (ponte, `checkCausality`), v3.0 {fug['v3']} (`causality.py`) | 0 | {_sim(crit['g']['ok'])} |",
          f"| guarda R16 | vs acumulado (= v1.0.1) {len(gu['acumulado'])}/4; vs v1.0.1 {len(gu['v1'])}/4 | ≥ −2,0 pp e ≥ −3,0 pp, cada em ≥ 3/4 | {_sim(gu['ok'])} |",
          "", "Por célula:", "",
          "| célula | n | clusters | MAPE v3.0 (%) | MAPE v1.0.1 (%) | ΔMAPE (pp) [IC 95 % BCa] | (a)+(b) | ΔCRPS (pp) [IC 95 % BCa] | (d) | cob. 80 % v3.0 | cob. 80 % v1.0.1 | guarda −2,0 pp | guarda −3,0 pp |",
          "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for c in v3_eval.CELLS:
        v = cells.get(c)
        if v is None:
            L.append(f"| {c} | 0 | — | — | — | — | não passa | — | não passa | — | — | não passa | não passa |")
            continue
        L.append(f"| {c} | {v['n']} | {v['clusters']} | {_n(v['mapeTeste'])} | {_n(v['mapeRef'])} | {_n(v['dmape'])} [{_n(v['lo'])}; {_n(v['hi'])}] "
                 f"| {_sim(c in ab)} | {_n(v['dcrps'])} [{_n(v['dcrps_lo'])}; {_n(v['dcrps_hi'])}] | {_sim(c in d)} | {_n(100 * v['cob_test'], 1)} % "
                 f"| {_n(100 * v['cob_ref'], 1)} % | {_sim(c in gu['acumulado'])} | {_sim(c in gu['v1'])} |")
    vazio = {c: v.get("removidas", 0) for c, v in r["fallbackVazio"].items()}
    L += ["", f"Reps fora do par por fallback vazio (§4.4): {', '.join(f'{c} {n}' for c, n in vazio.items()) or 'nenhuma'}.",
          "", "## (e) e (f): só relatados, não decidem (o pacote 7 não foi aceite)", "",
          "(e) calibração PIT do v3.0, horizonte dia: D = max sobre τ ∈ {0,1; …; 0,9} de |F_PIT(τ) − τ|; teto X = 3,0 pp por célula.", "",
          *([f"Não calculado: o código de relato falhou ({r['e']['erro']}); a decisão não depende dele."] if "erro" in r["e"] else
            ["| célula | n PIT | D (pp) | D ≤ 3,0 pp | KS p |", "|---|---|---|---|---|",
             *[f"| {c} | {v['n']} | {_n(100 * v['D'], 2)} | {'sim' if v['tetoX'] else 'não'} | {_g(v['ksP'])} |" for c, v in r["e"].items()]]),
          "", "(f) cobertura do intervalo a 80 % por horizonte × faixa; banda [77; 83] %, grupos com n ≥ 200. No horizonte rep o "
          "v3.0 é o v1.0.1 (Adenda A2).", ""]
    if "erro" in r["f"]:
        L.append(f"Não calculado: o código de relato falhou ({r['f']['erro']}); a decisão não depende dele.")
    else:
        L += ["| horizonte | faixa | n | cob. 80 % | em [77; 83] % | n ≥ 200 |", "|---|---|---|---|---|---|"]
        for h in (REP, v3_eval.DECIDE_H):
            L += [f"| {h} | {x['faixa']} | {x['n']} | {_n(100 * x['value'], 1)} % | {'sim' if x['dentro'] else 'não'} | {'sim' if x['n200'] else 'não'} |"
                  for x in r["f"][h]]
    L += ["", "Horizonte mês: não calculado. A ponte do gerador 6.0 só exporta os horizontes rep e dia; o mês era do pacote 7, que não correu.",
          "", "## Limitações conhecidas", "",
          "- Dados sintéticos (gerador 6.0): as conclusões valem para o gerador, não para o mundo real. Mantêm-se as limitações de realismo do pré-registo §1.",
          "- O ganho do pacote 1 é um teto, porque foi afinado com conhecimento do código do gerador.",
          "- No gerador 6.0 o ritmo não depende da zona (Adenda A1).",
          "- A entrada do site é o ciclo de saída, não o descanso planeado: o v3.0 é uma variante mais ruidosa do pacote 1 aceite com o alvo exato "
          "(Adenda A2 (ii)). As reps sem ciclo ou sem historial do tipo ficam iguais ao v1.0.1.",
          "- (e) e (f) não decidem; o horizonte mês de (f) não foi calculado.",
          "", "## Código congelado (SHA-256 do blob em HEAD)", "", "| ficheiro | SHA-256 |", "|---|---|",
          *[f"| `{p}` | `{s}` |" for p, s in r["sha256"].items()], "",
          f"**Veredicto global: {'PASSA' if r['ganho'] else 'NÃO PASSA'}.** "
          + ("O v3.0 cumpre todos os critérios pré-registados nesta corrida, sobre dados sintéticos." if r["ganho"] else
             "O produto fica com o `atual` (pré-registo §8, F18)."), ""]
    return "\n".join(L)


def main() -> None:
    ap = argparse.ArgumentParser(description="Confirmação única do v3.0 em confirm5 (pré-registo v3 §8, Task 15).")
    ap.add_argument("--ensaio", action="store_true", help="tune5, com registo, dados e resultados de rascunho")
    ap.add_argument("--g6", type=Path)
    ap.add_argument("--runs", type=Path)
    ap.add_argument("--resultados", type=Path)
    ap.add_argument("--workers", type=int, default=3)
    a = ap.parse_args()
    caminhos = (a.g6, a.runs, a.resultados)
    if not a.ensaio:
        if any(caminhos):
            _sair("confirm5 só com os caminhos fixos: .local/ml/g6-confirmacao, docs/ml/runs.jsonl e docs/ml/results")
        g6, runs, res_dir, seed_set = G6, RUNS, RESULTADOS, "confirm5"
    else:
        if not all(caminhos) or any(_mesmo(p, q) for p, q in zip(caminhos, (G6, RUNS, RESULTADOS))):
            _sair("o ensaio usa --g6, --runs e --resultados próprios, nunca os da confirmação")
        g6, runs, res_dir, seed_set = a.g6, a.runs, a.resultados, "tune5"
    seeds = list(SEED_SETS[seed_set])
    if ja_correu(runs, seed_set, seeds):
        _sair(f"a confirmação já correu em {seed_set} (conta qualquer linha destas sementes, também inicio ou aborted): sem segunda corrida")
    sha = _verificar()
    try:  # lock atómico: de duas execuções em simultâneo que passem a guarda, só uma cria a pasta e escreve o `inicio`
        g6.mkdir(parents=True, exist_ok=False)
    except FileExistsError:
        _sair(f"{g6} já existe: os dados geram-se numa pasta nova, criada por esta corrida")
    token, gsha = secrets.token_hex(16), sha[v3_eval.GERADOR6]
    # explica o `dirty: true` dos registos (git status conta-os): ficheiros fora do git, que a corrida não usa
    untracked = subprocess.run(["git", "ls-files", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True,
                               check=True).stdout.splitlines()
    base = dict(generator="6.0", prefix="", kind=KIND, experiment="v3.0-confirmacao", ensaio=a.ensaio, config=CONFIG,
                cfg=asdict(V3), modelo=NOME, referencia=v3_eval.V1, sha256=sha, untracked=untracked,
                refersTo=["pré-registo v3 §8, Confirmação (F18, G2, H2)", "Adenda A2 (iv)", 67])
    _log(runs, seed_set, seeds, SAVE, gsha, status="inicio", token=token, **base)
    t0 = time.time()
    try:
        res = correr(g6, runs, seed_set, seeds, token, a.ensaio, a.workers, gsha)
    except BaseException as e:
        _log(runs, seed_set, seeds, SAVE, gsha, status="aborted", erro=type(e).__name__, segundos=round(time.time() - t0), **base)
        raise
    _log(runs, seed_set, seeds, SAVE, gsha, status="feito", token=token, **res, **base)
    rec = json.loads(runs.read_text(encoding="utf-8").splitlines()[-1])
    res_dir.mkdir(parents=True, exist_ok=True)
    (res_dir / f"{SAVE}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (res_dir / f"{SAVE}.md").write_text(relato_md(rec), encoding="utf-8")
    print(json.dumps({"ganho": rec["ganho"], "reasons": rec["reasons"], "fugas": rec["fugas"]["v1"] + rec["fugas"]["v3"],
                      "resultados": str(res_dir / f"{SAVE}.md")}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
