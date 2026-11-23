"""Avaliação do explorador de erros (pré-registo v3 §6, Adenda A3 (vii)–(xi)) sobre a ponte do gerador 6.0.

Cadeia por semente (o mesmo código serve o desenvolvimento em tune5 com efeitos de teste e a avaliação selada):
1. `preparar`: gera com `gerador6.generate(efeitos=None)` e aplica `plantar` de um módulo carregado por caminho
   (substituição em processo; `gerador6.py` e `export6.py` ficam intactos), exporta `max-dn` e corre a ponte do v1.0.1.
2. `tabelas`: resíduo do v3.0 no horizonte dia (entrada do site, Adenda A2) por rep plausível e o catálogo (A3 (iii)).
   O catálogo usa valores realizados do próprio dia porque é análise depois do facto, não um preditor.
3. `avaliar_semente`: `explorer.explore`, classes verdadeira/conhecida/falsa (R19, R26) e o que `metricas` agrega.

Dev (só tune5, ≤ 10 corridas, `kind: "explorador-dev"`), de ml/:
  python -m aquastats_ml.explorer_eval gerar --out ../.local/ml/g6-dev --modulo scripts/plantar_dev.py --json scripts/efeitos_dev.json
  python -m aquastats_ml.explorer_eval dev --plantado ../.local/ml/g6-dev --base ../.local/ml/g6 --modulo scripts/plantar_dev.py --json scripts/efeitos_dev.json --nota "..."
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import time
import warnings
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from . import explorer as ex
from . import export6, gerador6, v3_eval, v3_site
from .seeds import SEED_SETS
from .v3_model import _log

CONFIG = v3_site.CONFIG  # max-dn (Adenda A1)
N_ATLETAS, DIAS = 100, 334
TESTADAS = ("descanso", "posicao", "dia_semana", "turno", "treino_anterior", "ginasio_antes", "ginasio_depois",
            "dias_desde_prova", "fase", "curso", "grupo", "erros_colegas")  # Adenda A3 (x) e A3.1
# Adenda A3 (viii): variável → termo contrafactual do gerador (% do tempo da rep)
MAPA = {"treino_anterior": "e9", "ginasio_antes": "e11", "turno": "e13", "descanso": "e26", "posicao": "e26",
        "grupo": "e27", "curso": "e25", "fase": "e25"}
ZERO = 1e-9  # "parâmetro ≠ 0" na verdade do gerador
MAX_DEV = 10
ROOT = Path(__file__).resolve().parents[3]
SELADO = Path(r"C:\Users\tcmso\Documents\aquastats-selado")  # A3 (ii): só o script selado lê o que lá está (R25)


# ---------- verdade do gerador (A3 (viii)) ----------

def termos_gerador(seed: int, n_atletas: int = N_ATLETAS, dias: int = DIAS) -> pd.DataFrame:
    """Termos por rep (% do tempo), alinhados com `gerador6.generate(seed, n_atletas, dias=dias)`, por regeneração com o
    mesmo RNG e um parâmetro anulado: 100 · ((tempo − viés)/(tempo_cf − viés) − 1)."""
    tab = np.clip(np.random.default_rng([seed, 99999]).normal(0, .6, (4, 4)), -1.5, 1.5)  # = gerador6.generate
    cf = {"e9": ({"desgaste_amp": 0.0}, tab), "e11": ({"ginasio_ef": 0.0}, tab), "e13": ({"fora_turno_ef": 0.0}, tab),
          "e26": ({"wprime": np.inf}, tab), "e27": ({}, np.zeros_like(tab))}
    out = []
    for i in range(n_atletas):
        p = gerador6._params(seed, i, None)
        base = gerador6._simular(seed, i, p, dias, tab)
        t = pd.DataFrame({"id": export6.ids(base)})
        for k, (mud, tb) in cf.items():
            c = gerador6._simular(seed, i, {**p, **mud}, dias, tb)
            t[k] = 100 * ((base["tempo"] - p["vies"]) / (c["tempo"] - p["vies"]) - 1)
        t["e25"] = np.where(base["curso"] == "PC", -3.0, 0.0)
        out.append(t)
    return pd.concat(out, ignore_index=True)


def contrastes(valor: np.ndarray, res: pd.DataFrame, cat: pd.DataFrame, variavel: str, nivel: str) -> dict:
    """Contraste por atleta de `valor` (por rep de `res`/`cat`) para (variável, nível), como o tamanho_est (A3 (vii)):
    nível − resto; diferença de diferenças em a×b; em `grupo`, a média do atleta − a média dos atletas fora do grupo."""
    a = res["atleta"].to_numpy()
    if "×" in variavel:
        (va, vb), (la, lb) = variavel.split("×"), nivel.split("×")
        A, B = cat[va].to_numpy(object), cat[vb].to_numpy(object)
        ok = pd.notna(A) & pd.notna(B)
        m = (pd.Series(valor[ok]).groupby([a[ok], 2 * (A[ok] == la) + (B[ok] == lb)]).mean().unstack()
             .reindex(columns=range(4)).dropna())
        return ((m[3] - m[2]) - (m[1] - m[0])).to_dict()
    vals = cat[variavel].to_numpy(object)
    ok = pd.notna(vals)
    x = vals[ok] == nivel
    if variavel == "grupo":
        media = pd.Series(valor[ok]).groupby(a[ok]).mean()
        no = pd.Series(x).groupby(a[ok]).any()
        return (media[no] - media[~no].mean()).to_dict()
    m = pd.Series(valor[ok]).groupby([a[ok], x]).mean().unstack().reindex(columns=[False, True]).dropna()
    return (m[True] - m[False]).to_dict()


def verdade_gerador(d: ex.Finding, res: pd.DataFrame, cat: pd.DataFrame, termos: pd.DataFrame) -> dict | None:
    """Efeito "conhecido" no formato de `verdade_selada`; None se a variável não tem termo do gerador. "Nas mesmas reps"
    (A3 (viii)) = as reps do tamanho_est: a verdade só se calcula nos atletas da descoberta."""
    cols = list(dict.fromkeys(MAPA[v] for v in d.variavel.split("×") if v in MAPA))  # A3.1: termos distintos
    if not cols:
        return None
    c = contrastes(termos[cols].sum(axis=1).to_numpy(float), res, cat, d.variavel, d.nivel)
    tam = {k: v for k, v in c.items() if k in d.atletas and abs(v) > ZERO}
    return {"id": "gerador", "tipo": "gerador", "variavel": d.variavel, "atletas": set(tam), "tamanho": tam}


# ---------- correspondência, classes e medidas (A3 (vii), (viii), (ix)) ----------

def corresponde(d: ex.Finding, e: dict) -> bool:
    # fronteira com o módulo do plantador: atletas como int e partes de "a×b" sem ordem, dos dois lados
    if sorted(d.variavel.split("×")) != sorted(str(e["variavel"]).split("×")):
        return False
    tam = {int(k): float(v) for k, v in e["tamanho"].items()}
    es = {a for a in map(int, e["atletas"]) if tam.get(a, 0) != 0 and np.sign(tam[a]) == d.sinal}
    D = {int(a) for a in d.atletas}
    inter = D & es
    if not inter or len(inter) / len(D | es) < 0.5:
        return False
    v = float(np.mean([tam[a] for a in inter]))
    return bool(np.sign(d.tamanho_est) == d.sinal and abs(d.tamanho_est - v) <= 0.5 * abs(v) + 1e-12)


def classificar(d: ex.Finding, selados: list[dict], conhecida: dict | None) -> tuple[str, set]:
    ids = {e["id"] for e in selados if corresponde(d, e)}
    if ids:
        return "verdadeira", ids
    if conhecida is not None and corresponde(d, conhecida):
        return "conhecida", set()
    return "falsa", set()


def metricas(sementes: list[dict], nao_plantaveis: int) -> dict:
    """Agregados das sementes; cada uma: {"descobertas": [(Finding, classe, ids)], "selados", "nulos", "testadas"}."""
    tipo, plant, acertos = {}, set(), set()
    pares = pares_ok = n_pares = 0
    falsos_nulos = 0
    cls = Counter()
    for s in sementes:
        for e in s["selados"]:
            tipo[e["id"]] = e["tipo"]
            if e["variavel"] != "fora_do_catalogo":
                plant.add(e["id"])
        hit = set().union(*(ids for _, c, ids in s["descobertas"] if c == "verdadeira"))
        acertos |= hit
        pares += len(s["selados"])
        pares_ok += len(hit & {e["id"] for e in s["selados"]})
        cls.update(c for _, c, _ in s["descobertas"])
        n_pares += len(s["nulos"]) * len(s["testadas"])
        falsos_nulos += len({(a, v) for d, c, _ in s["descobertas"] if c == "falsa" for v in d.variavel.split("×")
                             if v in s["testadas"] for a in set(d.atletas) & set(s["nulos"])})
    total = max(len(tipo), len(plant) + nao_plantaveis)
    por = Counter(tipo.values())
    dois = [t for t, n in por.items() if n >= 2]
    v, f = cls["verdadeira"], cls["falsa"]
    div = lambda a, b: a / b if b else float("nan")  # noqa: E731
    m = {"sensibilidade": div(len(acertos), total), "nSelados": total, "naoPlantaveis": nao_plantaveis,
         "sensibilidadeSemNaoPlantaveis": div(len(acertos & plant), len(plant)), "paresEfeitoSemente": div(pares_ok, pares),
         "porTipo": all(any(tipo[i] == t for i in acertos) for t in dois), "tiposComDois": len(dois),
         "verdadeiras": v, "falsas": f, "conhecidas": cls["conhecida"], "fdr": div(f, f + v),
         "nPares": n_pares, "falsasEmNulos": div(falsos_nulos, n_pares)}
    m["minimos"] = {"sensibilidade": m["sensibilidade"] >= 0.6, "porTipo": m["porTipo"], "fdr": m["fdr"] <= 0.10,
                    "falsasEmNulos": m["nPares"] >= 1000 and m["falsasEmNulos"] <= 0.05}
    return m


# ---------- cadeia: plantação, ponte, tabelas ----------

def carregar_modulo(caminho) -> object:
    spec = importlib.util.spec_from_file_location("plantador", str(caminho))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def sha256(path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _gerar(job: tuple) -> None:
    seed, out, modulo, caminho_json = job
    with _silencio():
        mod = carregar_modulo(modulo)
        verdade = mod.carregar(str(caminho_json))
        orig = gerador6.generate

        def gen(s, n_atletas, efeitos=None, *, dias=DIAS, forma_verdade=False):
            if efeitos is not None:
                raise ValueError("com o plantador, efeitos= fica None")
            df = orig(s, n_atletas, None, dias=dias, forma_verdade=forma_verdade)
            antes, verd = df.drop(columns="tempo").copy(), pd.DataFrame(df.attrs["verdade"])
            df = mod.plantar(df, verdade, s)
            t = df["tempo"].to_numpy(float)
            if (not df.drop(columns="tempo").equals(antes) or not pd.DataFrame(df.attrs["verdade"]).equals(verd)
                    or not np.isfinite(t).all() or (t <= 0).any()):
                raise ValueError("plantar mudou mais do que o tempo (ou o tempo ficou inválido)")
            return df

        gerador6.generate = gen
        try:
            export6.export(seed, out, (CONFIG,), n_atletas=N_ATLETAS, dias=DIAS)
        finally:
            gerador6.generate = orig


@contextlib.contextmanager
def _silencio():
    """Sem avisos nem saída do módulo plantado (a avaliação selada só escreve agregados)."""
    with open(os.devnull, "w") as null, contextlib.redirect_stdout(null), contextlib.redirect_stderr(null),             warnings.catch_warnings():
        warnings.simplefilter("ignore")
        yield


def ponte(pasta: Path, conjunto: str) -> None:
    """v1.0.1 da ponte (apps/web/scripts/ml-v1-gerador6.ts) sobre `pasta`; regista-se a si própria em runs.jsonl."""
    cmd = ["node", "--max-old-space-size=49152", "--import", "tsx", "scripts/ml-v1-gerador6.ts", "--seeds", conjunto,
           "--dir", str(pasta.resolve()), "--v1-only"]
    r = subprocess.run(cmd, cwd=ROOT / "apps" / "web", stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, shell=os.name == "nt")
    if r.returncode:
        raise RuntimeError(f"ponte falhou (código {r.returncode})")


def preparar(out: Path, conjunto: str, modulo, caminho_json, workers: int = 5) -> dict:
    """Gera + planta + exporta + ponte, a não ser que `out` já tenha os dados desta plantação (selo igual)."""
    seeds = list(SEED_SETS[conjunto])
    selo = {"conjunto": conjunto, "seeds": seeds, "shaModulo": sha256(modulo), "shaJson": sha256(caminho_json)}
    sp, man = out / "plantacao.json", out / CONFIG / f"manifest_{seeds[0]}-{seeds[-1]}.json"
    if sp.exists() and json.loads(sp.read_text(encoding="utf-8")) == selo and man.exists():
        return {"reutilizado": True}
    out.mkdir(parents=True, exist_ok=True)
    sp.unlink(missing_ok=True)
    shutil.rmtree(out / "explorador", ignore_errors=True)
    t0 = time.time()
    with ProcessPoolExecutor(min(workers, len(seeds))) as pool:
        list(pool.map(_gerar, [(s, out, str(modulo), str(caminho_json)) for s in seeds]))
    t1 = time.time()
    ponte(out / CONFIG, conjunto)
    sp.write_text(json.dumps(selo), encoding="utf-8")
    return {"reutilizado": False, "segundos": {"gerar": round(t1 - t0), "ponte": round(time.time() - t1)}}


def _fase(datas: pd.Series) -> np.ndarray:
    """A3 (iii): taper 0–14 d antes de uma prova A, pre 15–35 d, senão geral (set–nov) ou especifica."""
    u = pd.Series(pd.unique(datas))
    f = np.where(u.dt.month.isin([9, 10, 11]), "geral", "especifica").astype(object)
    for a in gerador6.A_DATAS:
        dt = (pd.Timestamp(a) - u).dt.days.to_numpy()
        f = np.where((dt >= 15) & (dt <= 35), "pre", np.where((dt >= 0) & (dt <= 14), "taper", f))
    return pd.Series(f, index=u.to_numpy()).reindex(datas.to_numpy()).to_numpy(object)


def tabelas(g6: Path, seed: int, cache: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(resíduos, catálogo) das reps plausíveis da ponte; guardado em `cache`. Fontes do site (Adenda A3 (iii))."""
    pk = cache / f"{seed}.pkl"  # cache escrito só por esta função, em .local (nunca dados de fora)
    if pk.exists():
        return pd.read_pickle(pk)
    g = pd.read_csv(g6 / f"{seed}_g6.csv", usecols=["atleta", "data", "sessao", "turno", "rep", "curso", "zona", "descanso",
                                                    "ginasio_antes", "ginasio_depois", "serie_prova", "id"])
    df = pd.read_csv(g6 / CONFIG / f"{seed}_reps.csv")
    pred = pd.read_csv(g6 / CONFIG / f"{seed}_pred.csv", usecols=["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"])
    ds = json.loads((g6 / CONFIG / f"{seed}.json").read_text(encoding="utf-8"))
    m, out = v3_site.v3_predict(df, pred, g[["id", "rep", "zona", "descanso"]], ds)
    del pred
    if not (out["id"].to_numpy() == df["id"].to_numpy()).all():
        raise ValueError("saída do v3.0 desalinhada das reps da ponte")
    keep = df["plausible"].to_numpy(bool)
    gi = g.set_index("id").reindex(df["id"][keep])
    data = pd.to_datetime(df["data"][keep]).reset_index(drop=True)
    res = pd.DataFrame({"id": df["id"][keep].to_numpy(), "atleta": gi["atleta"].to_numpy(int), "data": data,
                        "sessao": gi["atleta"].to_numpy(int) * 1_000_000 + gi["sessao"].to_numpy(int),
                        "residuo": 100 * (df["timeS"].to_numpy(float)[keep] / out["mean"].to_numpy(float)[keep] - 1)})
    treino = g[~g["serie_prova"].astype(bool)]
    manha = treino[treino["turno"] == "manha"].groupby(["atleta", "data"]).size().rename("m")
    anterior = gi[["atleta", "data", "turno"]].join(manha, on=["atleta", "data"])
    corridas = np.array(sorted({r["date"] for r in ds["races"]}), dtype="datetime64[D]")
    dd = data.to_numpy().astype("datetime64[D]")
    i = np.searchsorted(corridas, dd, side="left") - 1
    dias = np.where(i >= 0, (dd - corridas[np.maximum(i, 0)]).astype(float) if len(corridas) else np.nan, np.nan)
    turno = gi["turno"].to_numpy(object)
    sim = lambda b: np.where(b, "sim", "nao").astype(object)  # noqa: E731
    cat = pd.DataFrame({
        "descanso": ex.binar("descanso", m["rest"].to_numpy(float)[keep]),  # Adenda A2: ciclo − ritmo causal do site
        "posicao": ex.binar("posicao", gi["rep"].to_numpy()),  # TimeLog.repNumber
        "dia_semana": ex.binar("dia_semana", data),  # Workout.date
        "turno": turno,  # Workout.shift
        "treino_anterior": sim((turno == "tarde") & anterior["m"].notna().to_numpy()),  # Workout do atleta na mesma data
        "ginasio_antes": sim(gi["ginasio_antes"].astype(bool).to_numpy()),  # WellnessEntry.gym (antes)
        "ginasio_depois": sim(gi["ginasio_depois"].astype(bool).to_numpy()),  # WellnessEntry.gym (depois), A3.1
        "dias_desde_prova": ex.binar("dias_desde_prova", dias),  # RaceResult.date da equipa, estritamente anterior
        "fase": _fase(data),  # SeasonPlan.macros (provas A)
        "curso": gi["curso"].to_numpy(object),  # Workout.course
        "grupo": df["grupo"][keep].to_numpy(object),  # AthleteInfo.group
        "sessao_equipa": data.dt.strftime("%Y-%m-%d").to_numpy(object) + "-" + turno,
    })
    cat["erros_colegas"] = ex.binar("erros_colegas", ex.erros_colegas(res, cat["sessao_equipa"]))
    cache.mkdir(parents=True, exist_ok=True)
    pd.to_pickle((res, cat), pk)
    return res, cat


