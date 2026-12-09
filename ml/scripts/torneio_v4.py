"""Torneio v4 (spec 2026-11-26 §7.4; pré-registo docs/ml/pre-registo-v4.md). Um clube por semente; o dia decide.

Fases:
  afinar        tune7: a ponte com cada --hyper de --grelha (e o B com cada --grelha-b) numa pasta própria em
                .local/ml/g7/afinar/; escolhe pelo MAPE do horizonte dia. Nunca reescreve as tabelas canónicas.
  dev7          v4: gera os N clubes de dev7 com o CLI selado (SHA verificado), g7_formato --estratificado 21001, ponte
                com todos os preditores e v4_eval.criteria → docs/ml/results/v4-dev7-v4.json. B: write_b sobre as
                tabelas da ponte já escritas e criteria → v4-dev7-B.json. Uma corrida por concorrente (check_dev_once).
  decidir-dev7  v4_eval.decide (Holm entre v4 e B) → v4-dev7-decisao.json; só o que passa com maior ganho vai a confirm7.
  confirm7      uso único: check_confirm7, linha `inicio` com token, gera, ponte --confirmacao-unica <token>, B se for
                o caso, criteria e decide (um só teste: p bruto) → v4-confirm7.json. Recusas não deixam linha.

Cada fase deixa linhas em runs.jsonl com experiment "v4-<concorrente>" (a geração conta na linha da fase; a ponte
escreve as suas). De ml/, com a pasta selada só no ambiente (nunca como argumento, nunca registada):
  AQUASTATS_G7_SELADO=<pasta> UV_NATIVE_TLS=1 uv run python scripts/torneio_v4.py --fase afinar --sementes 20001-20024 --grelha '[{}]'
"""
import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from aquastats_ml import runlog, v4_b
from aquastats_ml import v4_eval as ev
from aquastats_ml.seeds import SEED_SETS, check_confirm7, check_dev_once, resolve

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "apps" / "web"
RUNS, RESULTADOS = ROOT / "docs" / "ml" / "runs.jsonl", ROOT / "docs" / "ml" / "results"
SHA_FILE = ROOT / "docs" / "ml" / "gerador-7.sha256"
PRE_REGISTO = "docs/ml/pre-registo-v4.md"
G7 = ROOT / ".local" / "ml" / "g7"
OBS, AFINAR, TORNEIO = G7 / "obs", G7 / "afinar", G7 / "torneio"  # tune7 canónico; pontos da grelha; dev7/ e confirm7/

N_CLUBES = 984  # pré-registo: dev7 21001–21984, confirm7 23001–23984 (41 clubes por célula)
PRIMEIRA = {"dev7": 21001, "confirm7": 23001}
TODOS = "v1,v3,ultimo,v4"
LABELS = {"v1": "v1.0.1", "v3": "v3.0", "ultimo": "último valor", "v4": "v4.0"}
TESTE = {"v4": "v4.0", "B": ev.B}  # nome do concorrente nos frames do avaliador
ENTRADA = {"v4": "v4.0", "B": "v3.0"}  # preditor do manifest cujas fugas contam para (0); a do B é o v3.0
REF = "v3.0"
PY = 12  # processos Python (write_b e avaliador); a ponte usa --workers
ORCAMENTO, TETO, CHAO, PASSO = 48 * 3600, 1000, 480, 24
HYPER = {"form", "nu", "refitDays", "iterations", "kappaScale", "lambdaClub"}  # V4Hyper (apps/web/src/lib/ml/v4/model.ts)
FORM = {"qLevel", "qTrend", "phi", "p0Level", "p0Trend"}


class Bloqueado(Exception):
    """Nem o chão de 480 clubes cabe em 48 h: decide o dono."""


