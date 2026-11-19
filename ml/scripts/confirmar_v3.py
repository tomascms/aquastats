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
# Modelo congelado (R3): blobs em HEAD. Os 7 primeiros são os da paridade e do relato tune5 (l.84, l.85) e da avaliação
# selada (l.95); a ponte é a da Task 15 (só a via única do confirm5 acrescentada).
FROZEN = {
    "ml/src/aquastats_ml/v3_model.py": "f6e39faafdcc6da7126e9a671b063b883eaa0d8b0ff2f20c1cd2abd7638a4862",
    "ml/src/aquastats_ml/v3_site.py": "9ca04004e0e5bf062dd2784de196956cbbf0312b6fb232b9858d8ab09497559d",
    "ml/src/aquastats_ml/v3_eval.py": "4d742bfb69c03ad0b94ea5b6f5e4c36868b2db2ca5a7739ddcff76163ceb6f69",
    "ml/src/aquastats_ml/export6.py": "be33617a341fd3103be02427e323df5f891197db9960802a12bc7776e8965874",
    "ml/src/aquastats_ml/gerador6.py": "424dc1e548accbfb953553f74802d0117cee966de1fe0e3bd935c4cf76857e06",
    "apps/web/src/lib/ml/v1.ts": "9910c7cb3b2dfc46bfc1be10ff2de53adcac689d91bc754b35fbbdcaec14dfb1",
    "apps/web/src/lib/ml/v3.ts": "f2bee6111bf194a6ff42aba610ebd8f4593680aca0eded6a772c88740179a938",
    "apps/web/scripts/ml-v1-gerador6.ts": "1c22556a7f1328536ed1f7dd4e720a7a2713cbf9772ae362ba824e2bf71d83a1",
}
OUTROS = ("ml/scripts/confirmar_v3.py", "ml/src/aquastats_ml/seeds.py", "ml/src/aquastats_ml/runlog.py",
          "ml/src/aquastats_ml/h1.py", "ml/src/aquastats_ml/stats.py", "ml/src/aquastats_ml/fallback.py",
          "ml/src/aquastats_ml/metrics.py", "ml/src/aquastats_ml/causality.py", "apps/web/src/lib/ml/runs.ts", PRE_REGISTO)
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


def _semente(job: tuple) -> dict:
    """O `run_seed` do relato tune5 (entrada do site) sem o "alvo" do gerador, que não entra na confirmação; mais a
    faixa no frame e a cobertura do horizonte rep por faixa (lá o v3.0 = v1.0.1, A2), só para relatar (f)."""
    g6, seed = job
    out = run_seed((g6, CONFIG, seed, [V3], [NOME], True))
    fx = _faixas(g6, seed)
    f = out["frame"]
    f = f[f["model"] != "alvo"].copy()
    f["faixa"] = f["atleta"].map(fx)
    out["frame"] = f
    df = pd.read_csv(g6 / CONFIG / f"{seed}_reps.csv")
    pred = pd.read_csv(g6 / CONFIG / f"{seed}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df"])
    p = with_fallback(h1.v1_pred(pred, df, REP), df, REP)
    p = p[p["link"] >= 0]  # fallback vazio fora, como no par
    y = df.loc[p.index, "timeS"].to_numpy(float)
    hit = pd.Series((y >= p["lo"].to_numpy(float)) & (y <= p["hi"].to_numpy(float)), index=p.index)  # lo/hi NaN = não coberta
    out["coberturaRep"] = hit.groupby(df.loc[p.index, "atleta"].map(fx)).agg(["sum", "count"]).to_dict("index")
    return out


# ---------- (e) e (f): só relatados ----------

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
    if f["faixa"].isna().any():
        raise ValueError("reps sem faixa")
    ev = v3_eval.evaluate(f, NOME, v3_eval.V1)
    v1_leak, v3_leak = sum(x["violations"] for x in man["perSeed"]), sum(o["leaks"] for o in out)
    dec = v3_eval.decide(ev, v1_leak + v3_leak)
    k, _ = h1.pair(f, v3_eval.V1, v3_eval.DECIDE_H, NOME)
    del f
    cv = lambda s: coverage(s["timeS"], s["lo"], s["hi"])  # noqa: E731 lo/hi NaN (fallback) = não coberta
    rep = {}
    for o in out:
        for fx, v in o.pop("coberturaRep").items():
            rep[fx] = [a + b for a, b in zip(rep.get(fx, [0, 0]), (v["sum"], v["count"]))]
    p = ev["dm"]["p"]
    t["v3"] = round(time.time() - t0) - t["gerar"] - t["ponte"]
    return {"ganho": dec["ganho"], "reasons": dec["reasons"], "criteria": dec["criteria"],
            "dm": {**ev["dm"], "pBonferroni": min(1.0, v3_eval.FAMILY * p), "limiar": 0.05 / v3_eval.FAMILY},
            "cells": ev["cells"], "fallbackVazio": ev["fallbackVazio"],
            "fugas": {"v1": v1_leak, "v3": v3_leak, "exemplos": [e for o in out for e in o["examples"]][:5]},
            "e": _calibracao(k),
            "f": {REP: [_faixa_row(fx, n, h / n) for fx, (h, n) in sorted(rep.items())],
                  v3_eval.DECIDE_H: [_faixa_row(r["faixa"], r["n"], r["value"]) for r in by_group(k, ["faixa"], cv, min_n=1).to_dict("records")],
                  "mês": None},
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
          "| célula | n PIT | D (pp) | D ≤ 3,0 pp | KS p |", "|---|---|---|---|---|",
          *[f"| {c} | {v['n']} | {_n(100 * v['D'], 2)} | {'sim' if v['tetoX'] else 'não'} | {_g(v['ksP'])} |" for c, v in r["e"].items()],
          "", "(f) cobertura do intervalo a 80 % por horizonte × faixa; banda [77; 83] %, grupos com n ≥ 200. No horizonte rep o "
          "v3.0 é o v1.0.1 (Adenda A2).", "",
          "| horizonte | faixa | n | cob. 80 % | em [77; 83] % | n ≥ 200 |", "|---|---|---|---|---|---|"]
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
          *[f"| `{p}` | `{s}` |" for p, s in r["sha256"].items()], ""]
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
    if g6.exists() and any(g6.iterdir()):
        _sair(f"{g6} já tem ficheiros: os dados geram-se numa pasta nova")
    token, gsha = secrets.token_hex(16), sha[v3_eval.GERADOR6]
    base = dict(generator="6.0", prefix="", kind=KIND, experiment="v3.0-confirmacao", ensaio=a.ensaio, config=CONFIG,
                cfg=asdict(V3), modelo=NOME, referencia=v3_eval.V1, sha256=sha,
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
