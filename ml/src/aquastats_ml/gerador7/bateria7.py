"""Bateria de realismo do gerador 7.0 (selada). Só tune7. Critérios: docs/ml/gerador-7.md §4 (24 linhas, R3 fora).

Corre de ml/: UV_NATIVE_TLS=1 uv run python <selado>/bateria7.py --obs ../.local/ml/g7/obs/tune7
Escreve o relatório (por omissão docs/ml/gerador-7-realismo.txt) e acrescenta a tentativa a docs/ml/runs.jsonl.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from collections import defaultdict
from datetime import date, timedelta
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import pandas as pd

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))

import gerador7 as g7  # noqa: E402
from aquastats_ml import runlog  # noqa: E402
from aquastats_ml.seeds import DEFAULT_RUNS, SEED_SETS  # noqa: E402

SELADO = Path(os.environ.get("AQUASTATS_G7_SELADO", Path.home() / "Documents" / "aquastats-g7-selado"))
REPO = DEFAULT_RUNS.parents[2]
NSEM = 47  # semanas completas seg–dom na época (dias 0–328)
D_NATAL, D_PASCOA = (date(2025, 12, 24) - g7.START).days, (date(2026, 4, 5) - g7.START).days
A_PL = {"2026-03-14", "2026-07-18"}


def _runs(sem_treino: np.ndarray) -> dict[int, int]:
    """Comprimento da sequência de dias sem treino que contém cada dia."""
    out, d = {}, 0
    while d < len(sem_treino):
        if sem_treino[d]:
            e = d
            while e < len(sem_treino) and sem_treino[e]:
                e += 1
            for k in range(d, e):
                out[k] = e - d
            d = e
        else:
            d += 1
    return out


def clube(job) -> dict:
    obs_p, ver_p = job
    o = json.loads(Path(obs_p).read_text(encoding="utf-8"))
    v = json.loads(Path(ver_p).read_text(encoding="utf-8"))
    ef = v["efeitos"]
    gr = {x["nome"]: x for x in ef["grupos"]}
    at = ef["atletas"]
    tipo = v["athleteTypes"]
    r: dict = {"seed": v["semente"], "celula": v["celula"], "ng": len(gr), "gsize": [len(x["atletas"]) for x in gr.values()]}

    # workouts
    W = pd.DataFrame([{"id": w["id"], "d": (date.fromisoformat(w["date"]) - g7.START).days, "g": w["groups"][0],
                       "np": len(w["athleteIds"]), "foco": "focus" in w,
                       "km": sum(b["rounds"] * sum(s["reps"] * s["distanceM"] for s in b["segments"]) for b in w["blocks"]) / 1000}
                      for w in o["workouts"]])
    W["sem"] = W["d"] // 7
    gk, nk, tk, tw_ratio, wk_counts, wk_bid = [], [], [], [], [], []
    for nome, x in gr.items():
        tw = x["taper_semanas"]
        taper = {d for d in range(g7.DIAS) if g7.fase(g7.START + timedelta(d), tw) == "taper"}
        mau = g7.PAUSA_DIAS | set(g7.PROVA_DIAS) | taper
        normais = [s for s in range(NSEM) if not any(7 * s + k in mau for k in range(7))]
        Wg = W[W["g"] == nome]
        Wn = Wg[Wg["sem"].isin(normais)]
        cnt = Wn.groupby("sem").size().reindex(normais, fill_value=0)
        km = Wn.groupby("sem")["km"].sum().reindex(normais, fill_value=0.0)
        bid = Wn.groupby(["sem", "d"]).size().ge(2).groupby(level=0).sum().reindex(normais, fill_value=0)
        wk_counts += [(x["faixa"], int(c)) for c in cnt]
        wk_bid += [int(b) for b in bid]
        gk += [(x["faixa"], float(k)) for k in km]
        nk.append((x["faixa"], float(km.mean())))
        Wt = Wg[Wg["d"].isin(taper)]
        if len(Wt) and len(Wn):
            tw_ratio.append(float(Wt["km"].mean() / Wn["km"].mean()))
    r.update(wk_counts=wk_counts, wk_bid=wk_bid, gk=gk, nk=nk, tw_ratio=tw_ratio)

    # R4 calendário
    sem_treino = np.ones(g7.DIAS, bool)
    sem_treino[W["d"].to_numpy()] = False
    runs = _runs(sem_treino)
    r["natal"], r["pascoa"] = runs.get(D_NATAL, 0), runs.get(D_PASCOA, 0)

    # provas
    P = pd.DataFrame(o["races"])
    P["prova"] = [x["prova"] for x in v["truth"]["races"]]
    P["fato"] = [x["fato"] for x in v["truth"]["races"]]
    P["mes"] = P["date"].str[5:7].astype(int)
    pa = P[P["date"].isin(A_PL)]
    r["a_pl"] = (int((pa["course"] == "lcm").sum()), len(pa))
    pc = P[P["mes"].isin([10, 11, 12, 1, 2])]
    r["outfev_pc"] = (int((pc["course"] == "scm").sum()), len(pc))
    r5 = []
    B = P[P["prova"] == "B"]
    for x in P[P["prova"] == "A"].itertuples():
        b = B[(B["athleteId"] == x.athleteId) & (B["distanceM"] == x.distanceM) & (B["stroke"] == x.stroke)
              & (B["course"] == x.course) & (B["date"] < x.date)]
        if len(b):
            tb = b.sort_values("date").iloc[-1]["timeS"]
            r5.append((tipo[x.athleteId], at[x.athleteId]["faixa"] == "elite", (tb - x.timeS) / tb * 100))
    r["r5"] = r5
    ss = {True: [0.0, 0], False: [0.0, 0]}
    B = B.assign(dn=(pd.to_datetime(B["date"]) - pd.Timestamp(g7.START)).dt.days, y=100 * np.log(B["timeS"]))
    for (a, _, _, _), b in B.groupby(["athleteId", "distanceM", "stroke", "course"]):
        if len(b) >= 3:
            c = np.polyfit(b["dn"], b["y"], 1)
            res = b["y"] - np.polyval(c, b["dn"])
            e = at[a]["faixa"] == "elite"
            ss[e][0] += float((res ** 2).sum())
            ss[e][1] += len(b) - 2
    r["r7"] = {"elite": ss[True], "jovens": ss[False]}
    idade = {a: at[a]["idade_2026"] for a in at}
    r["fato_jovem"] = int(sum(1 for x, f in zip(P["athleteId"], P["fato"]) if f and idade[x] < 15))
    r["fato_ef"] = [at[a]["fato_ef"] for a in at if at[a]["fato_ef"] > 0]
    r["forma"] = [(at[a]["faixa"], at[a]["forma_final_100"]) for a in at]
    r["d"] = [(at[a]["taper_efetivo"] <= 0, at[a]["tau_inversa"], tipo[a] == "nulo", at[a]["salto"] <= 0) for a in at]

    # tempos
    L = pd.DataFrame(o["timeLogs"], columns=["workoutId", "blockId", "athleteId", "repNumber", "mm", "ss", "cc"])
    tv = v["truth"]["timeLogs"]
    L["t"] = L["mm"] * 60 + L["ss"] + L["cc"] / 100
    L["nadado"], L["erro"] = tv["nadadoS"], tv["erro"]
    for k in ("eSessao", "eIndividual", "eRep"):
        L[k] = tv[k]
    dist = {(w["id"], b["id"]): b["segments"][0]["distanceM"] for w in o["workouts"] for b in w["blocks"]}
    L["dist"] = [dist[k] for k in zip(L["workoutId"], L["blockId"])]
    bad = L.groupby(["athleteId", "workoutId", "blockId"])["erro"].transform(lambda e: (e != "").any())
    S = L[~bad & (L["repNumber"] > 1)].groupby(["athleteId", "workoutId", "blockId"])["t"]
    st = S.agg(["count", "mean", "std"])
    st = st[st["count"] >= 4]
    r["cv"] = (st["std"] / st["mean"] * 100).astype(np.float32).to_numpy()
    ok = L[L["erro"] == ""]
    r["vies"] = (float((ok["t"] - ok["nadado"]).sum()), len(ok))
    l200 = L[L["dist"] >= 200]
    r["cc10"] = (int((l200["cc"] % 10 == 0).sum()), len(l200))
    r["typo"] = (int((L["erro"] != "").sum()), len(L))
    es, tot = ok["eSessao"].to_numpy(), (ok["eSessao"] + ok["eIndividual"] + ok["eRep"]).to_numpy()
    r["n2"] = float(np.var(es) / np.var(tot)) if len(ok) > 10 else float("nan")
    per = L.groupby(["workoutId", "athleteId"]).size()
    r["r11a"] = float(per.median()) if len(per) else 0.0
    r["r11b"] = len(per) / max(1, int(W["np"].sum()))
    r["r11c"] = len(L) / (len(o["athletes"]) * g7.DIAS / 7)

    # N1, E3, E5, E6
    ses = ef["sessoes"]
    r["n1"] = float(np.mean([ses[w]["tipo"] in g7.FORTES for w in W["id"]]))
    visto, rep, nmain = set(), 0, 0
    for w in o["workouts"]:
        for b in w["blocks"]:
            if b["type"] == "main":
                s = b["segments"][0]
                sig = (s["reps"], s["distanceM"], s["intensity"], s["stroke"])
                rep += sig in visto
                nmain += 1
                visto.add(sig)
    r["e3"] = rep / max(1, nmain)
    gsz = {nome: len(x["atletas"]) for nome, x in gr.items()}
    r["e5"] = float(W["np"].sum() / sum(gsz[g] for g in W["g"]))
    r["e6_foco"] = float(1 - W["foco"].mean())
    dois = defaultdict(int)
    for w in o["workouts"]:
        for a in w["athleteIds"]:
            dois[(a, w["date"])] += 1
    sono_nulo = gw_nulo = gw_viol = 0
    for a in o["athletes"]:
        for e in a["wellness"]:
            sono_nulo += e["sleepHours"] is None
            gw_nulo += e.get("gymWhen") is None
            gw_viol += e.get("gymWhen") is not None and dois[(a["id"], e["date"])] >= 2
    r["e6_w"] = (sono_nulo, gw_nulo, gw_viol)
    return r


def _med(x):
    return float(np.median(x)) if len(x) else float("nan")


def avaliar(R: list[dict]) -> list[tuple[str, bool, str]]:
    L: list[tuple[str, bool, str]] = []
    F = g7.FAIXAS
    inn = lambda x, a, b: a <= x <= b

    def faixa_med(pairs):
        by = defaultdict(list)
        for f, x in pairs:
            by[f].append(x)
        return {f: _med(by[f]) for f in F}, by

    m, _ = faixa_med([p for r in R for p in r["wk_counts"]])
    alvo = {"11-12": (5, 6), "13": (6, 7), "14-15": (7, 8), "elite": (8, 11)}
    L.append(("R1", all(inn(m[f], *alvo[f]) for f in F), " ".join(f"{f}={m[f]:.1f}" for f in F)))

    m, by = faixa_med([p for r in R for p in r["gk"]])
    alvo = {"11-12": (20, 25), "13": (25, 30), "14-15": (30, 35), "elite": (45, 60)}
    sp = {f: (np.percentile(by[f], 90) - np.percentile(by[f], 10)) / m[f] for f in F}
    L.append(("R2", all(inn(m[f], *alvo[f]) and sp[f] >= .15 for f in F),
              " ".join(f"{f}={m[f]:.1f}km (p90-p10={100 * sp[f]:.0f}%)" for f in F)))

    apl = np.sum([r["a_pl"] for r in R], 0)
    opc = np.sum([r["outfev_pc"] for r in R], 0)
    nat = np.mean([inn(r["natal"], 7, 14) for r in R])
    pas = np.mean([inn(r["pascoa"], 5, 9) for r in R])
    L.append(("R4", apl[0] == apl[1] and opc[0] / opc[1] >= .9 and nat >= .95 and pas >= .95,
              f"A mar/jul PL {apl[0]}/{apl[1]}; out-fev PC {100 * opc[0] / opc[1]:.1f}%; "
              f"Natal 7-14 d {100 * nat:.1f}% (mediana {_med([r['natal'] for r in R]):.0f} d); "
              f"Páscoa 5-9 d {100 * pas:.1f}% (mediana {_med([r['pascoa'] for r in R]):.0f} d)"))

    r5 = [x for r in R for x in r["r5"]]
    dj = _med([g for t, e, g in r5 if t == "dono" and not e])
    de = _med([g for t, e, g in r5 if t == "dono" and e])
    on = _med([g for t, e, g in r5 if t in ("oposto", "nulo")])
    L.append(("R5", inn(dj, 1.0, 2.5) and inn(de, 1.5, 3.0) and inn(on, -1.5, .5),
              f"owner-like jovens {dj:.2f}% elite {de:.2f}%; opostos+nulos {on:.2f}% (n={len(r5)})"))

    m, _ = faixa_med([p for r in R for p in r["forma"]])
    ok = m["11-12"] > m["13"] > m["14-15"] and all(inn(m[f], 2, 13) for f in F[:3]) and inn(m["elite"], .3, 1.2)
    L.append(("R6", ok, " ".join(f"{f}={m[f]:.2f}%" for f in F)))

    sd = {k: np.sqrt(sum(r["r7"][k][0] for r in R) / max(1, sum(r["r7"][k][1] for r in R))) for k in ("elite", "jovens")}
    L.append(("R7", inn(sd["elite"], .7, 1.0) and sd["jovens"] > sd["elite"], f"elite {sd['elite']:.2f}% jovens {sd['jovens']:.2f}%"))

    cv = _med(np.concatenate([r["cv"] for r in R]))
    L.append(("R8", inn(cv, 1, 3), f"mediana {cv:.2f}%"))

    vs = np.sum([r["vies"] for r in R], 0)
    cc = np.sum([r["cc10"] for r in R], 0)
    L.append(("R9", inn(vs[0] / vs[1], -.3, 0) and cc[0] / cc[1] >= .3, f"viés {vs[0] / vs[1]:.3f} s; cc múltiplo de 10 em ≥200 m {100 * cc[0] / cc[1]:.1f}%"))

    fe = [x for r in R for x in r["fato_ef"]]
    fj = sum(r["fato_jovem"] for r in R)
    L.append(("R10", fj == 0 and inn(min(fe), 1, 3) and inn(max(fe), 1, 3), f"provas com fato < 15 anos: {fj}; efeito {min(fe):.2f}–{max(fe):.2f}%"))

    lv = {d: [r for r in R if r["celula"]["densidade"] == d] for d in ("alta", "baixa")}
    s = {d: (_med([r["r11a"] for r in lv[d]]), 100 * _med([r["r11b"] for r in lv[d]]), _med([r["r11c"] for r in lv[d]])) for d in lv}
    ok = (inn(s["alta"][0], 8, 30) and inn(s["alta"][1], 50, 100) and inn(s["baixa"][0], 3, 15)
          and inn(s["baixa"][1], 10, 70) and s["alta"][2] > s["baixa"][2])
    L.append(("R11", ok, " ".join(f"{d}: (a) {s[d][0]:.1f} (b) {s[d][1]:.0f}% (c) {s[d][2]:.0f}" for d in s)))

    D = np.array([x for r in R for x in r["d"]], float).mean(0) * 100
    for nome, x, a, b in (("D1", D[0], 42, 62), ("D2", D[1], 30, 50), ("D3", D[2], 15, 25), ("D4", D[3], 50, 70)):
        L.append((nome, inn(x, a, b), f"{x:.1f}%"))

    n1 = np.array([r["n1"] for r in R]) * 100
    fil = np.array([r["celula"]["filosofia"] for r in R])
    alvo = {"polarizada": (15, 32), "limiar": (30, 55), "piramidal": (25, 47), "alta": (60, 100)}
    mf = {f: _med(n1[fil == f]) for f in alvo}
    ok = inn(n1.min(), 12, 100) and n1.max() <= 100 and all(inn(mf[f], *alvo[f]) for f in alvo) and n1.min() <= 25 and n1.max() >= 80
    L.append(("N1", ok, f"min {n1.min():.0f}% max {n1.max():.0f}%; " + " ".join(f"{f}={mf[f]:.0f}%" for f in alvo)))

    n2 = np.array([r["n2"] for r in R]) * 100
    p10, p50, p90 = np.nanpercentile(n2, [10, 50, 90])
    L.append(("N2", inn(p50, 5, 40) and p10 >= 1 and p90 <= 70 and p90 - p10 >= 10, f"p10 {p10:.1f}% mediana {p50:.1f}% p90 {p90:.1f}%"))

    nk = [p for r in R for p in r["nk"]]
    dentro = np.mean([inn(k, 10, 90) for _, k in nk])
    _, by = faixa_med(nk)
    rat = {f: np.percentile(by[f], 90) / np.percentile(by[f], 10) for f in F}
    tr = _med([x for r in R for x in r["tw_ratio"]])
    L.append(("N3", dentro >= .95 and all(rat[f] >= 1.25 for f in F) and inn(tr, .35, .80),
              f"grupos em [10;90] km {100 * dentro:.1f}%; p90/p10 " + " ".join(f"{f}={rat[f]:.2f}" for f in F) + f"; taper {tr:.2f}"))

    gs = [x for r in R for x in r["gsize"]]
    L.append(("E1", all(1 <= r["ng"] <= 6 for r in R) and min(gs) >= 4 and max(gs) <= 30,
              f"grupos/clube {min(r['ng'] for r in R)}–{max(r['ng'] for r in R)}; atletas/grupo {min(gs)}–{max(gs)}"))

    wc = np.array([c for r in R for _, c in r["wk_counts"]])
    wb = np.array([b for r in R for b in r["wk_bid"]])
    e2 = np.mean((wc >= 4) & (wc <= 12) & (wb <= 5))
    L.append(("E2", e2 >= .95, f"{100 * e2:.1f}% das grupo-semanas normais"))

    e3 = _med([r["e3"] for r in R]) * 100
    L.append(("E3", e3 >= 50, f"mediana {e3:.0f}%"))

    ty = np.sum([r["typo"] for r in R], 0)
    tc = np.mean([inn(100 * r["typo"][0] / max(1, r["typo"][1]), .1, 1.5) for r in R])
    L.append(("E4", inn(100 * ty[0] / ty[1], .3, 1.0) and tc >= .9, f"agregada {100 * ty[0] / ty[1]:.2f}%; clubes em [0,1;1,5] {100 * tc:.0f}%"))

    e5 = _med([r["e5"] for r in R]) * 100
    L.append(("E5", inn(e5, 75, 95), f"mediana {e5:.1f}%"))

    fo = _med([r["e6_foco"] for r in R]) * 100
    w = np.sum([r["e6_w"] for r in R], 0)
    L.append(("E6", inn(fo, 10, 50) and w[0] > 0 and w[1] > 0 and w[2] == 0,
              f"focus em falta {fo:.1f}%; sleepHours nulo {w[0]}; gymWhen nulo {w[1]}; gymWhen em dia de dois workouts {w[2]}"))

    n = len(R)
    mix = {k: pd.Series([r["celula"][k] for r in R]).value_counts(normalize=True) for k in ("filosofia", "tamanho", "densidade")}
    ok = (all(mix["filosofia"].get(f, 0) >= .1 for f in g7.FILOSOFIAS) and all(mix["tamanho"].get(t, 0) >= .1 for t in g7.TAMANHOS)
          and all(mix["densidade"].get(d, 0) >= .25 for d in g7.DENSIDADES))
    L.append(("E7", ok, "; ".join(" ".join(f"{k2}={100 * v:.0f}%" for k2, v in mix[k].items()) for k in mix) + f" (n={n})"))
    return L


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--obs", required=True, type=Path)
    ap.add_argument("--selado", type=Path, default=SELADO)
    ap.add_argument("--relatorio", type=Path, default=REPO / "docs" / "ml" / "gerador-7-realismo.txt")
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    a = ap.parse_args(argv)
    if a.obs.name != "tune7":
        ap.error("a bateria corre só em tune7")
    cells = pd.read_csv(a.obs / "cells.csv")
    seeds = sorted(int(s) for s in cells["seed"])
    if set(seeds) - set(SEED_SETS["tune7"]):
        ap.error("sementes fora de tune7")
    jobs = [(str(a.obs / f"{s}.json"), str(a.selado / "verdade" / "tune7" / f"{s}.json")) for s in seeds]
    with Pool(a.jobs) as pool:
        R = pool.map(clube, jobs, chunksize=2)
    linhas = avaliar(R)
    linhas = [(n, bool(ok), s) for n, ok, s in linhas]
    ap_n = sum(ok for _, ok, _ in linhas)
    shas = {f: sha(AQUI / f) for f in ("gerador7.py", "gerar7.py", "bateria7.py")}
    txt = [f"Bateria de realismo do gerador {g7.VERSAO} (tune7, {len(R)} clubes, sementes {seeds[0]}-{seeds[-1]})",
           "Critérios: docs/ml/gerador-7.md §4 (24 linhas; R3 não se aplica).", ""]
    txt += [f"{n:4s} {'PASSA' if ok else 'FALHA'}  {s}" for n, ok, s in linhas]
    txt += ["", f"Resultado: {ap_n}/{len(linhas)} linhas aprovadas — {'PASSA' if ap_n == len(linhas) else 'FALHA'}", ""]
    txt += [f"sha256 {v}  {k}" for k, v in shas.items()]
    a.relatorio.write_text("\n".join(txt) + "\n", encoding="utf-8", newline="\n")
    print("\n".join(txt))
    # cada corrida fica no registo, sem exceção
    save = a.relatorio.resolve().relative_to(REPO).as_posix() if a.relatorio.resolve().is_relative_to(REPO) else a.relatorio.name
    rec = runlog.record(seed_set="tune7", seeds=seeds, save=save, generator_sha=shas["gerador7.py"], generator=g7.VERSAO,
                        prefix="g7", kind="bateria", status="passou" if ap_n == len(linhas) else "falhou",
                        aprovados=ap_n, total=len(linhas), falhas=[n for n, ok, _ in linhas if not ok])
    runlog.append(rec)
    return 0 if ap_n == len(linhas) else 1


if __name__ == "__main__":
    sys.exit(main())
