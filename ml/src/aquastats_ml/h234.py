"""H2 (LightGBM + CQR), H3a (MixedLM), H3b (bambi) e H4 (ablações E2/E3/E6/E12) pré-registadas (docs/ml/experiments.md
§4.4, §4.5, §4.5.1, §4.5.4), todas contra o v1.0.1 no horizonte dia, nas 4 células. Reutiliza a maquinaria do H1
(frame, pair/evaluate, superioridade, fuga do v1); aqui só as regras próprias: não-inferioridade, ganho, H4, escolha do
candidato e paragem."""
from pathlib import Path

import numpy as np
import pandas as pd

from .h1 import CELLS, GAIN, MIN_CELLS, V1, evaluate, frame, superiority, v1_leaks
from .models.gbm import GbmCqr
from .models.mixed import Bambi, MixedLm
from .stats import holm

MODELS = {"H2": GbmCqr, "H3a": MixedLm, "H3b": Bambi}
LABEL = {"H2": "LightGBM + CQR", "H3a": "MixedLM", "H3b": "bambi"}
PIT_KIND = {"H2": None, "H3a": "lognormal", "H3b": "lognormal"}  # (e) não se aplica a modelos só de quantis
ABLATIONS = ("E2", "E3", "E6", "E12")
PACOTES = ("H1", "H2", "H3a", "H3b", *(f"H4-{e}" for e in ABLATIONS))  # ordem e orçamento (8) de §4.5
SIMPLER = ("H3a", "H3b", "H2")  # MixedLM < bambi < LightGBM
GAINS = ("ganho", "sai")  # H4: sair = ganho (modelo mais simples)
NOT_RUN = "não executável"  # §4.5.5: H3b não corre; conta como sem ganho, não gasta orçamento
ABORTED = "abortada"  # §4.5.6: pacote de dev abortado (OOM, crash) = sem ganho; gasta orçamento e a sequência continua
NI_MARGIN, PIT_P, COV_LO, COV_HI, COV_N, TIE = GAIN, 0.01, 0.77, 0.83, 200, 0.01
EPS = 1e-12  # só para a fronteira do empate: −0,30 vs −0,29 dá 0,010000000000000009 em vírgula flutuante


def h3_p_adj(p: float, other: float | None) -> float:
    """Holm na família {MixedLM, bambi}. Sem o p do outro (ainda não correu, ou não corre por paragem) usa-se 2p, o
    majorante do p de Holm qualquer que seja o outro: nunca dá um ganho que o Holm completo tiraria."""
    return float(min(1.0, 2 * p) if other is None else holm([p, other])[0])


def decide_model(res: dict, leak: int | None, p_adj: float, pit_applies: bool) -> dict:
    """H2/H3: "rejeitada" sem não-inferioridade (NI); "não pior" com NI; "ganho" com NI e superioridade.
    NI: limite superior do IC de ΔMAPE < +0,05 pp em ≥ 3/4 células, (d) ΔCRPS, (e) PIT KS p > 0,01 nas 4 células (só
    modelos com distribuição), (f) cobertura 80 % ∈ [0,77; 0,83] em cada grupo com n ≥ 200 nos horizontes rep e dia,
    (g) fuga 0. Ganho: + (a)+(b) nas mesmas ≥ 3/4 células e (c) DM-HLN p ajustado < 0,05 com sinal a favor."""
    cells = res["cells"]
    sup = superiority(cells, res["dm"], p_adj)
    ni = [c for c in CELLS if c in cells and cells[c]["hi"] < NI_MARGIN]
    crit = {"ni": {"ok": len(ni) >= MIN_CELLS, "cells": ni,
                   "reason": f"NI: IC hi de ΔMAPE < +{NI_MARGIN} pp em {len(ni)}/4 células ({', '.join(ni) or '—'}); exige ≥ {MIN_CELLS}"},
            "d": sup["d"]}
    if pit_applies:
        e = [c for c in CELLS if c in res["pit"] and res["pit"][c]["ksP"] > PIT_P]
        crit["e"] = {"ok": len(e) == len(CELLS), "cells": e, "reason": f"(e) PIT KS p > {PIT_P} em {len(e)}/4 células; exige as 4"}
    else:
        crit["e"] = {"ok": True, "cells": [], "reason": "(e) não se aplica (só quantis): julgado pela cobertura (f)"}
    bad, empty = [], []
    for h, v in res["cobertura"].items():
        dec = [g for g in v["grupos"] if g["n"] >= COV_N]
        empty += [] if dec else [h]
        bad += [f"{h} {g['sexo']}×{g['escalão']} {g['value']:.3f} (n={g['n']})" for g in dec if not COV_LO <= g["value"] <= COV_HI]
    crit["f"] = {"ok": not bad and not empty, "fora": bad,
                 "reason": f"(f) cobertura 80 % fora de [{COV_LO}; {COV_HI}]: {', '.join(bad) or 'nenhum grupo'}"
                           + (f"; sem grupos com n ≥ {COV_N} em {', '.join(empty)}" if empty else "")}
    crit["g"] = {"ok": leak == 0, "violations": leak,
                 "reason": "(g) fuga não verificada" if leak is None else f"(g) {leak} violações de fuga; exige 0"}
    crit["ab"], crit["c"] = sup["ab"], sup["c"]
    ni_ok = all(crit[k]["ok"] for k in ("ni", "d", "e", "f", "g"))
    gain = ni_ok and crit["ab"]["ok"] and crit["c"]["ok"]
    m = [cells[c]["dmape"] for c in CELLS if c in cells]
    return {"outcome": "ganho" if gain else "não pior" if ni_ok else "rejeitada", "ni": ni_ok, "gain": gain,
            "meanDmape": float(np.mean(m)) if len(m) == len(CELLS) else float("nan"), "criteria": crit,
            "reasons": [v["reason"] for v in crit.values() if not v["ok"]]}


