"""H1 pré-registada (docs/ml/experiments.md §4.4, §4.5, §4.5.1, §4.5.3): v1.0.1 vs "devia fazer", média móvel k = 5 e
ridge. Decide no horizonte dia, nas 4 células; (e) PIT e (f) cobertura do v1 só relatados (§4.5.1, ronda 4)."""
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats as sps

from . import data
from .baselines import DeviaFazer, MovingAverage, Ridge
from .causality import check_causality
from .fallback import with_fallback
from .metrics import TAUS, by_group, coverage, crps_from_quantiles, pit, pit_ks_p, reliability_table
from .stats import cluster_bootstrap_bca, dm_hln, holm, week_index

CELLS = ("arranque", "esparso", "tipico", "denso")
BASELINES = ("devia_fazer", "media_movel_5", "ridge")
V1 = "v1.0.1"
DECIDE_H, HORIZONS = "dia", ("próxima rep", "dia")
GAIN, ALPHA, MIN_CELLS = 0.05, 0.05, 3
# Ridge α: grelha {0,01; 0,1; 1; 10; 100; 1000} só em 7001–7005 (`python -m aquastats_ml.tune_ridge`); vence α = 100,
# MAPE dia 15,165 % (save `v2tune-ridge-100`, runs.jsonl 2026-11-10T01:05:40.944Z; 10 → 15,451 %, 1000 → 19,668 %).
RIDGE_ALPHA = 100.0


def baselines() -> list:
    return [DeviaFazer(), MovingAverage(5), Ridge(RIDGE_ALPHA)]


def v1_pred(pred: pd.DataFrame, df: pd.DataFrame, horizon: str, name: str = V1) -> pd.DataFrame:
    """Previsões exportadas (`name`: v1 ou ablação) alinhadas com `df`; quantis da t (q_τ = mean + sd · t_df⁻¹(τ)),
    sd/df guardados para o PIT; df vazio (sem caudas t) = normal."""
    v = pred[(pred["preditor"] == name) & (pred["horizonte"] == horizon)].set_index("rep").reindex(df["id"])
    v.index = df.index
    out = v[["mean", "lo", "hi", "sd", "df"]].astype(float)
    out["df"] = out["df"].fillna(np.inf)  # df vazio = sem caudas t (ex.: "v1 sem E6"): normal, t com df = ∞
    for c, t in zip(("q10", "q50", "q90"), TAUS):
        out[c] = out["mean"] + out["sd"] * sps.t.ppf(t, out["df"])
    return out


def frame(export_dir: Path, seeds: list[int], leak_check: bool = True, models: list | None = None,
          exported: tuple[str, ...] = (V1,)) -> tuple[pd.DataFrame, dict]:
    """Uma linha por (célula, semente, rep, modelo, horizonte), já com a cadeia de fallback; e as violações de fuga
    dos modelos Python (`models`, por omissão as baselines; causality.py) por (célula, semente, modelo, horizonte).
    `exported`: preditores lidos da exportação (v1 e ablações)."""
    manifest = data.validate(export_dir, seeds)
    models = baselines() if models is None else models
    rows, leaks = [], {}
    for c in manifest["cells"]:
        for s in seeds:
            df = pd.read_csv(export_dir / f"{c}_{s}_reps.csv").fillna({"sexo": "?", "escalão": "?"})  # groupby largaria NaN
            pred = pd.read_csv(export_dir / f"{c}_{s}_pred.csv")
            for h in HORIZONS:
                preds = {**{e: v1_pred(pred, df, h, e) for e in exported}, **{m.name: m.fit_predict(df, h) for m in models}}
                for name, p in preds.items():
                    out = with_fallback(p, df, h).rename(columns={"df": "tdf"})
                    rows.append(pd.concat([df.loc[out.index, ["id", "data", "atleta", "sexo", "escalão", "timeS"]], out], axis=1)
                                .assign(model=name, horizon=h, cell=c, seed=s))
                if leak_check:
                    for m in models:
                        leaks[f"{c}|{s}|{m.name}|{h}"] = len(check_causality(m, df, h))
    return pd.concat(rows, ignore_index=True), {"manifest": manifest, "leaks": leaks}