def compute_n(t_eff: float) -> int:
    """N = min(1000, ⌊48 h / t_eff⌋) arredondado para baixo a múltiplo de 24; Bloqueado se 480 × t_eff > 48 h."""
    if CHAO * t_eff > ORCAMENTO:
        raise Bloqueado(f"480 clubes × {t_eff:.1f} s = {CHAO * t_eff / 3600:.1f} h > 48 h")
    return min(TETO, int(ORCAMENTO // t_eff)) // PASSO * PASSO


def validar_grelha(grelha: list[dict]) -> None:
    """Antes de correr: só chaves do V4Hyper; ruído de processo e variâncias iniciais > 0 (formSmooth dá NaN com P_pred
    singular, p.ex. qTrend = 0); 0 < φ ≤ 1; ν > 0; refitDays ∈ {7, 14, 28}; iterations ≥ 1."""
    for h in grelha:
        form = h.get("form", {})
        if bad := sorted(set(h) - HYPER) + [f"form.{k}" for k in sorted(set(form) - FORM)]:
            raise ValueError(f"--grelha: chaves desconhecidas {bad}")
        if any(not form[k] > 0 for k in FORM - {"phi"} if k in form):
            raise ValueError(f"--grelha: ruído de processo e variâncias iniciais têm de ser > 0 ({form})")
        if not 0 < form.get("phi", 1) <= 1 or not h.get("nu", 1) > 0 or not h.get("iterations", 1) >= 1:
            raise ValueError(f"--grelha: φ em ]0, 1], ν > 0 e iterations ≥ 1 ({h})")
        if h.get("refitDays", 28) not in (7, 14, 28):
            raise ValueError(f"--grelha: refitDays ∈ {{7, 14, 28}} ({h})")


# ---------- comandos (funções pequenas: os testes substituem-nas) ----------

def gen_cmd(conjunto: str, a: int, b: int, out: Path) -> list[str]:
    """CLI congelado do gerador 7; a pasta selada só vem do ambiente."""
    return [sys.executable, str(Path(os.environ["AQUASTATS_G7_SELADO"]) / "gerar7.py"), "--conjunto", conjunto,
            "--sementes", f"{a}-{b}", "--out", str(out)]


def formato_cmd(pasta: Path, primeira: int) -> list[str]:
    return [sys.executable, "-m", "aquastats_ml.g7_formato", str(pasta), "--estratificado", str(primeira)]


def bridge_cmd(conjunto: str, a: int, b: int, base: Path, runs: Path, token: str | None = None, preditores: str = TODOS,
               hyper: dict | None = None) -> list[str]:
    cmd = [shutil.which("node") or "node", "--max-old-space-size=49152", "--import", "tsx", "scripts/ml-g7-ponte.ts",
           "--conjunto", conjunto, "--sementes", f"{a}-{b}", "--dir", str(base), "--runs", str(runs), "--preditores", preditores]
    if hyper:
        cmd += ["--hyper", json.dumps(hyper, separators=(",", ":"))]
    if token:
        cmd += ["--confirmacao-unica", token]
    return cmd


# ---------- execução ----------

def _linhas(runs: Path) -> int:
    return runs.read_bytes().count(b"\n") if runs.exists() else 0


def _linha(runs: Path, conjunto: str, seeds, save: str, **extra) -> None:
    """Uma linha do registo (JSON estrito: numpy → float, NaN → null)."""
    gsha = SHA_FILE.read_text(encoding="utf-8").split()[0]  # SHA-256 do gerador7.py (1.ª linha de gerador-7.sha256)
    rec = runlog.record(conjunto, [int(s) for s in seeds], save, gsha, generator="7.0", prefix="g7", **extra)
    runlog.append(json.loads(json.dumps(rec, ensure_ascii=False, default=float), parse_constant=lambda _: None), runs)


def _motivo(e: BaseException, so_tipo: bool = False) -> str:
    """Motivo do `aborted`, sem o caminho selado; no confirm7 só o tipo (como a ponte)."""
    if so_tipo:
        return type(e).__name__
    txt = f"{type(e).__name__}: {e}"
    if sel := os.environ.get("AQUASTATS_G7_SELADO"):
        for p in (sel, str(Path(sel).resolve())):
            txt = txt.replace(p.replace("\\", "\\\\"), "<selado>").replace(p, "<selado>")
    return txt[:200]


def sha_gerador() -> None:
    """Só bytes para o hash (a pasta selada nunca se lê nem se lista): cada .py de gerador-7.sha256 tem de bater."""
    sel = os.environ.get("AQUASTATS_G7_SELADO")
    if not sel:
        raise ValueError("$AQUASTATS_G7_SELADO em falta")
    for linha in filter(str.strip, SHA_FILE.read_text(encoding="utf-8").splitlines()):
        h, nome = linha.split()
        if hashlib.sha256((Path(sel) / nome).read_bytes()).hexdigest() != h:
            raise ValueError("SHA do gerador 7 não bate com docs/ml/gerador-7.sha256")


def _disco(p: str) -> str:
    """SHA-256 dos bytes em disco com LF (o código que de facto corre), comparável ao blob commitado (eol=lf)."""
    return hashlib.sha256((ROOT / p).read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def _head(p: str) -> str:
    """SHA-256 do blob de p em HEAD."""
    return hashlib.sha256(subprocess.run(["git", "show", f"HEAD:{p}"], cwd=ROOT, capture_output=True, check=True).stdout).hexdigest()


def congelado() -> dict:
    """Recusa a menos que o pré-registo esteja commitado e cada ficheiro da sua tabela tenha, em HEAD e em disco (o código que
    corre), o SHA-256 lá escrito: nem código mudado depois, nem alterações por commitar. Um ficheiro em várias linhas vale
    pela última (uma adenda substitui a tabela da §9)."""
    tabela = dict(re.findall(r"^\| `([^`]+/[^`]+)` \| `([0-9a-f]{64})` \|", (ROOT / PRE_REGISTO).read_text(encoding="utf-8"), re.M))
    if not tabela:
        raise ValueError("pré-registo sem a tabela de SHA-256")
    sha = {PRE_REGISTO: _head(PRE_REGISTO)}
    if _disco(PRE_REGISTO) != sha[PRE_REGISTO]:
        raise ValueError(f"{PRE_REGISTO} em disco difere de HEAD (alterado e por commitar)")
    for p, s in tabela.items():
        if _head(p) != s:
            raise ValueError(f"{p} mudou desde o pré-registo")
        if _disco(p) != s:
            raise ValueError(f"{p} em disco difere do pré-registo (alterado e por commitar)")
        sha[p] = s
    return sha


def _gerar(conjunto: str, seeds: list[int], dados: Path, token: str | None = None) -> None:
    """Gera com o CLI selado e aborta se o g7_formato (estratificado desde a 1.ª semente do conjunto) der violações.
    Com `token` (confirm7), o gerador vê o `inicio` desta corrida em check_confirm7."""
    env = {**os.environ, "AQUASTATS_CONFIRM7_TOKEN": token} if token else None
    if subprocess.run(gen_cmd(conjunto, seeds[0], seeds[-1], dados), cwd=ROOT / "ml", env=env).returncode:
        raise RuntimeError("o gerador falhou")
    pasta = dados / conjunto
    if sorted(pd.read_csv(pasta / "cells.csv")["seed"]) != seeds:
        raise RuntimeError("cells.csv do gerador não tem exatamente as sementes pedidas")
    r = subprocess.run(formato_cmd(pasta, PRIMEIRA[conjunto]), cwd=ROOT / "ml", capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    if r.returncode:
        raise RuntimeError(f"g7_formato --estratificado {PRIMEIRA[conjunto]}: {(r.stdout.strip().splitlines() or ['sem saída'])[-1]}")


def ponte(conjunto: str, seeds: list[int], base: Path, runs: Path, workers: int, **kw) -> None:
    """P processos da ponte em gamas contíguas e disjuntas (um manifest cada). Cada um arranca só depois de o anterior
    escrever a sua linha no registo, para as escritas nunca colidirem."""
    procs = []
    for parte in np.array_split(np.array(seeds), min(workers, len(seeds))):
        a, b = int(parte[0]), int(parte[-1])
        n0 = _linhas(runs)
        log = open(base / conjunto / f"ponte_{a}-{b}.log", "w", encoding="utf-8")
        p = subprocess.Popen(bridge_cmd(conjunto, a, b, base, runs, **kw), cwd=WEB, stdout=log, stderr=subprocess.STDOUT)
        while p.poll() is None and _linhas(runs) == n0:
            time.sleep(0.2)
        procs.append((p, log, f"{a}-{b}"))
    falhas = []
    for p, log, gama in procs:
        if p.wait():
            falhas.append(gama)
        log.close()
    if falhas:
        raise RuntimeError(f"a ponte falhou em {falhas}")


def _pool(fn, jobs: list):
    with ProcessPoolExecutor(min(PY, len(jobs))) as ex:
        return list(ex.map(fn, jobs))


def _write_b(job):
    v4_b.write_b(*job)


def correr_b(d: Path, seeds: list[int], params: dict | None = None) -> None:
    _pool(_write_b, [(d, s, params) for s in seeds])


def _clube(job) -> tuple[pd.DataFrame, dict]:
    """Frame do dia de um clube (sem `id`, para caber em memória) e, nos horizontes só relatados, (n, Σ ΔAPE, n coberto)."""
    d, seed, test = job
    f = ev.load_club(d, seed, ev.DECIDE_H, [REF, test]).drop(columns="id")
    outros = {}
    for h in ev.OTHER_H:
        k = ev.pair(ev.load_club(d, seed, h, [REF, test]), test, REF, h)
        outros[h] = (len(k), float((k["ape"] - k["ape_b"]).sum()), ev._cov(k, test) * len(k) if len(k) else 0.0)
    return f, outros


def avaliar(d: Path, seeds: list[int], concorrente: str) -> dict:
    """v4_eval.criteria do concorrente contra o v3.0. Os horizontes só relatados somam-se por clube (as mesmas contas
    de `criteria`, sem juntar 4 horizontes × N clubes num só frame)."""
    test = TESTE[concorrente]
    leaks = ev.leaks_from_manifests(d, seeds, ENTRADA[concorrente])
    out = _pool(_clube, [(d, s, test) for s in seeds])
    r = ev.criteria(pd.concat([o[0] for o in out], ignore_index=True), test, leaks)
    soma = {h: np.sum([o[1][h] for o in out], axis=0) for h in ev.OTHER_H}
    r["outros"] = {h: {"n": int(n), "dmape": s / n, "cobertura": c / n} for h, (n, s, c) in soma.items() if n}
    return r


def _mape_clube(job) -> dict:
    d, seed, models = job
    f = ev.load_club(d, seed, ev.DECIDE_H, models)
    f = f[~f["vazia"]]
    y = f["timeS"].to_numpy(float)
    return {m: (float(np.nansum(np.abs(f[f"{m}_mean"].to_numpy(float) - y) / y)) * 100, int(f[f"{m}_mean"].notna().sum()))
            for m in models}


def mape(d: Path, seeds: list[int], models: list[str]) -> dict:
    """MAPE (%) do horizonte dia por modelo, sobre as reps de todos os clubes (o mesmo peso por rep do ΔMAPE de (1))."""
    out = _pool(_mape_clube, [(d, s, models) for s in seeds])
    return {m: sum(o[m][0] for o in out) / sum(o[m][1] for o in out) for m in models}


def _cel(c) -> str:
    return "|".join(c) if isinstance(c, (tuple, list)) else c


def _json(r: dict) -> dict:
    """Critérios com as células (tuplos) como "filosofia|tamanho|densidade", para o JSON e para `decide`."""
    return {**r, "cells": {_cel(c): v for c, v in r["cells"].items()}, "falhadas": [_cel(c) for c in r["falhadas"]],
            "vaziasPorCelula": {_cel(c): n for c, n in r["vaziasPorCelula"].items()}}


def _escrever(path: Path, obj: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1, default=float) + "\n", encoding="utf-8")


def _ligar(src: Path, dst: Path) -> None:
    """Hardlink (cópia se o disco não deixar); só se ligam ficheiros que a ponte e o B leem, nunca os que escrevem."""
    if not dst.exists():
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)


def _chave(obj) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True).encode()).hexdigest()[:10]