def decide_h4(cells: dict) -> dict:
    """ΔMAPE = MAPE(v1 sem o componente) − MAPE(v1): fica só se a estimativa pontual for ≥ +0,05 pp em ≥ 3/4 células;
    senão sai (= ganho). IC, DM-HLN e Holm só relatados. Célula em falta não conta para ficar."""
    worse = [c for c in CELLS if c in cells and cells[c]["dmape"] >= GAIN]
    return {"outcome": "fica" if len(worse) >= MIN_CELLS else "sai", "cells": worse,
            "reason": f"ΔMAPE ≥ +{GAIN} pp em {len(worse)}/4 células ({', '.join(worse) or '—'}); fica com ≥ {MIN_CELLS}"}


def choose_candidate(results: dict) -> dict:
    """Escolha determinística (§4.5): entre H2/H3a/H3b com ganho, M* = menor média de ΔMAPE nas 4 células; empatados
    com M* (|Δ| ≤ 0,01 pp) → o mais simples (MixedLM < bambi < LightGBM). Sem ganho em H2/H3: v1 sem todos os
    componentes que saíram no H4. Sem nada: sem candidato."""
    gains = {k: results[k] for k in SIMPLER if k in results and results[k]["outcome"] == "ganho"}
    bad = {k: "meanDmape NaN (célula em falta): inelegível" for k, v in gains.items() if not np.isfinite(v["meanDmape"])}
    gains = {k: v for k, v in gains.items() if k not in bad}
    extra = {"ineligible": bad} if bad else {}
    if gains:
        best = min(v["meanDmape"] for v in gains.values())
        tied = [k for k in SIMPLER if k in gains and abs(gains[k]["meanDmape"] - best) <= TIE + EPS]
        return {"candidate": tied[0], "from": tied[0], "tied": tied, **extra}
    out = results.get("H4", {}).get("saem", [])
    return {"candidate": f"v1 sem {', '.join(out)}" if out else None, "from": "H4" if out else None, "removed": out, **extra}


def stop_reason(history: list[tuple[str, str]]) -> str | None:
    """Regra de paragem (§4.5) sobre os pacotes já corridos, por ordem: H1 falhada (ou sem resultado), 8 pacotes
    gastos, ou 2 pacotes seguidos sem ganho a partir de H2. None = pode correr o pacote seguinte."""
    if dict(history).get("H1") != "aceite":
        return "H1 falhou ou não tem resultado: parar, sem confirmação"
    if sum(o != NOT_RUN for _, o in history) >= len(PACOTES):
        return f"orçamento de {len(PACOTES)} pacotes gasto"
    run = 0
    for p, o in history:
        if p != "H1":
            run = 0 if o in GAINS else run + 1
            if run >= 2:
                return "2 pacotes seguidos sem ganho"
    return None