def _termos(seed: int, cache: Path) -> pd.DataFrame:
    pk = cache / f"{seed}_termos.pkl"
    if not pk.exists():
        cache.mkdir(parents=True, exist_ok=True)
        termos_gerador(seed).set_index("id").to_pickle(pk)
    return pd.read_pickle(pk)


def _g6_confirmacao(g6: Path, seed: int, ids: pd.Series) -> pd.DataFrame:
    """Reps que o explorador analisa na confirmação, no formato de `gerador6.generate` (A3 (ii), `verdade_selada`)."""
    g = pd.read_csv(g6 / f"{seed}_g6.csv")
    g = g[g["id"].isin(set(ids))][gerador6.COLUNAS].reset_index(drop=True)
    g["data"] = pd.to_datetime(g["data"]).dt.date
    g.attrs["verdade"] = gerador6.sample_atletas(seed, N_ATLETAS).to_dict("list")
    return g


def avaliar_semente(job: tuple) -> dict:
    g6, seed, modulo, caminho_json, cache = job
    with _silencio():
        t0 = time.time()
        res, cat = tabelas(Path(g6), seed, Path(cache))
        termos = _termos(seed, Path(cache)).reindex(res["id"])
        t1 = time.time()
        corte = ex.corte(res["data"])
        conf = corte.periodo(res["data"]) == "c"
        fs = ex.explore(res, cat, corte)
        t2 = time.time()
        rc, cc, tc = res[conf], cat[conf], termos[conf]
        selados, nao = [], 0
        if modulo:
            mod = carregar_modulo(modulo)
            verdade = mod.carregar(str(caminho_json))
            selados = list(mod.verdade_selada(_g6_confirmacao(Path(g6), seed, rc["id"]), verdade, seed))
            nao = int(mod.nao_plantaveis(verdade))
        ds = [(d, *classificar(d, selados, verdade_gerador(d, rc, cc, tc))) for d in ex.descobertas(fs)]
        tipos = gerador6.sample_atletas(seed, N_ATLETAS)["tipo"]
        return {"seed": seed, "descobertas": ds, "selados": selados, "nao": nao,
                "nulos": {int(i) for i, t in tipos.items() if t == "nulo"},
                "testadas": {v for v in TESTADAS if cc[v].nunique() >= 2},
                "estados": dict(Counter(f.state for f in fs)),
                "segundos": {"tabelas": round(t1 - t0), "explorar": round(t2 - t1), "classes": round(time.time() - t2)}}