# O código que um ponto da afinação corre entra na chave da cache: mudar o modelo ou os valores por omissão
# (V4_DEFAULT_HYPER em v4/model.ts, LGB_PARAMS em v4_b.py) dá uma pasta nova em vez de reaproveitar um resultado antigo.
CODIGO_B = ["ml/src/aquastats_ml/v4_b.py", "ml/src/aquastats_ml/v4_eval.py", "ml/src/aquastats_ml/stats.py",
            "ml/src/aquastats_ml/fallback.py"]
CODIGO_V4 = sorted([*(p.relative_to(ROOT).as_posix() for p in (WEB / "src" / "lib" / "ml" / "v4").glob("*.ts")
                      if not p.name.endswith(".test.ts")),
                    "apps/web/src/lib/ml/v4.ts", "apps/web/scripts/ml-g7-ponte.ts", *CODIGO_B])


def _sha_codigo(paths: list[str]) -> str:
    return _chave({p: _disco(p) for p in paths})


def chave_v4(hyper: dict, seeds: list[int], preditores: str) -> str:
    return _chave({"hyper": hyper, "sementes": [seeds[0], seeds[-1]], "preditores": preditores, "codigo": _sha_codigo(CODIGO_V4)})


def chave_b(params: dict, seeds: list[int], tabelas: str) -> str:
    return _chave({"params": {**v4_b.LGB_PARAMS, **params}, "sementes": [seeds[0], seeds[-1]], "tabelas": tabelas,
                   "codigo": _sha_codigo(CODIGO_B)})


