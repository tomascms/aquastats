"""Diagnóstico pós-resultado da avaliação selada do explorador (informativo; o veredicto de runs.jsonl l.97 não muda).

Pergunta: o 0/4 nos efeitos plantáveis vem de um defeito de ligação (nomes, formato, tipos, âmbito) entre o módulo do
plantador e o explorador, ou de fraqueza do explorador? Só lê dados já escritos:
- `.local/ml/g6-selado/` (plantado) e a cache `explorador/` da avaliação (resíduos e catálogo por rep plausível);
- `.local/ml/g6/` (as mesmas sementes dev5 sem efeitos).
Não corre o explorador nem a avaliação e não gera dados com os efeitos selados: `verdade_selada` só regenera, sem
efeitos, os atletas do pós-pausa, como na avaliação.

Por efeito: (1) plantável; (2) o que `verdade_selada` emite, se a variável é testada e se um achado perfeito passa no
`corresponde()`; (3) multiplicador realizado g6-selado / g6 nas reps afetadas e 1 fora; (4) teto de Jaccard nas
interações (âmbito equipa) e sinal por atleta nos resíduos.

De ml/:
  .venv/Scripts/python.exe scripts/diag_selado.py                         # calcula e grava .local/ml/g6-selado/diagnostico.json
  .venv/Scripts/python.exe scripts/diag_selado.py --registar "<conclusão>"  # 1 linha em runs.jsonl a partir desse JSON
"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from aquastats_ml import explorer as ex
from aquastats_ml import explorer_eval as ev
from aquastats_ml import gerador6, v3_eval
from aquastats_ml.seeds import SEED_SETS
from aquastats_ml.v3_model import _log

ROOT = Path(__file__).resolve().parents[2]
SEL, BASE = ROOT / ".local" / "ml" / "g6-selado", ROOT / ".local" / "ml" / "g6"
CACHE, OUT = SEL / "explorador", SEL / "diagnostico.json"
MOD, JSON = ev.SELADO / "plantar_selado.py", ev.SELADO / "efeitos-escondidos.json"
RUNS = ROOT / "docs" / "ml" / "runs.jsonl"
KIND = "explorador-diagnostico-pos-selado"


def _contraste(r, a, s, x) -> dict:
    """Por atleta: média(r | x) − média(r | ~x) e t com variância robusta por sessão (sanduíche)."""
    out = {}
    for at in np.unique(a):
        i = a == at
        ri, si, xi = r[i], s[i], x[i]
        n1, n0 = xi.sum(), (~xi).sum()
        if n1 < 2 or n0 < 2:
            continue
        m1, m0 = ri[xi].mean(), ri[~xi].mean()
        sg = pd.Series(np.where(xi, (ri - m1) / n1, -(ri - m0) / n0)).groupby(si).sum().to_numpy()
        var = len(sg) / max(len(sg) - 1, 1) * (sg ** 2).sum()
        out[int(at)] = (m1 - m0, (m1 - m0) / np.sqrt(var) if var > 0 else np.nan)
    return out


def _niveis(v, vals):
    return [ex.BINARIAS[v]] if v in ex.BINARIAS else sorted(pd.unique(vals[pd.notna(vals)]))


def _teto_interacao(cc, atl, var, es, tam) -> dict:
    """Melhor par de níveis: D = atletas com as 4 células >= MIN_REPS (o `atletas` de um achado de equipa)."""
    va, vb = var.split("×")
    A, B = cc[va].to_numpy(object), cc[vb].to_numpy(object)
    ok = pd.notna(A) & pd.notna(B)
    a, A, B = atl[ok], A[ok], B[ok]
    best = {"jaccard": 0.0, "nD": 0, "nivel": None, "corresponde": False}
    for la in _niveis(va, A):
        for lb in _niveis(vb, B):
            n = pd.crosstab(a, 2 * (A == la) + (B == lb)).reindex(columns=range(4), fill_value=0)
            D = {int(x) for x in n.index[(n >= ex.MIN_REPS).all(axis=1)]}
            if len(D) < ex.MIN_ATL:
                continue
            j = len(D & es) / len(D | es) if es else 0.0
            if j >= best["jaccard"]:
                v = float(np.mean([tam[x] for x in D & es])) if D & es else 0.0
                f = ex.Finding("descoberta", "equipa", var, f"{la}×{lb}", 1, frozenset(D), v, np.nan, 0.0)  # tamanho exato
                best = {"jaccard": j, "nD": len(D), "nivel": f"{la}×{lb}", "corresponde": bool(D & es) and ev.corresponde(f, {"variavel": var, "atletas": es, "tamanho": tam})}
    return best


def calcular() -> dict:
    sha_run = [json.loads(x) for x in RUNS.read_text(encoding="utf-8").splitlines() if '"explorador-selado"' in x][-1]["shaModulo"]
    assert ev.sha256(MOD) == sha_run, "módulo do plantador difere do usado na avaliação"
    mod = ev.carregar_modulo(MOD)
    verdade = mod.carregar(str(JSON))
    por = {e["id"]: {"forma": e["forma"], "plantado": e["forma"] != "nulo", "linhas": []} for e in verdade}
    geral = {"maxErroFator": 0.0, "maxDesvioFora": 0.0, "pontosFora": []}
    for s in SEED_SETS["dev5"]:
        base, sel = pd.read_csv(BASE / f"{s}_g6.csv"), pd.read_csv(SEL / f"{s}_g6.csv")
        outras = [c for c in base.columns if c != "tempo"]
        assert base[outras].equals(sel[outras]), f"{s}: g6 e g6-selado diferem fora do tempo"
        ratio = sel["tempo"].to_numpy(float) / base["tempo"].to_numpy(float)
        tipos = gerador6.sample_atletas(s, ev.N_ATLETAS)["tipo"].tolist()
        c = mod._colunas(base)
        mags = {e["id"]: mod._sorteio(e, s, tipos) for e in verdade}
        ef = {e["id"]: mod._efeito(c, e, mags[e["id"]]) for e in verdade}
        cond = {e["id"]: mod._efeito(c, e, dict.fromkeys(range(ev.N_ATLETAS), 1.0)) != 0 for e in verdade if e["forma"] != "nulo"}
        soma = sum(ef.values())
        geral["maxErroFator"] = max(geral["maxErroFator"], float(np.abs(ratio - (1 + soma / 100)).max()))
        fora = np.flatnonzero(soma == 0)
        geral["maxDesvioFora"] = max(geral["maxDesvioFora"], float(np.abs(ratio[fora] - 1).max()))
        geral["pontosFora"] += [[s, base["id"][i], float(ratio[i])] for i in fora[:: max(len(fora) // 2, 1)][:2]]

        res, cat = pd.read_pickle(CACHE / f"{s}.pkl")  # cache escrita pela própria avaliação (explorer_eval.tabelas) em .local
        idx = pd.Index(base["id"]).get_indexer(res["id"])
        assert (idx >= 0).all()
        per = ex.corte(res["data"]).periodo(res["data"])
        conf = per == "c"
        rc, cc = res[conf], cat[conf]
        vs = {v["id"]: v for v in mod.verdade_selada(ev._g6_confirmacao(SEL, s, rc["id"]), verdade, s)}
        r, a, sess = res["residuo"].to_numpy(float), res["atleta"].to_numpy(int), res["sessao"].to_numpy()
        for e in verdade:
            i, v = e["id"], vs[e["id"]]
            tam = {int(k): float(x) for k, x in v["tamanho"].items()}
            es = {x for x in v["atletas"] if tam.get(x, 0) != 0}
            lin = {"seed": s, "variavel": v["variavel"], "ambito": v["ambito"], "tipo": v["tipo"],
                   "tiposOk": isinstance(v["atletas"], set) and all(type(x) is int for x in v["atletas"])
                   and set(v["tamanho"]) == v["atletas"] and all(type(x) is float for x in v["tamanho"].values()),
                   "nAtletas": len(v["atletas"]), "nEs": len(es)}
            partes = v["variavel"].split("×")
            if len(partes) == 2:
                lin["testada"] = all(p in ex.DENTRO and len(_niveis(p, cc[p].to_numpy(object))) >= 1 for p in partes)
            else:
                p = partes[0]
                lin["testada"] = p in ev.TESTADAS and cc[p].nunique() >= 2 and (p not in ex.BINARIAS or (cc[p] == ex.BINARIAS[p]).any())
            if es:  # achado perfeito no âmbito atleta: mesmos atletas, tamanho exato
                f = ex.Finding("descoberta", "atleta", v["variavel"], None, 1, frozenset(es), float(np.mean([tam[x] for x in es])), np.nan, 0.0)
                lin["perfeitoCorresponde"] = ev.corresponde(f, v)
            if len(partes) == 2 and es:
                lin["tetoEquipa"] = _teto_interacao(cc, rc["atleta"].to_numpy(int), v["variavel"], es, tam)
            if e["forma"] == "nulo":
                por[i]["linhas"].append(lin)
                continue
            m = ef[i] != 0
            so = m & (soma == ef[i])
            lin.update(nReps=int(m.sum()), nSo=int(so.sum()), realizadoPct=float((ratio[so] - 1).mean() * 100) if so.any() else None,
                       esperadoPct=float(ef[i][so].mean()) if so.any() else None)
            efr, cr = ef[i][idx], cond[i][idx]
            for nome, pm in (("h", per == "h"), ("c", conf)):
                ct = _contraste(r[pm], a[pm], sess[pm], cr[pm])
                af = [x for x in ct if x in mags[i]]
                ou = [x for x in ct if x not in mags[i]]
                plant = [efr[pm & (a == x) & cr].mean() for x in af]
                lin[nome] = {"nAf": len(af), "lift": float(np.mean([ct[x][0] for x in af]) - np.mean([ct[x][0] for x in ou])) if af and ou else None,
                             "plantado": float(np.mean(plant)) if af else None,
                             "tMedAf": float(np.nanmedian([ct[x][1] for x in af])) if af else None,
                             "fracT2Af": float(np.mean([ct[x][1] >= 2 for x in af])) if af else None,
                             "fracT2Outros": float(np.mean([ct[x][1] >= 2 for x in ou])) if ou else None}
            if i == "E-H3":
                lin["descansoSiteNasAfetadas"] = cc["descanso"][efr[conf] != 0].value_counts(normalize=True).round(3).to_dict()
            por[i]["linhas"].append(lin)
        print(f"semente {s} ok", flush=True)
    return {"geral": geral, "porEfeito": por}


def _media(vals):
    v = [x for x in vals if x is not None]
    return float(np.mean(v)) if v else None


def resumo(d: dict) -> dict:
    out = {}
    for i, e in d["porEfeito"].items():
        L = e["linhas"]
        med = lambda k, p=None: _media((x.get(p) or {}).get(k) if p else x.get(k) for x in L)  # noqa: E731
        out[i] = {"plantado": e["plantado"], "variavel": L[0]["variavel"], "ambito": L[0]["ambito"], "tipo": L[0]["tipo"],
                  "tiposOk": all(x["tiposOk"] for x in L), "sementesTestada": sum(bool(x["testada"]) for x in L),
                  "perfeitoCorresponde": [x["perfeitoCorresponde"] for x in L if "perfeitoCorresponde" in x],
                  "nAtletas": med("nAtletas"), "nEs": med("nEs")}
        if e["plantado"]:
            out[i].update(nReps=sum(x["nReps"] for x in L), realizadoPct=med("realizadoPct"), esperadoPct=med("esperadoPct"),
                          **{f"{k}_{p}": med(k, p) for p in ("h", "c") for k in ("lift", "plantado", "tMedAf", "fracT2Af", "fracT2Outros")})
        if any("tetoEquipa" in x for x in L):
            t = [x["tetoEquipa"] for x in L if "tetoEquipa" in x]
            out[i]["tetoEquipa"] = {"jaccardMax": max(x["jaccard"] for x in t), "jaccardMed": float(np.median([x["jaccard"] for x in t])),
                                    "nDMed": float(np.median([x["nD"] for x in t])), "algumCorresponde": any(x["corresponde"] for x in t)}
        if any("descansoSiteNasAfetadas" in x for x in L):
            out[i]["descansoSiteNasAfetadas"] = pd.DataFrame([x["descansoSiteNasAfetadas"] for x in L]).mean().round(3).to_dict()
    g = d["geral"]
    return {"maxErroFator": g["maxErroFator"], "maxDesvioFora": g["maxDesvioFora"], "pontosFora": g["pontosFora"][:6], "porEfeito": out}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--registar", metavar="CONCLUSAO", help="acrescenta 1 linha informativa a runs.jsonl a partir do JSON gravado")
    arg = ap.parse_args()
    if arg.registar:
        r = resumo(json.loads(OUT.read_text(encoding="utf-8")))
        _log(RUNS, "dev5", list(SEED_SETS["dev5"]), KIND, v3_eval._committed_sha(ROOT, v3_eval.GERADOR6), generator="6.0", prefix="",
             kind=KIND, experiment="explorador-selado", informativo=True, refersTo=["runs.jsonl l.95-97", "pré-registo v3 §6", "Adenda A3", "A3.1"],
             shaModulo=ev.sha256(MOD), conclusao=arg.registar, diagnostico=r)
        print("registado")
    else:
        d = calcular()
        OUT.write_text(json.dumps(d, ensure_ascii=False, default=float), encoding="utf-8")
        print(json.dumps(resumo(d), ensure_ascii=False, indent=1, default=float))