def history_from_runs(rows: list[dict], seed_set: str) -> list[tuple[str, str]]:
    """Pacotes corridos num conjunto de sementes (última linha `ok` de cada experiência), pela ordem de PACOTES. H1/H2/
    H3 com linhas (pré-registo ou `aborted`) mas sem `ok` = abortada (§4.5.6): o SO mata por OOM sem linha `aborted`."""
    last, seen = {}, set()
    for r in rows:
        if r.get("seedSet") == "v2" + seed_set and r.get("experiment") in (*MODELS, "H1", "H4"):
            seen.add(r["experiment"])
            if r.get("status") == "ok":
                last[r["experiment"]] = r
    got = {e: ABORTED for e in seen - set(last) if e != "H4"}  # H4 é o último: nada depende de o marcar
    for exp, r in last.items():
        if exp == "H4":
            got |= {p: o for p, o in r.get("pacotes", []) if o != "não corre"}
        else:
            got[exp] = r["decision"]
    if "H3a" in got:
        got.setdefault("H3b", NOT_RUN)  # §4.5.5
    return [(p, got[p]) for p in PACOTES if p in got]


def run_model(experiment: str, seeds: list[int], export_dir: Path, other_p: float | None = None) -> dict:
    """H2/H3a/H3b: o modelo Python com a cadeia de fallback vs o v1 exportado; fuga do candidato (causality.py, rep e
    dia, todas as células × sementes) + a do v1 registada pelo exportador."""
    model = MODELS[experiment]()
    f, extra = frame(export_dir, seeds, models=[model])
    res = evaluate(f, refs=(V1,), test=model.name, pit_kind=PIT_KIND[experiment])[V1]
    cells = extra["manifest"]["cells"]
    leak_v1, leak_m = v1_leaks(extra["manifest"], cells, seeds), int(sum(extra["leaks"].values()))
    leak = None if leak_v1 is None else leak_v1 + leak_m
    p_adj = h3_p_adj(res["dm"]["p"], other_p) if experiment in ("H3a", "H3b") else res["dm"]["p"]
    fits = {k: getattr(model, k) for k in ("n_fits", "n_failed", "n_convergence_warnings") if hasattr(model, k)}
    return {"experiment": experiment, "model": model.name, "cells": cells, "seeds": seeds, "comparison": res,
            "pAdj": p_adj, "otherP": other_p, "fits": fits,
            "leak": {"v1": leak_v1, "candidato": leak_m, "detail": extra["leaks"]},
            "decision": decide_model(res, leak, p_adj, PIT_KIND[experiment] is not None)}


def run_h4(seeds: list[int], export_dir: Path, history: list[tuple[str, str]], enforce_stop: bool) -> dict:
    """As 4 ablações por ordem, cada uma um pacote. Com `enforce_stop` (desenvolvimento), uma ablação a seguir à
    paragem não é avaliada ("não corre"); no ensaio avaliam-se todas e anota-se onde pararia."""
    base, extra = frame(export_dir, seeds, models=[])
    abl, pac, hist = {}, [], list(history)
    for e in ABLATIONS:
        name, stop = f"v1 sem {e}", stop_reason(hist)
        if stop and enforce_stop:
            pac.append([f"H4-{e}", "não corre"])
            abl[e] = {"paragem": stop}
            continue
        f = pd.concat([base, frame(export_dir, seeds, models=[], exported=(name,))[0]], ignore_index=True)
        res = evaluate(f, refs=(V1,), test=name, pit_kind="t")[V1]
        d = decide_h4(res["cells"])
        abl[e] = {"comparison": res, "decision": d, "paragemEnsaio": stop}
        pac.append([f"H4-{e}", d["outcome"]])
        hist.append((f"H4-{e}", d["outcome"]))
    ran = [e for e in ABLATIONS if "comparison" in abl[e]]
    ph = holm([abl[e]["comparison"]["dm"]["p"] for e in ran]) if ran else []
    for e, p in zip(ran, ph):
        abl[e]["pHolm"] = float(p)
    saem = [e for e in ran if abl[e]["decision"]["outcome"] == "sai"]
    return {"experiment": "H4", "cells": extra["manifest"]["cells"], "seeds": seeds, "ablations": abl, "pacotes": pac,
            "saem": saem, "decision": {"outcome": f"saem: {', '.join(saem) or 'nenhum'}", "saem": saem}}