def _s(t0: float) -> float:
    return round(time.time() - t0, 1)


# ---------- afinar (tune7) ----------

def ponto_v4(hyper: dict, seeds: list[int], a) -> dict:
    """Um ponto da grelha do v4 numa pasta própria (reaproveitado se já correu). Com o v3.0 nos preditores corre também o
    B e os critérios dos dois concorrentes, tal como em dev7: é o que mede o tempo por clube."""
    d = AFINAR / f"v4-{chave_v4(hyper, seeds, a.preditores)}"
    if (d / "resultado.json").exists():
        return json.loads((d / "resultado.json").read_text(encoding="utf-8"))
    t = d / "tune7"
    t.mkdir(parents=True, exist_ok=True)
    for m in t.glob("manifest_*.json"):  # restos de uma tentativa anterior (o avaliador recusa sementes repetidas)
        m.unlink()
    for nome in [*(f"{s}.json" for s in seeds), "cells.csv"]:
        _ligar(OBS / "tune7" / nome, t / nome)
    labels = [LABELS[k] for k in a.preditores.split(",")]
    info = dict(experiment="v4-v4", fase="afinar", hyper=hyper, preditores=labels, dir=d.relative_to(ROOT).as_posix())
    seg, t0 = {}, time.time()
    try:
        ponte("tune7", seeds, d, a.runs, a.workers, preditores=a.preditores, hyper=hyper)
        seg["ponte"] = _s(t0)
        crit = {}
        if REF in labels:
            t1 = time.time()
            correr_b(t, seeds)
            seg["B"] = _s(t1)
            for c in ("v4", "B") if "v4.0" in labels else ("B",):
                t1 = time.time()
                crit[c] = _json(avaliar(t, seeds, c))
                seg[f"avaliar_{c}"] = _s(t1)
        seg["total"] = _s(t0)  # o caminho de dev7 (sem a geração): é este o relógio do passo 1
        t1 = time.time()
        mp = mape(t, seeds, labels + ([ev.B] if REF in labels else []))
        seg["mape"] = _s(t1)
        mans = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(t.glob("manifest_*.json"))]
        out = {**info, "hyperCompleto": mans[0]["hyper"], "sementes": [seeds[0], seeds[-1]], "workers": a.workers,
               "mape": mp, "criteria": crit, "segundos": seg, "tEff": seg["total"] / len(seeds),
               "perSeed": [e for m in mans for e in m["perSeed"]]}
        _escrever(d / "resultado.json", out)
    except BaseException as e:
        _linha(a.runs, "tune7", seeds, "torneio_v4:afinar", status="aborted", reason=_motivo(e), segundos=seg, **info)
        raise
    _linha(a.runs, "tune7", seeds, "torneio_v4:afinar", status="feito", mape=mp, segundos=seg, tEff=out["tEff"],
           hyperCompleto=out["hyperCompleto"], criteria=crit, **info)
    return out


