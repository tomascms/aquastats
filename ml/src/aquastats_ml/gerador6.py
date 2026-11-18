"""Gerador 6.0: dados sintéticos de treino/prova para o explorador v3.

Gamas e justificações em docs/ml/gerador-6.md (usar essa tabela, não inventar).
Os efeitos escondidos entram só pelo parâmetro `efeitos` de `generate`; este
módulo não importa nem conhece nenhum modelo de previsão.
Verdade-terreno por atleta: `df.attrs["verdade"]` (dict de listas) (ver `sample_atletas`).
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd

START = date(2025, 9, 1)  # segunda-feira
A_DATAS = {date(2025, 12, 13), date(2026, 3, 14), date(2026, 7, 18)}
B_DATAS = {date(2025, 10, 18), date(2025, 11, 15), date(2026, 1, 17), date(2026, 2, 14),
           date(2026, 4, 25), date(2026, 5, 23), date(2026, 6, 20)}
PAUSAS_GLOBAIS = [(date(2025, 12, 24), date(2026, 1, 1)),   # Natal
                  (date(2026, 4, 2), date(2026, 4, 8)),     # Páscoa (domingo 5 abr)
                  (date(2026, 8, 1), date(2026, 8, 28))]    # verão
FAIXAS = ["11-12", "13", "14-15", "elite"]
SESS_SEM = {"11-12": 5.5, "13": 6.5, "14-15": 7.5, "elite": 9.5}      # R1
# volume prescrito; o medido (R2) é ~0,6x: reps sem tempo, taper a 50 %, provas e pausas
KM_SEM = {"11-12": 35.0, "13": 44.0, "14-15": 49.0, "elite": 85.0}
T100 = {"11-12": 85.0, "13": 78.0, "14-15": 72.0, "elite": 58.0}      # s/100 m livres PL
ESTILOS = ["livres", "costas", "bruços", "mariposa", "estilos"]
EST_F = dict(zip(ESTILOS, [1.0, 1.07, 1.17, 1.08, 1.10]))
EST_P = [0.6, 0.1, 0.1, 0.1, 0.1]
DISTS = [50, 100, 200, 400]
DIST_P = [0.25, 0.35, 0.25, 0.15]
PESO = {50: [.6, .3, .1], 100: [.6, .3, .1], 200: [.2, .6, .2], 400: [.1, .4, .5]}
ZONA_P = {"geral": [.8, 0, .2], "especifica": [.6, 0, .4], "pre": [.4, .3, .3], "taper": [.5, .2, .3]}  # R3
SAT, G0 = 4.0, 0.0  # saturação do estímulo; forma no início da época (após pausa de verão)
GMAX_MU = {"11-12": 7.0, "13": 6.2, "14-15": 5.5, "elite": 4.0}  # param 2: 4-7 %/ano (P l.17), decresce com a idade
EFEITOS_NOVOS = ["desgaste_amp", "ginasio_ef", "fora_turno_ef", "salto", "serie_nova_escala", "taper_aderencia"]
COLUNAS = ["atleta", "data", "sessao", "turno", "serie", "rep", "distancia", "estilo", "curso", "zona",
           "tempo", "saida", "descanso", "ginasio_antes", "ginasio_depois", "serie_prova", "fato"]


def _tn(rng, mu, sd, lo, hi):
    while True:
        x = rng.normal(mu, sd)
        if lo <= x <= hi:
            return x


def _ln(rng, med, sig, lo, hi):
    while True:
        x = rng.lognormal(np.log(med), sig)
        if lo <= x <= hi:
            return x


def _params(seed: int, i: int, efeitos: dict | None) -> dict:
    rng = np.random.default_rng([seed, i])
    tipo = str(rng.choice(["dono", "oposto", "nulo", "misto"], p=[.3, .3, .2, .2]))
    nulo = tipo == "nulo"
    faixa = str(rng.choice(FAIXAS, p=[.3, .25, .3, .15]))
    elite = faixa == "elite"
    p = {"tipo": tipo, "faixa": faixa, "grupo": int(rng.integers(0, 4))}
    p["gmax"] = np.array([_tn(rng, GMAX_MU[faixa], 2, 0, 8) for _ in range(3)]) * (0.2 if elite else 1.0)
    tg = np.sort([_ln(rng, 28, .6, 7, 90) for _ in range(3)])  # velocidade <= resistência
    p["tau_inversa"] = tipo == "oposto" or (tipo == "misto" and rng.random() < .5)
    p["tau_g"] = tg[::-1].copy() if p["tau_inversa"] else tg
    p["tau_l"] = np.array([_ln(rng, 45, .6, 14, 180) for _ in range(3)])
    u = rng.random()
    lo, hi = (0, 0) if u < .2 else (-.1, 0) if u < .4 else (-.1, .5)
    p["M"] = rng.uniform(lo, hi, (3, 3)) * (1 - np.eye(3))
    p["expoente"] = _tn(rng, 1.07, .03, 1.0, 1.15)
    p["cs"] = _tn(rng, 1.0, .04, .88, 1.12)
    p["wprime"] = _ln(rng, 1.0, .294, .3, 2.5)
    p["desgaste_amp"] = 0.0 if nulo else _tn(rng, .4, .3, 0, 1.5)
    p["semivida_h"] = _ln(rng, 10, .5, 3, 36)
    p["ginasio_ef"] = 0.0 if nulo else _tn(rng, 0, .6, -1.5, 1.5)
    p["turno_hab"] = int(rng.random() < .5)
    p["fora_turno_ef"] = 0.0 if nulo or rng.random() < .4 else _tn(rng, 0, .5, -1.2, 1.2)
    p["sigma_dia"] = rng.uniform(.5, 1.5)
    p["salto"] = (0.0 if nulo else rng.uniform(.3, 1.5) if tipo == "dono"
                  else rng.uniform(-2, 0) if tipo == "oposto" else rng.uniform(-2, 2))
    if tipo == "oposto":
        g = _tn(rng, -.5, .5, -1.5, .5)
    elif tipo == "misto":
        g = rng.uniform(-1.5, 3.0)
    else:
        g = _tn(rng, 2.2, .5, 1.5, 3.0) if elite else _tn(rng, 1.7, .6, 1.0, 2.5)
    p["taper_ganho"] = g
    p["taper_aderencia"] = 0.0 if nulo else rng.uniform(.7, 1) if tipo == "dono" else rng.uniform(0, 1)
    p["taper_semanas"] = int(rng.integers(2, 5) if elite else rng.integers(1, 3))
    p["cv_prova"] = rng.uniform(.5, .7) if elite else rng.uniform(.8, 1.4)
    p["cv_rep"] = rng.uniform(1, 3)
    p["vies"] = rng.uniform(-.3, 0)
    p["fato_ef"] = rng.uniform(1, 3) if faixa in ("14-15", "elite") else 0.0
    p["fato_dia"] = rng.uniform(30, 90)  # adota o fato e usa-o em todas as provas seguintes
    p["p_cron"] = .6 if rng.random() < .5 else .95  # densidade de cronometragem: baixa/alta
    z = np.clip((p["expoente"] - 1.07) / .03, -2, 2)
    p["serie_nova_escala"] = 0.0 if nulo else 1 + .25 * z
    p["n_paradas"] = 0 if rng.random() < .2 else int(rng.integers(1, 4))
    p["sess_sem"] = int(round(SESS_SEM[faixa] + rng.uniform(-.4, .4)))
    p["km_sem"] = KM_SEM[faixa] * _tn(rng, 1, .1, .7, 1.3)
    p["ef_escala"] = 0.0 if nulo else rng.uniform(-1, 1)
    p["ef"] = {k: v * p["ef_escala"] for k, v in (efeitos or {}).items()}
    return p


def _verdade(p: dict) -> dict:
    v = {k: x for k, x in p.items() if np.isscalar(x)}
    for name in ("gmax", "tau_g", "tau_l"):
        v.update({f"{name}_{c}": p[name][c] for c in range(3)})
    v.update({f"m_{a}{b}": p["M"][a, b] for a in range(3) for b in range(3) if a != b})
    v["taper_efetivo"] = p["taper_ganho"] * p["taper_aderencia"]
    v.update({f"ef_{k}": x for k, x in p["ef"].items()})
    return v


def sample_atletas(seed: int, n_atletas: int, efeitos: dict | None = None) -> pd.DataFrame:
    """Verdade-terreno (parâmetros) por atleta, sem simular reps."""
    return pd.DataFrame([_verdade(_params(seed, i, efeitos)) for i in range(n_atletas)]).rename_axis("atleta")


def _fase(dt: date, tw: int) -> str:
    for a in A_DATAS:
        delta = (a - dt).days
        if 0 <= delta <= tw * 7:
            return "taper"
        if tw * 7 < delta <= (tw + 3) * 7:
            return "pre"
    return "geral" if dt.month in (9, 10, 11) else "especifica"


def _simular(seed: int, i: int, p: dict, dias: int, tab: np.ndarray, forma: bool = False) -> pd.DataFrame:
    rng = np.random.default_rng([seed, i, 1])
    pausas = {(a - START).days + k for a, b in PAUSAS_GLOBAIS for k in range((b - a).days + 1)}
    for _ in range(p["n_paradas"]):
        s = int(rng.integers(0, max(dias, 1)))
        pausas.update(range(s, s + int(rng.integers(3, 22))))
    G = G0 * p["gmax"]
    F, ultimo_h, vistos, sess_id = 0.0, 0.0, {}, 0
    meta, nreps, tempos, descs, manter, formas = [], [], [], [], [], []
    plano: dict = {}
    hab = p["turno_hab"]

    for d in range(dias):
        dt = START + timedelta(d)
        if d % 7 == 0:
            ordem = rng.permutation(6)
            plano = {k: [] for k in range(6)}
            for j in range(p["sess_sem"]):
                plano[int(ordem[j % 6])].append(hab if j < 6 else 1 - hab)
            sem_mult = rng.normal(1, .1)
        if d in pausas:
            G = G - G / p["tau_l"]
            continue
        meet = "A" if dt in A_DATAS else "B" if dt in B_DATAS else None
        if meet:
            sessoes = [(0, 2), (1, 1)]  # (turno, nº de provas)
        else:
            sessoes = [(t, 0) for t in sorted(plano.get(d % 7, []))]
        curso = "PC" if dt.month in (10, 11, 12, 1, 2) else "PL"
        fase = _fase(dt, p["taper_semanas"])
        mcomp = np.zeros(3)
        for turno, nprovas in sessoes:
            sess_id += 1
            h = d * 24 + (8 if turno == 0 else 17)
            F *= .5 ** ((h - ultimo_h) / p["semivida_h"])
            ultimo_h = h
            dia = rng.normal(0, p["sigma_dia"])
            gym_a, gym_d = rng.random() < .25, rng.random() < .25
            metros = 0.0
            if nprovas:
                series = []
                for _ in range(nprovas):
                    dist = int(rng.choice([50, 100, 200], p=[.3, .4, .3]))
                    series.append((dist, str(rng.choice(ESTILOS, p=EST_P)), 3, np.zeros(1) + 5, True))
            else:
                alvo_m = (p["km_sem"] * 1000 * sem_mult / p["sess_sem"] * rng.uniform(.8, 1.2)
                          * (.5 if fase == "taper" else 1))
                series, resto = [], alvo_m
                while resto >= 50 and len(series) < 20:
                    dist = int(rng.choice(DISTS, p=DIST_P))
                    if resto < dist:
                        dist = 50
                    nr = int(rng.integers(min(2, int(resto // dist)), min(int(resto // dist), 8) + 1))
                    zona = int(rng.choice(3, p=ZONA_P[fase]))
                    alvo = float(rng.choice([30, 40, 50, 60] if zona == 2 else [5, 10, 15, 20]))
                    series.append((dist, str(rng.choice(ESTILOS, p=EST_P)), zona, alvo + rng.uniform(0, 3, nr), False))
                    resto -= dist * nr
            for si, (dist, est, zona, desc, prova) in enumerate(series, 1):
                nr = len(desc)
                fg = np.dot(PESO[dist], G)
                base = T100[p["faixa"]] * p["cs"] * (dist / 100) ** p["expoente"] * EST_F[est] * (.97 if curso == "PC" else 1.0)
                if prova:
                    a_win = meet == "A" and _fase(dt, p["taper_semanas"]) == "taper"
                    fato = p["fato_ef"] > 0 and d >= p["fato_dia"]
                    pct = (-fg + F + rng.normal(0, p["cv_prova"], 1) - p["salto"]
                           - (p["taper_ganho"] * p["taper_aderencia"] if a_win else 0.0) - p["fato_ef"] * fato)
                    desc = np.zeros(1)
                    keep = np.ones(1, bool)
                    zn = "prova"
                else:
                    fato = False
                    k = np.arange(nr)
                    nova = 0.0
                    if vistos.get((dist, est), 0) < 2:
                        nova = p["serie_nova_escala"] * tab[p["grupo"], DISTS.index(dist)]
                    vistos[(dist, est)] = vistos.get((dist, est), 0) + 1
                    pct = (-fg + F + dia + gym_a * p["ginasio_ef"] + (turno != hab) * p["fora_turno_ef"] + nova
                           + .3 * k * np.maximum(0, 1 - desc / 60) / p["wprime"] + rng.normal(0, p["cv_rep"], nr))
                    keep = rng.random(nr) < p["p_cron"]
                    metros += dist * nr
                    mcomp[0 if dist <= 100 else 1 if dist == 200 else 2] += dist * nr  # estímulo por distância
                    zn = f"Z{zona + 1}"
                tempos.append(base * (1 + pct / 100))
                descs.append(desc)
                manter.append(keep)
                nreps.append(nr)
                formas.append(fg)
                meta.append((dt, sess_id, "manha" if turno == 0 else "tarde", si, dist, est, curso, zn,
                             bool(gym_a), bool(gym_d), prova, bool(fato)))
            F += p["desgaste_amp"] * metros / max(p["km_sem"] * 1000 / p["sess_sem"], 1)
        if mcomp.sum() > 0:
            comp = mcomp / mcomp.sum()  # velocidade (<=100) / aeróbia (200) / resistência (400)
            A = p["gmax"] * np.minimum(1, SAT * np.maximum(0, comp + p["M"] @ comp))
            G = G + (A - G) / np.where(A > G, p["tau_g"], p["tau_l"])

    if not meta:
        return pd.DataFrame(columns=COLUNAS)
    nreps = np.array(nreps)
    m = list(zip(*meta))
    df = pd.DataFrame({"atleta": i, "data": np.repeat(m[0], nreps), "sessao": np.repeat(m[1], nreps),
                       "turno": np.repeat(m[2], nreps), "serie": np.repeat(m[3], nreps),
                       "rep": np.concatenate([np.arange(1, n + 1) for n in nreps]),
                       "distancia": np.repeat(m[4], nreps), "estilo": np.repeat(m[5], nreps),
                       "curso": np.repeat(m[6], nreps), "zona": np.repeat(m[7], nreps),
                       "tempo": np.concatenate(tempos), "descanso": np.concatenate(descs),
                       "ginasio_antes": np.repeat(m[8], nreps), "ginasio_depois": np.repeat(m[9], nreps),
                       "serie_prova": np.repeat(m[10], nreps), "fato": np.repeat(m[11], nreps)})
    if forma:  # só para testes: ganho de forma (% do tempo) no momento da rep
        df["forma_verdade"] = np.repeat(formas, nreps)
    for nome, amp in p["ef"].items():  # efeitos escondidos (só via parâmetro)
        if nome in df:
            df["tempo"] *= 1 + amp * df[nome].astype(float) / 100
    df["tempo"] += p["vies"]
    cent = (df["distancia"] >= 200) & (rng.random(len(df)) < .5)
    df["tempo"] = np.where(cent, df["tempo"].round(1), df["tempo"].round(2))
    df["saida"] = df["tempo"] + df["descanso"]
    return df[np.concatenate(manter)][COLUNAS + (['forma_verdade'] if forma else [])].reset_index(drop=True)


def generate(seed: int, n_atletas: int, efeitos: dict | None = None, *, dias: int = 334,
             forma_verdade: bool = False) -> pd.DataFrame:
    """Reps de treino e provas de `n_atletas` atletas; determinístico por semente.

    `efeitos`: {nome_de_coluna: amplitude %}; soma amplitude*escala_do_atleta*coluna/100 ao
    tempo (escala 0 nos atletas nulos). `dias`: duração da época desde 1 set 2025 (cold start: poucos dias).
    """
    tab = np.clip(np.random.default_rng([seed, 99999]).normal(0, .6, (4, 4)), -1.5, 1.5)
    dfs = [_simular(seed, i, p, dias, tab, forma_verdade) for i, p in ((i, _params(seed, i, efeitos)) for i in range(n_atletas))]
    df = pd.concat(dfs, ignore_index=True)
    df.attrs["verdade"] = sample_atletas(seed, n_atletas, efeitos).to_dict("list")  # dict: attrs com DataFrame parte groupby
    return df