def _table(res: dict, ok_cells: dict[str, list[str]]) -> list[str]:
    L = ["| célula | n | clusters | MAPE teste | MAPE v1 | ΔMAPE [IC 95 % BCa] | " + " | ".join(ok_cells) + " | ΔCRPS [IC] | PIT KS p |",
         "|---|---|---|---|---|---|" + "---|" * len(ok_cells) + "---|---|"]
    for c, x in res["cells"].items():
        pit_p = res["pit"].get(c, {}).get("ksP")
        L.append(f"| {c} | {x['n']} | {x['clusters']} | {x['mapeTeste']:.3f} | {x['mapeRef']:.3f} | {x['dmape']:+.3f} [{x['lo']:+.3f}; {x['hi']:+.3f}] | "
                 + " | ".join("sim" if c in v else "não" for v in ok_cells.values())
                 + f" | {x['dcrps']:+.3f} [{x['dcrps_lo']:+.3f}; {x['dcrps_hi']:+.3f}] | {'—' if pit_p is None else f'{pit_p:.3g}'} |")
    return L


def markdown(res: dict, title: str, note: str = "") -> str:
    esc = lambda s: str(s).replace("|", "\\|")  # noqa: E731
    L = [f"# {title}", "", note, f"Sementes: {res['seeds'][0]}–{res['seeds'][-1]} ({len(res['seeds'])}); células: {', '.join(res['cells'])}; "
         "horizonte de decisão: dia; ΔX = X(modelo em teste) − X(v1.0.1), em pp.", ""]
    if res["experiment"] == "H4":
        L += [f"**Decisão H4: {res['decision']['outcome']}** (saem do candidato v2 só se nenhum de H2/H3 tiver ganho)", "",
              "| pacote | resultado |", "|---|---|", *(f"| {p} | {o} |" for p, o in res["pacotes"])]
        for e, a in res["ablations"].items():
            L += ["", f"## v1 sem {e}", ""]
            if "comparison" not in a:
                L.append(f"Não corre: {esc(a['paragem'])}.")
                continue
            r, d = a["comparison"], a["decision"]
            L += _table(r, {"≥ +0,05": d["cells"]}) + ["", f"- {esc(d['reason'])} → **{d['outcome']}**",
                  f"- DM-HLN (relatado) estat. {r['dm']['stat']:.3f}, p {r['dm']['p']:.4g}, p Holm das ablações {a['pHolm']:.4g}, {r['dm']['weeks']} semanas"]
            if a.get("paragemEnsaio"):
                L.append(f"- ensaio: em desenvolvimento não correria ({esc(a['paragemEnsaio'])})")
        return "\n".join(L) + "\n"
    dec, r, crit = res["decision"], res["comparison"], res["decision"]["criteria"]
    L += [f"**Decisão {res['experiment']} ({LABEL[res['experiment']]}): {dec['outcome']}** (média de ΔMAPE nas 4 células {dec['meanDmape']:+.3f} pp)", ""]
    L += [f"- {esc(x)}" for x in dec["reasons"]] or ["- todos os critérios cumpridos"]
    L += ["", *_table(r, {"NI": crit["ni"]["cells"], "(a)+(b)": crit["ab"]["cells"], "(d)": crit["d"]["cells"]}), ""]
    L += [f"- {esc(crit[k]['reason'])} → {'cumpre' if crit[k]['ok'] else 'falha'}" for k in ("ni", "d", "e", "f", "g", "ab")]
    L += [f"- {esc(crit['c']['reason'])} (p cru {r['dm']['p']:.4g}; p do outro H3 {res['otherP'] if res['otherP'] is not None else 'sem resultado: 2p'}; "
          f"{r['dm']['weeks']} semanas) → {'cumpre' if crit['c']['ok'] else 'falha'}"]
    L += ["- cobertura 80 % do modelo em teste: " + "; ".join(f"{h} global {v['global']:.3f} (só reps do próprio modelo {v['propria']:.3f})" for h, v in r["cobertura"].items())]
    L += ["- fallback vazio removido por célula: " + ", ".join(f"{c} {v['removidas']}" for c, v in r["fallbackVazio"].items())]
    L += [f"- ajustes do modelo (incluem os do teste de fuga): {res['fits'] or '—'}",
          f"- fuga: v1 {res['leak']['v1']}, candidato {res['leak']['candidato']}", ""]
    return "\n".join(L)