def ponto_b(params: dict, seeds: list[int], a) -> dict:
    """Um ponto da grelha do B sobre as tabelas v3.0 de --tabelas (ligadas, nunca reescritas), numa pasta própria."""
    src = a.tabelas
    d = AFINAR / f"B-{chave_b(params, seeds, src.relative_to(ROOT).as_posix())}"
    if (d / "resultado.json").exists():
        return json.loads((d / "resultado.json").read_text(encoding="utf-8"))
    t = d / "tune7"
    t.mkdir(parents=True, exist_ok=True)
    for nome in [*(f"{s}_{k}.csv" for s in seeds for k in ("reps", "ctx", "pred")), "cells.csv"]:
        _ligar(src / nome, t / nome)
    info = dict(experiment="v4-B", fase="afinar", params=params, tabelas=src.relative_to(ROOT).as_posix(), dir=d.relative_to(ROOT).as_posix())
    seg, t0 = {}, time.time()
    try:
        correr_b(t, seeds, params)
        seg["B"] = _s(t0)
        mp = mape(t, seeds, [REF, ev.B])
        seg["mape"] = _s(t0) - seg["B"]
        out = {**info, "paramsCompletos": {**v4_b.LGB_PARAMS, **params}, "sementes": [seeds[0], seeds[-1]], "mape": mp, "segundos": seg}
        _escrever(d / "resultado.json", out)
    except BaseException as e:
        _linha(a.runs, "tune7", seeds, "torneio_v4:afinar", status="aborted", reason=_motivo(e), **info)
        raise
    _linha(a.runs, "tune7", seeds, "torneio_v4:afinar", status="feito", mape=mp, segundos=seg, **info)
    return out