def avaliar(g6: Path, conjunto: str, modulo, caminho_json, cache: Path, workers: int = 5) -> tuple[dict, list[dict]]:
    seeds = list(SEED_SETS[conjunto])
    jobs = [(str(g6), s, str(modulo) if modulo else None, str(caminho_json) if caminho_json else None, str(cache)) for s in seeds]
    with ProcessPoolExecutor(min(workers, len(seeds))) as pool:
        out = list(pool.map(avaliar_semente, jobs))
    return metricas(out, out[0]["nao"]), out


# ---------- desenvolvimento (tune5) ----------

def _sha_disco(rel: str) -> str:
    return hashlib.sha256((ROOT / rel).read_bytes().replace(b"\r\n", b"\n")).hexdigest()


FICHEIROS = ("ml/src/aquastats_ml/explorer.py", "ml/src/aquastats_ml/explorer_eval.py")


def _detalhe(out: list[dict]) -> list[dict]:
    return [{"seed": s["seed"], "estados": s["estados"], "segundos": s["segundos"], "testadas": sorted(s["testadas"]),
             "descobertas": [{"classe": c, "ids": sorted(ids), "ambito": d.ambito, "variavel": d.variavel, "nivel": d.nivel,
                              "sinal": d.sinal, "nAtletas": len(d.atletas), "atletas": sorted(int(a) for a in d.atletas),
                              "tamanhoEst": d.tamanho_est, "q": d.q} for d, c, ids in s["descobertas"]]} for s in out]