def v1_leaks(manifest: dict, cells, seeds) -> int | None:
    """Violações do `checkCausality` (TS) do v1 registadas pelo exportador; None se faltar alguma célula × semente × horizonte."""
    got = {(r["cell"], r["seed"], r["horizonte"]): r["violations"] for r in manifest.get("causality", []) if r.get("preditor") == V1}
    need = [(c, s, h) for c in cells for s in seeds for h in HORIZONS]
    return None if any(k not in got for k in need) else int(sum(got[k] for k in need))


def pair(f: pd.DataFrame, b: str, horizon: str, a: str = V1) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Reps do par (a = modelo em teste, b = referência) num horizonte, lado a lado (colunas de b com sufixo `_b`); e
    a contagem de fallback vazio por célula (§4.5)."""
    key = ["cell", "seed", "id"]
    h = f[f["horizon"] == horizon]
    j = h[h["model"] == a].set_index(key).join(h[h["model"] == b].set_index(key)[["mean", "q10", "q50", "q90", "link"]].add_suffix("_b"))
    e1, e2 = j["link"] == -1, j["link_b"] == -1
    empty = pd.DataFrame({a: e1, b: e2, "removidas": e1 | e2}).groupby(level="cell").sum().astype(int)
    kept = j[~(e1 | e2)].reset_index()
    y = kept["timeS"].to_numpy(float)
    kept["ape"] = (kept["mean"] - y).abs() / y * 100
    kept["ape_b"] = (kept["mean_b"] - y).abs() / y * 100
    kept["crps"] = crps_from_quantiles(y, kept["q10"], kept["q50"], kept["q90"]) / y * 100
    kept["crps_b"] = crps_from_quantiles(y, kept["q10_b"], kept["q50_b"], kept["q90_b"]) / y * 100
    kept["cluster"] = kept["seed"].astype(str) + "|" + kept["atleta"]  # atleta dentro da semente (§4.5.3)
    return kept, empty


def model_pit(g: pd.DataFrame, kind: str | None) -> np.ndarray | None:
    """PIT do modelo em teste, só onde deu a sua própria distribuição (elo 0). `t`: v1 e ablações (sd, df exportados);
    `lognormal`: MixedLM/bambi, normal no log-ritmo com sd = (log q90 − log q50) / z₀,₉; None: só quantis (LightGBM)."""
    if kind is None:
        return None
    if kind == "t":
        own = g[(g["link"] == 0) & g["sd"].notna()]
        return pit(own["timeS"].to_numpy(float), own["mean"].to_numpy(), own["sd"].to_numpy(), own["tdf"].to_numpy())
    own = g[(g["link"] == 0) & g["q90"].notna()]
    mid = np.log(own["q50"].to_numpy(float))
    return sps.norm.cdf((np.log(own["timeS"].to_numpy(float)) - mid) / ((np.log(own["q90"].to_numpy(float)) - mid) / sps.norm.ppf(0.9)))


def evaluate(f: pd.DataFrame, refs: tuple[str, ...] = BASELINES, test: str = V1, pit_kind: str | None = "t") -> dict:
    """Cada par (test, ref): ΔMAPE/ΔCRPS = test − ref por célula com IC BCa, DM-HLN, PIT e cobertura do modelo em teste."""
    out = {}
    for b in refs:
        k, empty = pair(f, b, DECIDE_H, test)
        cells, pit_p, rel = {}, {}, {}
        for c, g in k.groupby("cell"):
            m, lo, hi = cluster_bootstrap_bca(g["ape"] - g["ape_b"], g["cluster"])
            cm, clo, chi = cluster_bootstrap_bca(g["crps"] - g["crps_b"], g["cluster"])
            cells[c] = {"n": len(g), "clusters": int(g["cluster"].nunique()), "mapeTeste": float(g["ape"].mean()),
                        "mapeRef": float(g["ape_b"].mean()), "dmape": m, "lo": lo, "hi": hi,
                        "dcrps": cm, "dcrps_lo": clo, "dcrps_hi": chi}
            u = model_pit(g, pit_kind)
            if u is not None:
                ks = pit_ks_p(u) if len(u) else float("nan")
                pit_p[c] = {"n": len(u), "ksP": ks, "ok": bool(ks > 0.01)}
                rel[c] = reliability_table(u, (0.5, 0.8, 0.95)).to_dict("records")
        stat, p = dm_hln(k["ape"] - k["ape_b"], week_index(k["data"]))
        cov = {}
        for h in HORIZONS:
            kh = k if h == DECIDE_H else pair(f, b, h, test)[0]
            cv = lambda s: coverage(s["timeS"], s["lo"], s["hi"])  # noqa: E731 lo/hi NaN (fallback) = não coberta
            g = by_group(kh, ["sexo", "escalão"], cv, min_n=1)
            cov[h] = {"global": cv(kh), "propria": cv(kh[kh["link"] == 0]) if (kh["link"] == 0).any() else float("nan"), "grupos": [{**r, "decide": r["n"] >= 200, "dentro": 0.77 <= r["value"] <= 0.83}
                                                   for r in g.to_dict("records")]}
        out[b] = {"cells": cells, "fallbackVazio": empty.to_dict("index"), "dm": {"stat": stat, "p": p, "weeks": len(np.unique(week_index(k["data"])))},
                  "pit": pit_p, "fiabilidade": rel, "cobertura": cov}
    return out


def superiority(cells: dict, dm: dict, ph: float) -> dict:
    """(a)+(b) nas mesmas ≥ 3/4 células, (c) DM-HLN com p ajustado `ph` e sinal a favor do modelo em teste, (d) ΔCRPS
    (§4.5, §4.5.3). Sem arredondar; célula em falta ou p NaN falham."""
    ab = [c for c in CELLS if c in cells and cells[c]["hi"] < 0 and cells[c]["dmape"] <= -GAIN]
    d = [c for c in CELLS if c in cells and cells[c]["dcrps_hi"] < GAIN]
    c_ok = bool(ph < ALPHA and dm["stat"] < 0)
    return {
        "ab": {"ok": len(ab) >= MIN_CELLS, "cells": ab,
               "reason": f"(a) IC hi < 0 e (b) ΔMAPE ≤ −{GAIN} pp em {len(ab)}/4 células ({', '.join(ab) or '—'}); exige ≥ {MIN_CELLS}"},
        "c": {"ok": c_ok, "pHolm": float(ph),
              "reason": f"(c) DM-HLN estat. {dm['stat']:.3f}, p Holm {ph:.4g}; exige p < {ALPHA} e estat. < 0"},
        "d": {"ok": len(d) >= MIN_CELLS, "cells": d,
              "reason": f"(d) IC hi de ΔCRPS < +{GAIN} pp em {len(d)}/4 células; exige ≥ {MIN_CELLS}"},
    }


def decide(pairs: dict, leak: int | None) -> dict:
    """Regra de superioridade (§4.5): por baseline, (a)+(b) nas mesmas ≥ 3/4 células, (c) DM-HLN com Holm sobre as 3
    baselines e sinal a favor do v1, (d) ΔCRPS; (g) fuga 0 (v1 e baselines; None = não verificada). Sem arredondar."""
    p_holm = holm([pairs[b]["dm"]["p"] for b in BASELINES])
    crit = {b: superiority(pairs[b]["cells"], pairs[b]["dm"], ph) for b, ph in zip(BASELINES, p_holm)}
    g = {"ok": leak == 0, "violations": leak,
         "reason": "(g) fuga não verificada (falta o registo do exportador)" if leak is None else f"(g) {leak} violações de fuga; exige 0"}
    fails = [f"{b}: {v['reason']}" for b in BASELINES for v in crit[b].values() if not v["ok"]] + ([] if g["ok"] else [g["reason"]])
    return {"decision": "aceite" if not fails else "rejeitada", "criteria": crit, "g": g, "reasons": fails}


def run(seeds: list[int], export_dir: Path) -> dict:
    f, extra = frame(export_dir, seeds)
    pairs = evaluate(f)
    leak_v1 = v1_leaks(extra["manifest"], extra["manifest"]["cells"], seeds)
    leak_base = int(sum(extra["leaks"].values()))
    leak = None if leak_v1 is None else leak_v1 + leak_base
    return {"cells": extra["manifest"]["cells"], "seeds": seeds, "ridgeAlpha": RIDGE_ALPHA, "pairs": pairs,
            "leak": {"v1": leak_v1, "baselines": leak_base, "baselinesDetail": extra["leaks"]},
            "decision": decide(pairs, leak)}


def markdown(res: dict, title: str, note: str = "") -> str:
    esc = lambda s: str(s).replace("|", "\\|")  # noqa: E731
    dec = res["decision"]
    L = [f"# {title}", "", note, f"Sementes: {res['seeds'][0]}–{res['seeds'][-1]} ({len(res['seeds'])}); células: {', '.join(res['cells'])}; "
         f"horizonte de decisão: dia; ridge α = {res['ridgeAlpha']}.", "", f"**Decisão H1: {dec['decision']}**", ""]
    L += [f"- {esc(r)}" for r in dec["reasons"]] or ["- todos os critérios cumpridos"]
    for b in BASELINES:
        p, c = res["pairs"][b], dec["criteria"][b]
        L += ["", f"## v1.0.1 vs {b}", "", "| célula | n | clusters | vazias (removidas) | MAPE v1 | MAPE base | ΔMAPE [IC 95 % BCa] | (a)+(b) | ΔCRPS [IC] | (d) | PIT KS p (e, relatado) |",
              "|---|---|---|---|---|---|---|---|---|---|---|"]
        for cell, x in p["cells"].items():
            emp = p["fallbackVazio"].get(cell, {}).get("removidas", 0)
            L.append(f"| {cell} | {x['n']} | {x['clusters']} | {emp} | {x['mapeTeste']:.3f} | {x['mapeRef']:.3f} | {x['dmape']:+.3f} [{x['lo']:+.3f}; {x['hi']:+.3f}] | "
                     f"{'sim' if cell in c['ab']['cells'] else 'não'} | {x['dcrps']:+.3f} [{x['dcrps_lo']:+.3f}; {x['dcrps_hi']:+.3f}] | "
                     f"{'sim' if cell in c['d']['cells'] else 'não'} | {p['pit'][cell]['ksP']:.3g} |")
        L += ["", f"- {esc(c['ab']['reason'])} → {'cumpre' if c['ab']['ok'] else 'falha'}",
              f"- {esc(c['c']['reason'])} (p cru {p['dm']['p']:.4g}, {p['dm']['weeks']} semanas) → {'cumpre' if c['c']['ok'] else 'falha'}",
              f"- {esc(c['d']['reason'])} → {'cumpre' if c['d']['ok'] else 'falha'}",
              "- (f) cobertura 80 % do v1 (relatada, não decide em H1 — §4.5.1 ronda 4): "
              + "; ".join(f"{h} global {v['global']:.3f}, grupos n ≥ 200 fora de [0,77; 0,83]: "
                          + (", ".join(f"{g['sexo']}×{g['escalão'] or '?'} {g['value']:.3f} (n={g['n']})" for g in v["grupos"] if g["decide"] and not g["dentro"]) or "nenhum")
                          for h, v in p["cobertura"].items())]
    lk = res["leak"]
    L += ["", "## (g) Fuga", "", f"- v1.0.1 (checkCausality TS, registado pelo exportador): {lk['v1'] if lk['v1'] is not None else 'não registado'}",
          f"- baselines (causality.py, horizontes rep e dia, todas as células × sementes): {lk['baselines']}", f"- {esc(dec['g']['reason'])} → {'cumpre' if dec['g']['ok'] else 'falha'}", ""]
    return "\n".join(L)