def fase_afinar(a) -> None:
    seeds = resolve(a.sementes or "", a.runs)
    if not set(seeds) <= set(SEED_SETS["tune7"]):
        raise ValueError("afinar só em tune7 (20001-20200)")
    grelha = json.loads(a.grelha) if a.grelha else []
    grelha_b = json.loads(a.grelha_b) if a.grelha_b else []
    validar_grelha(grelha)
    if bad := sorted({k for p in grelha_b for k in p} - set(v4_b.LGB_PARAMS)):
        raise ValueError(f"--grelha-b: chaves fora de LGB_PARAMS {bad}")
    if grelha_b and not a.tabelas:
        raise ValueError("--grelha-b precisa de --tabelas (pasta com as tabelas v3.0 destas sementes)")
    if not grelha and not grelha_b:
        raise ValueError("afinar sem --grelha nem --grelha-b")
    v4 = sorted((ponto_v4(h, seeds, a) for h in grelha), key=lambda p: p["mape"]["v4.0"])
    b = sorted((ponto_b(p, seeds, a) for p in grelha_b), key=lambda p: p["mape"][ev.B])
    resumo = lambda p: {k: p.get(k) for k in ("hyper", "params", "mape", "segundos", "tEff", "dir")}  # noqa: E731
    print(json.dumps({"v4": [resumo(p) for p in v4], "B": [resumo(p) for p in b]}, ensure_ascii=False, indent=1))