def _dev(a, runs: Path) -> None:
    linhas = [json.loads(x) for x in runs.read_text(encoding="utf-8").splitlines() if x.strip()]
    n = sum(r.get("kind") == "explorador-dev" for r in linhas) + 1
    if n > MAX_DEV:
        raise SystemExit(f"já houve {MAX_DEV} corridas de desenvolvimento do explorador (A3 (v))")
    t0 = time.time()
    m_p, out_p = avaliar(Path(a.plantado), "tune5", a.modulo, a.json, Path(a.plantado) / "explorador", a.workers)
    m_b, out_b = avaliar(Path(a.base), "tune5", None, None, Path(a.plantado) / "explorador-base", a.workers)
    det = Path(a.plantado) / "explorador" / f"dev-{n}.json"
    det.write_text(json.dumps({"plantado": _detalhe(out_p), "base": _detalhe(out_b)}, ensure_ascii=False, indent=1, default=float),
                   encoding="utf-8")
    sha = {p: _sha_disco(p) for p in FICHEIROS}
    _log(runs, "tune5", list(SEED_SETS["tune5"]), f"explorador-dev-{n}", v3_eval._committed_sha(ROOT, v3_eval.GERADOR6),
         generator="6.0", prefix="", kind="explorador-dev", experiment="explorador", corrida=n, nota=a.nota,
         sha256=sha, shaModuloDev=sha256(a.modulo), plantado=m_p, base=m_b,
         estados={"plantado": dict(sum((Counter(s["estados"]) for s in out_p), Counter())),
                  "base": dict(sum((Counter(s["estados"]) for s in out_b), Counter()))},
         segundos=round(time.time() - t0), detalhe=str(det.resolve().relative_to(ROOT)).replace("\\", "/"))
    print(json.dumps({"corrida": n, "plantado": m_p, "base": m_b}, ensure_ascii=False, indent=1, default=float))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Desenvolvimento do explorador de erros em tune5 (Adenda A3).")
    ap.add_argument("corrida", choices=["gerar", "dev"])
    ap.add_argument("--out", help="gerar: pasta dos dados plantados (tune5)")
    ap.add_argument("--plantado", help="dev: pasta de `gerar`")
    ap.add_argument("--base", help="dev: pasta do export6 sem plantação (tune5)")
    ap.add_argument("--modulo", required=True)
    ap.add_argument("--json", required=True)
    ap.add_argument("--nota", default="")
    ap.add_argument("--workers", type=int, default=5)
    a = ap.parse_args()
    selado = str(SELADO.resolve()).lower()
    if any(Path(str(Path(x).resolve()).lower()).is_relative_to(selado) for x in (a.modulo, a.json)):
        raise SystemExit("o desenvolvimento nunca usa o módulo nem o JSON selados (R25): só o script selado os lê")
    if a.corrida == "gerar":
        print(preparar(Path(a.out), "tune5", Path(a.modulo), Path(a.json), a.workers))
    else:
        _dev(a, ROOT / "docs" / "ml" / "runs.jsonl")