# ---------- dev7, decisão e confirm7 ----------

def _sementes(conjunto: str) -> list[int]:
    return list(range(PRIMEIRA[conjunto], PRIMEIRA[conjunto] + N_CLUBES))


def fase_dev7(a) -> None:
    c, exp = a.concorrente, f"v4-{a.concorrente}"
    seeds = resolve(f"{_sementes('dev7')[0]}-{_sementes('dev7')[-1]}", a.runs)
    check_dev_once(exp, seeds, a.runs)
    t = a.dados / "dev7"
    if c == "v4":
        if t.exists():
            raise ValueError(f"{t} já existe: os dados de dev7 geram-se numa pasta nova")
        sha_gerador()
    else:
        ev.leaks_from_manifests(t, seeds, ENTRADA["B"])  # as tabelas da ponte de dev7 têm de existir para todas
    info = dict(experiment=exp, fase="dev7", concorrente=c, n=len(seeds), congelado=congelado(), preRegisto=PRE_REGISTO)
    save = f"docs/ml/results/v4-dev7-{c}.json"
    _linha(a.runs, "dev7", seeds, save, status="inicio", **info)
    seg, t0 = {}, time.time()
    try:
        if c == "v4":
            _gerar("dev7", seeds, a.dados)
            seg["gerar"] = _s(t0)
            ponte("dev7", seeds, a.dados, a.runs, a.workers)
        else:
            correr_b(t, seeds)
        seg["modelos"] = _s(t0) - seg.get("gerar", 0)
        r = _json(avaliar(t, seeds, c))
        seg["total"] = _s(t0)
        _escrever(a.resultados / f"v4-dev7-{c}.json",
                  {"titulo": f"Torneio v4, dev7, concorrente {c} (dados sintéticos do gerador 7)", "concorrente": c,
                   "teste": TESTE[c], "referencia": REF, "sementes": [seeds[0], seeds[-1]], "criteria": r, "segundos": seg})
    except BaseException as e:
        _linha(a.runs, "dev7", seeds, save, status="aborted", reason=_motivo(e), segundos=seg, **info)
        raise
    _linha(a.runs, "dev7", seeds, save, status="feito", criteria=r, segundos=seg, **info)


def fase_decidir(a) -> None:
    res = {c: json.loads((a.resultados / f"v4-dev7-{c}.json").read_text(encoding="utf-8"))["criteria"] for c in ("v4", "B")}
    d = ev.decide(res)
    passam = [c for c in res if d[c]["ganho"]]
    vai = min(passam, key=lambda c: res[c]["dmape"]) if passam else None  # maior ganho = ΔMAPE mais negativo
    _escrever(a.resultados / "v4-dev7-decisao.json",
              {"titulo": "Torneio v4, decisão de dev7 (dados sintéticos do gerador 7)", "decisao": d, "confirm7": vai,
               "regra": "Quem falha em dev7 pára. Se passam os dois, só o de maior ganho em dev7 vai a confirm7, uma vez, "
                        "relatado passe ou não. Se nenhum passa, confirm7 não corre."})
    _linha(a.runs, "dev7", _sementes("dev7"), "docs/ml/results/v4-dev7-decisao.json", experiment="v4-decisao",
           fase="decidir-dev7", status="feito", confirm7=vai, ganho={c: d[c]["ganho"] for c in d})


def fase_confirm7(a) -> None:
    c, exp = a.concorrente, f"v4-{a.concorrente}"
    dec = a.resultados / "v4-dev7-decisao.json"
    if not dec.exists():
        raise ValueError("confirm7 sem a decisão de dev7 (--fase decidir-dev7)")
    if (vai := json.loads(dec.read_text(encoding="utf-8"))["confirm7"]) != c:
        raise ValueError(f"confirm7: a decisão de dev7 manda {vai}, não {c}")
    check_confirm7(a.runs)  # antes de qualquer linha: uma recusa não gasta a confirmação
    seeds = resolve(f"{_sementes('confirm7')[0]}-{_sementes('confirm7')[-1]}", a.runs)
    check_dev_once(exp, seeds, a.runs)
    t = a.dados / "confirm7"
    if t.exists():
        raise ValueError(f"{t} já existe: os dados de confirm7 geram-se numa pasta nova")
    sha_gerador()
    info = dict(kind="confirmacao", experiment=exp, fase="confirm7", concorrente=c, n=len(seeds), congelado=congelado(),
                preRegisto=PRE_REGISTO)
    save = "docs/ml/results/v4-confirm7.json"
    token = secrets.token_hex(16)
    _linha(a.runs, "confirm7", seeds, save, status="inicio", token=token, **info)
    seg, t0 = {}, time.time()
    try:
        _gerar("confirm7", seeds, a.dados, token)
        seg["gerar"] = _s(t0)
        ponte("confirm7", seeds, a.dados, a.runs, a.workers, token=token)
        if c == "B":
            correr_b(t, seeds)
        r = _json(avaliar(t, seeds, c))
        d = ev.decide({TESTE[c]: r})[TESTE[c]]  # um só concorrente: Holm = p bruto
        seg["total"] = _s(t0)
        _escrever(a.resultados / "v4-confirm7.json",
                  {"titulo": f"Torneio v4, confirm7 única, concorrente {c} (dados sintéticos do gerador 7)",
                   "concorrente": c, "teste": TESTE[c], "referencia": REF, "sementes": [seeds[0], seeds[-1]],
                   "decisao": d, "segundos": seg})
    except BaseException as e:
        _linha(a.runs, "confirm7", seeds, save, status="aborted", reason=_motivo(e, so_tipo=True), segundos=seg, **info)
        raise
    _linha(a.runs, "confirm7", seeds, save, status="feito", token=token, ganho=d["ganho"], reasons=d["reasons"],
           criteria=d["criteria"], segundos=seg, **info)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Torneio v4 (pré-registo docs/ml/pre-registo-v4.md).")
    ap.add_argument("--fase", required=True, choices=["afinar", "dev7", "decidir-dev7", "confirm7"])
    ap.add_argument("--concorrente", choices=["v4", "B"])
    ap.add_argument("--sementes", help="afinar: gama de tune7, p.ex. 20001-20048")
    ap.add_argument("--grelha", help="afinar: lista JSON de --hyper parciais do v4")
    ap.add_argument("--grelha-b", help="afinar: lista JSON de parâmetros LightGBM do B (sobre v4_b.LGB_PARAMS)")
    ap.add_argument("--tabelas", type=Path, help="afinar B: pasta com as tabelas da ponte (com v3.0) destas sementes")
    ap.add_argument("--preditores", default=TODOS, help="afinar: preditores da ponte")
    ap.add_argument("--workers", type=int, default=6, help="processos da ponte em paralelo")
    ap.add_argument("--runs", type=Path, default=RUNS)
    ap.add_argument("--resultados", type=Path, default=RESULTADOS)
    ap.add_argument("--dados", type=Path, default=TORNEIO)
    a = ap.parse_args(argv)
    for k in ("runs", "resultados", "dados", "tabelas"):
        if getattr(a, k) is not None:
            setattr(a, k, getattr(a, k).resolve())
    if a.fase in ("dev7", "confirm7") and not a.concorrente:
        ap.error("--concorrente v4|B")
    {"afinar": fase_afinar, "dev7": fase_dev7, "decidir-dev7": fase_decidir, "confirm7": fase_confirm7}[a.fase](a)


if __name__ == "__main__":
    main()
