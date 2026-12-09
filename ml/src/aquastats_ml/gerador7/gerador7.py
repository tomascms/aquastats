"""Gerador 7.0 (selado): um clube de natação simulado × uma época, para o harness ML v4.

Gamas públicas: docs/ml/gerador-7.md. Formas funcionais e efeitos: datasheet-g7.md (selado, ao lado deste ficheiro).
`clube(seed, cell)` devolve (dataset observável, verdade selada); determinístico por semente.
Não importa nem conhece nenhum modelo de previsão.
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np

from aquastats_ml.g7_formato import size_label

VERSAO = "7.0"
START = date(2025, 9, 1)  # segunda-feira
DIAS = 334
A_DATAS = {date(2025, 12, 13), date(2026, 3, 14), date(2026, 7, 18)}
B_DATAS = {date(2025, 10, 18), date(2025, 11, 15), date(2026, 1, 17), date(2026, 2, 14),
           date(2026, 4, 25), date(2026, 5, 23), date(2026, 6, 20)}
PAUSAS = [(date(2025, 12, 24), date(2026, 1, 1)), (date(2026, 4, 2), date(2026, 4, 8)),
          (date(2026, 8, 1), date(2026, 8, 28))]  # verão fora do horizonte (último dia 31 jul)
PAUSA_DIAS = {(a - START).days + k for a, b in PAUSAS for k in range((b - a).days + 1)}
PROVA_DIAS = {(x - START).days: ("A" if x in A_DATAS else "B") for x in A_DATAS | B_DATAS}

FILOSOFIAS = ["polarizada", "limiar", "piramidal", "alta"]
MIX_FILO = [.2, .3, .35, .15]
TAMANHOS, MIX_TAM = ["pequeno", "medio", "grande"], [.35, .45, .2]
DENSIDADES, MIX_DENS = ["baixa", "alta"], [.6, .4]
N_GRUPOS = {"pequeno": ([1, 2, 3], [.45, .4, .15]), "medio": ([1, 2, 3, 4, 5], [.1, .3, .35, .2, .05]),
            "grande": ([2, 3, 4, 5, 6], [.1, .25, .3, .2, .15])}

FAIXAS = ["11-12", "13", "14-15", "elite"]
P_FAIXA = [.3, .25, .3, .15]
IDADE = {"11-12": (11, 13), "13": (13, 14), "14-15": (14, 16), "elite": (16, 26)}
T100 = {"11-12": 85.0, "13": 78.0, "14-15": 72.0, "elite": 58.0}
GMAX_MU = {"11-12": 7.0, "13": 6.2, "14-15": 5.5, "elite": 4.0}
SESS = {"11-12": ([4, 5, 6, 7], [.15, .35, .35, .15]), "13": ([5, 6, 7, 8], [.15, .35, .35, .15]),
        "14-15": ([6, 7, 8, 9], [.15, .35, .35, .15]), "elite": ([8, 9, 10, 11, 12], [.15, .3, .3, .15, .1])}
BID_MAX = {"11-12": 1, "13": 2, "14-15": 3, "elite": 5}
KM = {"11-12": 23.0, "13": 28.0, "14-15": 33.0, "elite": 54.0}

ESTILOS = ["free", "back", "breast", "fly", "im"]
EST_F = dict(zip(ESTILOS, [1.0, 1.07, 1.17, 1.08, 1.10]), drill=1.15)
EST_P = [.6, .1, .1, .1, .1]
RITMO = {"SUAVE": 1.28, "A1": 1.18, "A2": 1.12, "A3": 1.07, "PROG": 1.09, "PA": 1.04, "MAX": 1.01}
P_DIST = {"P50": 50, "P100": 100, "P200": 200, "P400": 400}
DURAS = {"A3", "PA", "MAX", "PROG", *P_DIST}
GEAR_F = {(): 1.0, ("legs",): 1.38, ("pullbuoy", "paddles"): 1.02}

TIPOS = ["aerobio", "limiar", "vo2", "ritmo", "recuperacao", "misto"]
FORTES_L, LEVES_L = ["limiar", "vo2", "ritmo"], ["aerobio", "recuperacao", "misto"]
FORTES = set(FORTES_L)
FRAC_FORTE = {"polarizada": (.15, .30), "limiar": (.30, .55), "piramidal": (.25, .45), "alta": (.60, 1.0)}
MIX_FORTE = {"polarizada": [.1, .55, .35], "limiar": [.75, .1, .15], "piramidal": [.5, .3, .2], "alta": [.25, .4, .35]}
MIX_LEVE = {"polarizada": [.75, .15, .10], "limiar": [.6, .1, .3], "piramidal": [.6, .15, .25], "alta": [.3, .2, .5]}
P_SEGUIDOS = {"polarizada": .2, "limiar": .5, "piramidal": .4, "alta": 1.0}
P_RECUP = {"polarizada": .9, "limiar": .6, "piramidal": .7, "alta": .3}
FASE_FORTE = {"geral": [1.3, 1.0, .5], "especifica": [1.0, 1.0, 1.0], "pre": [.8, 1.0, 2.0], "taper": [.7, 1.0, 2.0]}
VOCAB = {"aerobio": ["Aeróbio", "Aeróbia", "A2", "Resistência aeróbia", "Base"],
         "limiar": ["Limiar", "A3", "Limiar anaeróbio", "Tempo"],
         "vo2": ["VO2", "Potência aeróbia", "PA", "Velocidade", "Potência"],
         "ritmo": ["Ritmo de prova", "Ritmo", "Específico", "Tolerância", "Prova"],
         "recuperacao": ["Recuperação", "Técnica", "Regenerativo", "Suave"],
         "misto": ["Misto", "Variado", "Fartlek", "Aeróbio + velocidade"]}
MODOS = ["todas", "algumas", "alguns"]
P_MODO = {"alta": [.6, .3, .1], "baixa": [.1, .45, .45]}
GYM_TIPOS, P_GYM = ["strength", "mobility", "explosive"], [.6, .25, .15]
SAT = 4.0
TIPOS_ATLETA = ["dono", "oposto", "nulo", "misto"]


def peso(dist: int) -> np.ndarray:
    return np.array([.6, .3, .1] if dist <= 100 else [.2, .6, .2] if dist <= 200 else [.1, .4, .5])


def balde(dist: int) -> int:
    return 0 if dist <= 100 else 1 if dist <= 200 else 2


def fase(dt: date, tw: int) -> str:
    """Fase do mesociclo como no gerador 6.0 (taper de `tw` semanas antes de cada prova A)."""
    for a in A_DATAS:
        delta = (a - dt).days
        if 0 <= delta <= tw * 7:
            return "taper"
        if tw * 7 < delta <= (tw + 3) * 7:
            return "pre"
    return "geral" if dt.month in (9, 10, 11) else "especifica"


def _tn(rng, mu, sd, lo, hi):
    while True:
        x = rng.normal(mu, sd)
        if lo <= x <= hi:
            return float(x)


def _ln(rng, med, sig, lo, hi):
    while True:
        x = rng.lognormal(np.log(med), sig)
        if lo <= x <= hi:
            return float(x)


def _pick(rng, xs, p=None):
    return xs[int(rng.choice(len(xs), p=p))]


# ---------------------------------------------------------------- estrutura

def _tamanhos(rng, tam: str) -> list[int]:
    while True:
        ng = _pick(rng, *N_GRUPOS[tam])
        sizes = np.clip(np.rint(rng.lognormal(np.log(12), .5, ng)), 4, 30).astype(int)
        if size_label(int(sizes.sum())) == tam:
            return sizes.tolist()


def _horario(rng, faixa: str) -> dict:
    s = int(_pick(rng, *SESS[faixa]))
    lo, hi = max(0, s - 7), min(BID_MAX[faixa], s // 2)
    bid = lo + (int(rng.binomial(hi - lo, .3)) if hi > lo else 0)
    ndias = s - bid
    folgas = []
    if ndias < 7:
        folgas = [6]
        extra = 6 - ndias
        if extra:
            w = np.array([4, 3, 2, 1, 1, 1.0])
            folgas += [int(x) for x in rng.choice([2, 5, 0, 3, 1, 4], extra, replace=False, p=w / w.sum())]
    dias = [d for d in range(7) if d not in folgas]
    uteis = [d for d in dias if d < 5]
    pool = uteis if len(uteis) >= bid else [d for d in dias if d < 6] if len([d for d in dias if d < 6]) >= bid else dias
    duplos = {int(x) for x in rng.choice(pool, bid, replace=False)} if bid else set()
    tarde = 1 if rng.random() < (.6 if faixa == "elite" else .85) else 0
    slots = []
    for d in dias:
        if d in duplos:
            slots += [(d, 0), (d, 1)]
        elif d >= 5:
            slots.append((d, 0))
        else:
            slots.append((d, tarde))
    return {"sessoes": s, "bidiarios": bid, "folgas": sorted(folgas), "slots": sorted(slots), "turno_hab": tarde}


def _set(reps, dist, inten, stroke, rest, gear=(), papel="modelo"):
    return {"reps": int(max(1, reps)), "dist": int(dist), "int": inten, "stroke": stroke, "rest": int(rest),
            "gear": tuple(gear), "papel": papel}


def _modelo(rng, tipo: str) -> list[dict]:
    est = lambda: _pick(rng, ESTILOS, EST_P)
    out = []
    if tipo == "aerobio":
        for _ in range(int(rng.integers(1, 3))):
            dist = _pick(rng, [100, 200, 400], [.2, .45, .35])
            out.append(_set(round(rng.uniform(1200, 2800) / dist), dist, _pick(rng, ["A1", "A2"]), est(), _pick(rng, [10, 15, 20])))
    elif tipo == "limiar":
        for _ in range(int(rng.integers(1, 3))):
            dist = _pick(rng, [100, 200, 400], [.4, .4, .2])
            out.append(_set(round(rng.uniform(1000, 2400) / dist), dist, "A3", est(), _pick(rng, [10, 15, 20, 30])))
    elif tipo == "vo2":
        pa = rng.random() < .55
        for _ in range(1 + int(rng.random() < .4)):
            if pa:
                out.append(_set(rng.integers(5, 11), _pick(rng, [100, 200], [.6, .4]), "PA", est(), _pick(rng, [20, 30, 40, 45])))
            else:
                out.append(_set(rng.integers(6, 17), _pick(rng, [25, 50]), "MAX", est(), _pick(rng, [45, 60, 90, 120])))
    elif tipo == "ritmo":
        for _ in range(int(rng.integers(1, 3))):
            D = _pick(rng, [50, 100, 200, 400], [.2, .4, .3, .1])
            rd = {50: _pick(rng, [25, 50]), 100: 50, 200: _pick(rng, [50, 100]), 400: _pick(rng, [100, 200])}[D]
            out.append(_set(rng.integers(4, 11), rd, f"P{D}", est(), _pick(rng, [30, 45, 60, 90])))
    elif tipo == "recuperacao":
        for _ in range(int(rng.integers(1, 3))):
            drill = rng.random() < .6
            out.append(_set(rng.integers(6, 13), _pick(rng, [50, 100]), "SUAVE", "drill" if drill else "free", _pick(rng, [10, 15, 20])))
    else:  # misto
        dist = _pick(rng, [200, 400])
        out.append(_set(round(rng.uniform(800, 1600) / dist), dist, _pick(rng, ["A1", "A2"]), est(), 15))
        q = int(rng.integers(4))
        out.append([_set(rng.integers(4, 9), 100, "A3", est(), 15), _set(rng.integers(4, 9), 100, "PA", est(), 30),
                    _set(rng.integers(6, 11), 50, "MAX", est(), 60), _set(rng.integers(3, 7), 200, "PROG", est(), 20)][q])
    return out


def _variar(rng, s: dict) -> dict:
    s = dict(s)
    if rng.random() < .3:
        s["reps"] = max(2, s["reps"] + _pick(rng, [-2, -1, 1, 2]))
    if rng.random() < .3:
        s["rest"] = max(5, s["rest"] + _pick(rng, [-5, 5]))
    if s["stroke"] != "drill" and rng.random() < .1:
        s["stroke"] = _pick(rng, ESTILOS, EST_P)
    return s


def _vol(sets) -> int:
    return sum(s["reps"] * s["dist"] for s in sets)


def _sessao(rng, modelo: list[dict], alvo: float) -> list[dict]:
    aq = _set(1, _pick(rng, [400, 600, 800]), _pick(rng, ["SUAVE", "A1"]), "free", 0, papel="aquecimento")
    main = [dict(_variar(rng, s), papel="modelo", ms=j) for j, s in enumerate(modelo)]
    kick = [_set(rng.integers(4, 9), _pick(rng, [100, 200]), _pick(rng, ["A1", "A2"]), "free", 15, ("legs",), "pernas")] if rng.random() < .6 else []
    pull = [_set(rng.integers(3, 7), _pick(rng, [200, 400]), "A2", "free", 15, ("pullbuoy", "paddles"), "bracos")] if rng.random() < .35 else []
    cool = _set(1, 200, "SUAVE", "free", 0, papel="volta")
    fixo = aq["dist"] + cool["dist"]
    if fixo + _vol(main) + _vol(kick) + _vol(pull) > alvo:
        pull = []
    if fixo + _vol(main) + _vol(kick) > alvo:
        kick = []
    if fixo + _vol(main) > alvo:
        f = max(.4, (alvo - fixo) / max(_vol(main), 1))
        for s in main:
            s["reps"] = max(2, int(round(s["reps"] * f)))
    falta = alvo - fixo - _vol(main) - _vol(kick) - _vol(pull)
    filler = []
    if falta > 300:
        dist = 400 if falta > 1200 else 200
        filler = [_set(round(falta / dist), dist, _pick(rng, ["A1", "A2"]), _pick(rng, ESTILOS, EST_P), 15, papel="enchimento")]
    return [aq, *kick, *main, *filler, *pull, cool]


def _atleta(rng, faixa: str, idade: float, lam_hetero: bool) -> dict:
    tipo = _pick(rng, TIPOS_ATLETA, [.3, .3, .2, .2])
    nulo, elite = tipo == "nulo", faixa == "elite"
    p = {"tipo": tipo, "faixa": faixa, "idade": idade}
    p["gmax"] = [_tn(rng, GMAX_MU[faixa], 2, 0, 8) * (.2 if elite else 1.0) for _ in range(3)]
    tg = sorted(_ln(rng, 28, .6, 7, 90) for _ in range(3))
    p["tau_inversa"] = bool(tipo == "oposto" or (tipo == "misto" and rng.random() < .5))
    p["tau_g"] = tg[::-1] if p["tau_inversa"] else tg
    p["tau_l"] = [_ln(rng, 45, .6, 14, 180) for _ in range(3)]
    u = rng.random()
    lo, hi = (0, 0) if u < .2 else (-.1, 0) if u < .4 else (-.1, .5)
    p["M"] = (rng.uniform(lo, hi, (3, 3)) * (1 - np.eye(3))).tolist()
    p["expoente"] = _tn(rng, 1.07, .03, 1.0, 1.15)
    p["cs"] = _tn(rng, 1.0, .04, .88, 1.12)
    p["wprime"] = _ln(rng, 1.0, .294, .3, 2.5)
    p["desgaste_amp"] = 0.0 if nulo else _tn(rng, .4, .3, 0, 1.5)
    p["semivida_h"] = _ln(rng, 10, .5, 3, 36)
    p["ginasio_ef"] = 0.0 if nulo else _tn(rng, 0, .6, -1.5, 1.5)
    p["fora_turno_ef"] = 0.0 if nulo or rng.random() < .4 else _tn(rng, 0, .5, -1.2, 1.2)
    p["sigma_dia"] = float(rng.uniform(.5, 1.5))
    p["salto"] = float(0.0 if nulo else rng.uniform(.3, 1.5) if tipo == "dono"
                       else rng.uniform(-2, 0) if tipo == "oposto" else rng.uniform(-2, 2))
    if tipo == "oposto":
        g = _tn(rng, -.5, .5, -1.5, .5)
    elif tipo == "misto":
        g = float(rng.uniform(-1.5, 3.0))
    else:
        g = _tn(rng, 2.2, .5, 1.5, 3.0) if elite else _tn(rng, 1.7, .6, 1.0, 2.5)
    p["taper_ganho"] = g
    p["taper_aderencia"] = float(0.0 if nulo else rng.uniform(.7, 1) if tipo == "dono" else rng.uniform(0, 1))
    p["cv_prova"] = float(rng.uniform(.65, .95) if elite else rng.uniform(.9, 1.5))
    p["cv_rep"] = float(rng.uniform(.8, 2.4))
    z = np.clip((p["expoente"] - 1.07) / .03, -2, 2)
    p["serie_nova_escala"] = 0.0 if nulo else float(1 + .25 * z)
    p["sono_sens"] = 0.0 if nulo else _tn(rng, .3, .3, -.2, 1.0)
    p["lam"] = float(rng.uniform(.5, 1.5)) if lam_hetero and not nulo else 1.0
    p["sono_mu"], p["sono_sd"] = float(rng.uniform(6.5, 9)), float(rng.uniform(.4, 1.2))
    p["assid"] = float(rng.uniform(.75, .98))
    p["n_paradas"] = 0 if rng.random() < .2 else int(rng.integers(1, 4))
    p["fato_ef"], p["fato_usa"] = float(rng.uniform(1, 3)), bool(rng.random() < .85)
    prin = _pick(rng, ESTILOS, EST_P)
    pool = list(dict.fromkeys([(prin, 100), (prin, 200), (prin, 50), ("free", 50), ("free", 100), ("free", 200), ("im", 200)]))
    p["provas"] = [pool[i] for i in rng.choice(len(pool), 3, replace=False)]
    return p


def _efeitos(rng) -> dict:
    r = rng.random
    return {
        "combinacao": _pick(rng, ["aditiva", "multiplicativa"]),
        "agua_sd": _ln(rng, .5, .7, .05, 2.5), "agua_rho": float(rng.uniform(0, .85)),
        "grupo_sd_frac": float(rng.uniform(.3, .8)), "manha": float(rng.normal(0, .4)),
        "fadiga_forma": _pick(rng, ["linear", "saturante", "limiar", "nenhuma"], [.3, .3, .25, .15]),
        "fadiga_beta": _ln(rng, .4, .6, .05, 2.0), "fadiga_semivida_h": _ln(rng, 20, .5, 6, 72),
        "fadiga_kappa": float(rng.uniform(.5, 2)), "fadiga_theta": float(rng.uniform(.5, 2)),
        "lambda_hetero": bool(r() < .4),
        "inter_fadiga_sono": bool(r() < .35), "gamma": float(rng.uniform(.1, .4)),
        "inter_sessao_intensidade": bool(r() < .35), "eta": float(rng.uniform(.3, 1.0)),
        "inter_ginasio_forte": bool(r() < .35), "kappa_g": float(rng.uniform(.5, 2)),
        "ginasio_escala": 0.0 if r() < .3 else float(rng.uniform(.3, 1.5)),
        "ginasio_depois_frac": 0.0 if r() < .5 else float(rng.uniform(.3, 1)),
        "sono_escala": 0.0 if r() < .3 else float(rng.uniform(.3, 1.5)), "sono_forma": _pick(rng, ["linear", "limiar"]),
        "desgaste_escala": float(rng.uniform(0, 1.5)), "desgaste_forma": _pick(rng, ["volume", "forte"]),
        "fora_turno_escala": float(rng.uniform(0, 1.5)),
        "serie_nova_sd": float(rng.uniform(0, .8)), "serie_forma": _pick(rng, ["linear", "raiz", "exp"]),
        "ruido": _pick(rng, ["normal", "t"]), "ruido_gl": int(rng.integers(3, 9)), "dia_t": bool(r() < .3),
    }


def _fadiga(ef: dict, phi: float) -> float:
    b, f = ef["fadiga_beta"], ef["fadiga_forma"]
    if f == "linear":
        return b * phi
    if f == "saturante":
        return b * ef["fadiga_kappa"] * (1 - np.exp(-phi / ef["fadiga_kappa"]))
    if f == "limiar":
        return b * max(0.0, phi - ef["fadiga_theta"]) ** 2 / ef["fadiga_theta"]
    return 0.0


def _serie_k(ef: dict, k: np.ndarray) -> np.ndarray:
    f = ef["serie_forma"]
    return k if f == "linear" else 1.7 * np.sqrt(k) if f == "raiz" else 3 * (1 - np.exp(-k / 3))


def _ruido(rng, ef: dict, sd: np.ndarray, t_dist: bool) -> np.ndarray:
    if t_dist:
        gl = ef["ruido_gl"]
        return rng.standard_t(gl, len(sd)) * sd * np.sqrt((gl - 2) / gl)
    return rng.normal(0, 1, len(sd)) * sd


# ---------------------------------------------------------------- clube

def sortear_celula(seed: int) -> dict:
    rng = np.random.default_rng([seed, 0])
    return {"filosofia": _pick(rng, FILOSOFIAS, MIX_FILO), "tamanho": _pick(rng, TAMANHOS, MIX_TAM),
            "densidade": _pick(rng, DENSIDADES, MIX_DENS)}


def clube(seed: int, cell: dict | None = None) -> tuple[dict, dict]:
    cell = dict(cell or sortear_celula(seed))
    filo, tam, dens = cell["filosofia"], cell["tamanho"], cell["densidade"]
    rng = np.random.default_rng([seed, 1])
    ef = _efeitos(np.random.default_rng([seed, 2]))
    sizes = _tamanhos(rng, tam)
    gfaixa = sorted(int(x) for x in rng.choice(4, len(sizes), p=P_FAIXA))

    # clube
    f_club = float(rng.uniform(*FRAC_FORTE[filo]))
    seguidos = bool(rng.random() < P_SEGUIDOS[filo] or f_club > .5)
    recup = bool(rng.random() < P_RECUP[filo] and f_club < 1)
    pl_club = bool(rng.random() < .4)
    p_sem_tempos = float(rng.uniform(.02, .10) if dens == "alta" else rng.uniform(.15, .40))
    typo_rate = float(rng.uniform(.002, .012))
    focus_falta = float(rng.uniform(.05, .6))
    vocab = {t: int(rng.integers(len(VOCAB[t]))) for t in TIPOS}
    frac_reporta = float(rng.uniform(.1, .9))
    repert = {t: [_modelo(rng, t) for _ in range(int(rng.integers(3, 9)))] for t in TIPOS}
    rep_p = {t: rng.dirichlet(np.full(len(repert[t]), 2.0)) for t in TIPOS}
    nova_tab = {}  # (grupo, tipo, modelo, série) -> efeito de série nova

    # atletas
    ats, grupo_de = [], []
    for g, (n, fi) in enumerate(zip(sizes, gfaixa)):
        for _ in range(n):
            i = len(ats)
            r_a = np.random.default_rng([seed, 1000 + i])
            fa = fi
            if r_a.random() < .15:
                fa = int(np.clip(fi + (1 if fi == 0 else -1 if fi == 3 else _pick(r_a, [-1, 1])), 0, 3))
            faixa = FAIXAS[fa]
            idade = float(r_a.uniform(*IDADE[faixa]))
            p = _atleta(r_a, faixa, idade, ef["lambda_hetero"])
            dob = START - timedelta(days=int(round(idade * 365.25)))
            p["dob"], p["idade_2026"] = dob.isoformat(), 2026 - dob.year
            if p["idade_2026"] < 15 or not p["fato_usa"]:
                p["fato_ef"] = 0.0
            p["reporta"] = bool(r_a.random() < frac_reporta)
            p["p_dia"], p["p_sono_nulo"] = float(r_a.uniform(.3, .95)), float(r_a.uniform(0, .3))
            ats.append(p)
            grupo_de.append(g)
    NA = len(ats)
    aid = [f"a{i + 1:03d}" for i in range(NA)]
    A = {k: np.array([p[k] for p in ats], float) for k in
         ("expoente", "cs", "wprime", "desgaste_amp", "semivida_h", "ginasio_ef", "fora_turno_ef", "sigma_dia", "salto",
          "taper_ganho", "taper_aderencia", "cv_prova", "cv_rep", "serie_nova_escala", "sono_sens", "lam", "sono_mu",
          "sono_sd", "assid", "fato_ef")}
    A["t100"] = np.array([T100[p["faixa"]] for p in ats])
    gmax, tau_g, tau_l = (np.array([p[k] for p in ats]) for k in ("gmax", "tau_g", "tau_l"))
    Mt = np.array([p["M"] for p in ats])
    parado = np.zeros((NA, DIAS), bool)
    r_p = np.random.default_rng([seed, 3])
    for i, p in enumerate(ats):
        for _ in range(p["n_paradas"]):
            s0 = int(r_p.integers(0, DIAS))
            parado[i, s0:s0 + int(r_p.integers(3, 22))] = True

    def base(idx, dist, stroke, scm, inten, gear):
        dref, mult = (P_DIST[inten], dist / P_DIST[inten] * 1.02) if inten in P_DIST else (dist, RITMO[inten])
        return (A["t100"][idx] * A["cs"][idx] * (dref / 100.0) ** A["expoente"][idx] * EST_F[stroke]
                * (0.97 if scm else 1.0) * mult * GEAR_F[tuple(gear)])

    # água partilhada pelo clube: AR(1) sobre os turnos (dia × manhã/tarde)
    r_w = np.random.default_rng([seed, 4])
    agua = np.zeros(DIAS * 2)
    for t in range(1, DIAS * 2):
        agua[t] = ef["agua_rho"] * agua[t - 1] + np.sqrt(1 - ef["agua_rho"] ** 2) * ef["agua_sd"] * r_w.normal()
    agua[0] = ef["agua_sd"] * r_w.normal()

    grupos, sessoes = [], []
    for g, (n, fi) in enumerate(zip(sizes, gfaixa)):
        faixa = FAIXAS[fi]
        idx = np.flatnonzero(np.array(grupo_de) == g)
        hor = _horario(rng, faixa)
        f_g = float(np.clip(f_club + rng.normal(0, .05), .15, 1.0))
        mf = rng.dirichlet(30 * np.array(MIX_FORTE[filo]))
        ml = rng.dirichlet(30 * np.array(MIX_LEVE[filo]))
        if not recup:
            ml[1] = 0
        ml = ml / ml.sum()
        tw = int(rng.integers(2, 4) if faixa == "elite" else rng.integers(1, 3))
        modo = _pick(rng, MODOS, P_MODO[dens])
        gdias = 0 if faixa == "11-12" else int(rng.integers(1, 5) if faixa == "elite" else rng.integers(0, 4))
        treino_dias = sorted({d for d, _ in hor["slots"]})
        gym_dias = {int(d): _pick(rng, GYM_TIPOS, P_GYM) for d in rng.choice(treino_dias, min(gdias, len(treino_dias)), replace=False)}
        grp = {"g": g, "nome": f"grupo-{g + 1}", "faixa": faixa, "atletas": idx.tolist(), **hor, "f_forte": f_g,
               "seguidos": bool(seguidos or f_g > .5), "recup": recup, "mix_forte": mf.tolist(), "mix_leve": ml.tolist(),
               "km_sem": KM[faixa] * float(np.clip(rng.lognormal(0, .15), .6, 1.5)), "taper_semanas": tw,
               "taper_vol": float(rng.uniform(.45, .65)), "modo": modo,
               "p_rep": float(rng.uniform(.9, 1) if modo == "todas" else rng.uniform(.5, .9) if modo == "algumas" else rng.uniform(.85, 1)),
               "nucleo": float(rng.uniform(.3, .6)),
               "cron_vies": float(rng.uniform(-.3, 0)), "cron_sd": float(rng.uniform(.05, .2)),
               "cron_dec": float(rng.uniform(.3, .8)), "cron_segundo": bool(rng.random() < .15),
               "gym_dias": gym_dias, "gym_antes": float(rng.uniform(.2, .8))}
        grp["nucleo_mask"] = (rng.random(n) < grp["nucleo"]).tolist()
        grupos.append(grp)
        # sessões planeadas da época
        c, prev = 0.0, False
        ref_m = grp["km_sem"] * 1000 / hor["sessoes"]
        for d in range(DIAS):
            if d in PAUSA_DIAS or d in PROVA_DIAS:
                continue
            dt = START + timedelta(d)
            for wd, turno in hor["slots"]:
                if wd != d % 7 or rng.random() < .03:
                    continue
                fs = fase(dt, tw)
                c += f_g
                if c >= 1 - 1e-9 and (grp["seguidos"] or not prev):
                    w = mf * np.array(FASE_FORTE[fs])
                    tipo = FORTES_L[int(rng.choice(3, p=w / w.sum()))]
                    c -= 1
                    prev = True
                else:
                    tipo = "recuperacao" if recup and prev and rng.random() < .5 else LEVES_L[int(rng.choice(3, p=ml))]
                    prev = False
                k = int(rng.choice(len(repert[tipo]), p=rep_p[tipo]))
                sem = d // 7
                alvo = (ref_m * min(1.0, .75 + .25 * sem / 6) * (.85 if sem % 4 == 3 else 1.0)
                        * (grp["taper_vol"] if fs == "taper" else 1.0) * rng.uniform(.85, 1.15))
                scm = not (pl_club and dt.month in (3, 4, 5, 6, 7, 9))
                sets = _sessao(rng, repert[tipo][k], alvo)
                for s in sets:
                    gr = float(base(idx, s["dist"], s["stroke"], scm, s["int"], s["gear"]).mean())
                    s["sendoff"] = 60 if s["reps"] == 1 else int(max(10, 5 * round((gr + s["rest"]) / 5)))
                escrito = tipo if rng.random() > .05 else _pick(rng, TIPOS)
                foco = None if rng.random() < focus_falta else (
                    VOCAB[escrito][vocab[escrito]] if rng.random() < .8 else _pick(rng, VOCAB[escrito]))
                sessoes.append({"g": g, "d": d, "turno": turno, "tipo": tipo, "modelo": k, "fase": fs, "scm": scm,
                                "sets": sets, "foco": foco, "sem_tempos": bool(rng.random() < p_sem_tempos)})
    sessoes.sort(key=lambda s: (s["d"], s["turno"], s["g"]))
    por_gd: dict = {}
    for k, s in enumerate(sessoes):
        s["k"] = k
        por_gd.setdefault((s["g"], s["d"]), []).append(s)

    # ------------------------------------------------------------ simulação
    rows: dict[str, list] = {x: [] for x in ("k", "blk", "a", "rep", "dist", "stroke", "t", "es", "ei", "er", "g", "aer")}
    races, races_v = [], []
    presentes: dict[int, np.ndarray] = {}
    s_info: dict[int, dict] = {}
    wellness = [[] for _ in range(NA)]
    forma_final = np.zeros(NA)
    usos: dict = {}
    for grp in grupos:
        g, idx = grp["g"], np.array(grp["atletas"])
        n = len(idx)
        rs = np.random.default_rng([seed, 10 + g])
        G, F, phi, last_h = np.zeros((n, 3)), np.zeros(n), 0.0, None
        ref_m = grp["km_sem"] * 1000 / grp["sessoes"]
        nucleo = np.array(grp["nucleo_mask"])
        reporta = np.array([ats[a]["reporta"] for a in idx])
        p_dia = np.array([ats[a]["p_dia"] for a in idx])
        gym_depois = np.zeros(n, bool)
        for d in range(DIAS):
            dt = START + timedelta(d)
            if d in PAUSA_DIAS:
                G -= G / tau_l[idx]
                gym_depois[:] = False
                continue
            st = parado[idx, d]
            G[st] -= G[st] / tau_l[idx][st]
            if d in PROVA_DIAS:
                kind, h = PROVA_DIAS[d], d * 24 + 10
                if last_h is not None:
                    Fr = F * .5 ** ((h - last_h) / A["semivida_h"][idx])
                else:
                    Fr = F
                tap = kind == "A" and fase(dt, grp["taper_semanas"]) == "taper"
                scm = dt.month in (10, 11, 12, 1, 2)
                for j in np.flatnonzero(~st & (rs.random(n) < .85)):
                    a = idx[j]
                    for e in rs.choice(3, 2, replace=False):
                        stroke, dist = ats[a]["provas"][e]
                        b = float(A["t100"][a] * A["cs"][a] * (dist / 100.0) ** A["expoente"][a] * EST_F[stroke] * (0.97 if scm else 1.0))
                        te = A["taper_ganho"][a] * A["taper_aderencia"][a] if tap else 0.0
                        pct = (-(G[j] @ peso(dist)) + Fr[j] - A["salto"][a] - te - A["fato_ef"][a]
                               + rs.normal(0, A["cv_prova"][a]))
                        races.append({"athleteId": aid[a], "date": dt.isoformat(), "distanceM": int(dist), "stroke": stroke,
                                      "course": "scm" if scm else "lcm", "timeS": round(b * (1 + pct / 100), 2)})
                        races_v.append({"prova": kind, "taper": round(float(te), 4), "fato": bool(A["fato_ef"][a] > 0)})
                gym_depois[:] = False
                continue
            hoje = por_gd.get((g, d), [])
            if not hoje:
                gym_depois[:] = False
                continue
            dia = (rs.standard_t(4, n) / np.sqrt(2) if ef["dia_t"] else rs.normal(0, 1, n)) * A["sigma_dia"][idx]
            manha_hoje = any(s["turno"] == 0 for s in hoje)
            sono = np.clip(rs.normal(A["sono_mu"][idx], A["sono_sd"][idx]) - (rs.uniform(.3, 1.0, n) if manha_hoje else 0), 4, 11)
            sono = np.round(sono * 4) / 4
            defice = np.maximum(0, 8 - sono)
            sono_ef = ef["sono_escala"] * A["sono_sens"][idx] * (defice if ef["sono_forma"] == "linear" else 2.0 * (sono < 6.5))
            gtipo = grp["gym_dias"].get(d % 7)
            gym = (rs.random(n) < .85) if gtipo else np.zeros(n, bool)
            dois = len(hoje) == 2
            antes = gym & (rs.random(n) < grp["gym_antes"]) if not dois else np.zeros(n, bool)
            pres_hoje = np.zeros((n, len(hoje)), bool)
            treinou, mb = np.zeros(n, bool), np.zeros((n, 3))
            for si, s in enumerate(hoje):
                h = d * 24 + (8 if s["turno"] == 0 else 17)
                if last_h is not None:
                    F *= .5 ** ((h - last_h) / A["semivida_h"][idx])
                    phi *= .5 ** ((h - last_h) / ef["fadiga_semivida_h"])
                last_h = h
                pres = ~st & (rs.random(n) < A["assid"][idx])
                pres_hoje[:, si] = pres
                k = s["k"]
                presentes[k] = idx[pres]
                fad = _fadiga(ef, phi)
                ruido_g = rs.normal(0, ef["agua_sd"] * ef["grupo_sd_frac"])
                manha = ef["manha"] * (s["turno"] == 0)
                S0 = agua[d * 2 + s["turno"]] + ruido_g + manha
                forte = s["tipo"] in FORTES
                s_info[k] = {"tipo": s["tipo"], "fase": s["fase"], "agua": round(float(agua[d * 2 + s["turno"]]), 4),
                             "ruidoGrupo": round(float(ruido_g), 4), "manha": round(float(manha), 4),
                             "phi": round(float(phi), 4), "fadiga": round(float(fad), 4)}
                # gym antes desta sessão: dia simples (antes) ou 2.ª sessão de um bidiário
                gym_antes_s = antes if not dois else (gym if si == 1 else np.zeros(n, bool))
                g_ef = ef["ginasio_escala"] * A["ginasio_ef"][idx] * (1 + (ef["kappa_g"] if ef["inter_ginasio_forte"] and forte else 0))
                gym_ef = g_ef * gym_antes_s + (ef["ginasio_escala"] * A["ginasio_ef"][idx] * ef["ginasio_depois_frac"] * gym_depois if si == 0 else 0)
                fora = (s["turno"] != grp["turno_hab"]) * ef["fora_turno_escala"] * A["fora_turno_ef"][idx]
                ind_s = F + dia + gym_ef + sono_ef + fora
                fad_a = fad * (1 + ef["gamma"] * defice) if ef["inter_fadiga_sono"] else np.full(n, fad)
                metros = hard_m = 0.0
                cand = []
                tmodelo = [j for j, x in enumerate(s["sets"]) if x["papel"] == "modelo"]
                um = int(rs.choice(tmodelo)) if tmodelo and rs.random() < .85 else -1
                for j, x in enumerate(s["sets"]):
                    vol = x["reps"] * x["dist"]
                    metros += vol
                    mb[pres, balde(x["dist"])] += vol
                    if x["int"] in DURAS:
                        hard_m += vol
                    if s["sem_tempos"] or x["reps"] < 2 or not pres.any():
                        continue
                    pp = (.3 if x["stroke"] == "drill" or x["int"] == "SUAVE" else 1.0)
                    if x["papel"] == "modelo":
                        pt = {"todas": .95, "algumas": 1.0 if j == um else 0.0, "alguns": .8}[grp["modo"]]
                    else:
                        pt = {"todas": .15, "algumas": .05, "alguns": .1}[grp["modo"]]
                    if rs.random() < pt * pp:
                        cand.append(j)
                for j in cand:
                    x = s["sets"][j]
                    m = pres.copy()
                    if grp["modo"] == "alguns":
                        m &= np.where(nucleo, rs.random(n) < .85, rs.random(n) < .15)
                    loc = np.flatnonzero(m)
                    if not len(loc):
                        continue
                    keep = rs.random((len(loc), x["reps"])) < grp["p_rep"]
                    aa, kk = np.nonzero(keep)
                    if not len(aa):
                        continue
                    jl = loc[aa]
                    b = base(idx[jl], x["dist"], x["stroke"], s["scm"], x["int"], x["gear"])
                    rest = np.clip(x["sendoff"] - b, 2, 200)
                    duro = x["int"] in DURAS
                    form = -(G[jl] @ peso(x["dist"]))
                    es = A["lam"][idx[jl]] * (S0 + fad_a[jl]) * (1 + ef["eta"] * duro if ef["inter_sessao_intensidade"] else 1)
                    nova = 0.0
                    if x["papel"] == "modelo":
                        key = (g, s["tipo"], s["modelo"], x["ms"])
                        if key not in nova_tab:
                            nova_tab[key] = float(np.clip(rs.normal(0, ef["serie_nova_sd"]), -1.5, 1.5))
                        nova = nova_tab[key] if usos.get(key, 0) < 2 else 0.0
                    ei = ind_s[jl] + nova * A["serie_nova_escala"][idx[jl]]
                    er = (.3 * _serie_k(ef, kk.astype(float)) * np.maximum(0, 1 - rest / 60) / A["wprime"][idx[jl]]
                          + _ruido(rs, ef, A["cv_rep"][idx[jl]], ef["ruido"] == "t"))
                    if ef["combinacao"] == "aditiva":
                        t = b * (1 + (form + es + ei + er) / 100)
                    else:
                        t = b * (1 + form / 100) * (1 + es / 100) * (1 + ei / 100) * (1 + er / 100)
                    L = len(jl)
                    for name, v in (("k", np.full(L, k)), ("blk", np.full(L, j + 1)), ("a", idx[jl]), ("rep", kk + 1),
                                    ("dist", np.full(L, x["dist"])), ("stroke", np.full(L, x["stroke"], object)), ("t", t),
                                    ("es", es), ("ei", ei), ("er", er), ("g", np.full(L, g)),
                                    ("aer", np.full(L, x["int"] in ("A1", "A2") and x["dist"] >= 200))):
                        rows[name].append(v)
                for x in s["sets"]:
                    if x["papel"] == "modelo":
                        key = (g, s["tipo"], s["modelo"], x["ms"])
                        usos[key] = usos.get(key, 0) + 1
                carga = metros if ef["desgaste_forma"] == "volume" else 2 * hard_m
                F[pres] += ef["desgaste_escala"] * A["desgaste_amp"][idx][pres] * carga / max(ref_m, 1)
                phi += hard_m / 1000
                treinou |= pres
            if treinou.any():
                tr = treinou
                comp = mb[tr] / np.maximum(mb[tr].sum(1, keepdims=True), 1)
                Aa = gmax[idx][tr] * np.minimum(1, SAT * np.maximum(0, comp + np.einsum("nij,nj->ni", Mt[idx][tr], comp)))
                Gt = G[tr]
                G[tr] = Gt + (Aa - Gt) / np.where(Aa > Gt, tau_g[idx][tr], tau_l[idx][tr])
            # gym depois: dia simples (depois) → efeito na 1.ª sessão do dia seguinte
            gym_depois = gym & ~antes & ~dois & pres_hoje.any(1)
            # wellness
            ir = np.flatnonzero(reporta & (pres_hoje.any(1) | gym) & (rs.random(n) < p_dia))
            dois_pres = pres_hoje.sum(1) >= 2
            for j in ir:
                a = idx[j]
                when = None
                if gym[j] and not dois_pres[j] and rs.random() >= .2:
                    when = "before" if (antes[j] or (dois and pres_hoje[j, 1] and not pres_hoje[j, 0])) else "after"
                wellness[a].append({"date": dt.isoformat(),
                                    "sleepHours": None if rs.random() < ats[a]["p_sono_nulo"] else float(np.round(sono[j] * 2) / 2),
                                    "gym": gtipo if gym[j] else None, "gymWhen": when})
        forma_final[idx] = G @ peso(100)

    # ------------------------------------------------------------ saída
    ws = [s for s in sessoes if s["k"] in presentes and len(presentes[s["k"]])]
    wid = {s["k"]: f"w{i + 1:05d}" for i, s in enumerate(ws)}
    workouts = []
    for s in ws:
        blocks = []
        for j, x in enumerate(s["sets"], 1):
            blocks.append({"id": f"b{j}", "type": "warmup" if x["papel"] == "aquecimento" else "recovery" if x["papel"] == "volta" else "main",
                           "rounds": 1, "noSendOff": x["reps"] == 1, "segments": [{
                               "reps": x["reps"], "distanceM": x["dist"], "intensity": x["int"], "sendOffSeconds": x["sendoff"],
                               "fromBlock": False, "gear": list(x["gear"]), "details": [], "splitMarks": [], "stroke": x["stroke"]}],
                           "betweenRounds": None})
        w = {"id": wid[s["k"]], "title": "", "date": (START + timedelta(s["d"])).isoformat(),
             "shift": "morning" if s["turno"] == 0 else "afternoon", "course": "scm" if s["scm"] else "lcm",
             "athleteIds": [aid[a] for a in presentes[s["k"]]], "blocks": blocks, "groups": [grupos[s["g"]]["nome"]]}
        if s["foco"] is not None:
            w["focus"] = s["foco"]
        workouts.append(w)

    R = {x: (np.concatenate(v) if v else np.array([])) for x, v in rows.items()}
    N = len(R["t"])
    rt = np.random.default_rng([seed, 5])
    gg = R["g"].astype(int) if N else np.array([], int)
    vies = np.array([x["cron_vies"] for x in grupos])[gg]
    sd = np.array([x["cron_sd"] for x in grupos])[gg]
    rec = R["t"] + vies + rt.normal(0, 1, N) * sd
    dec = (R["dist"] >= 200) & (rt.random(N) < np.array([x["cron_dec"] for x in grupos])[gg])
    seg = np.array([x["cron_segundo"] for x in grupos])[gg] & R["aer"].astype(bool) & (rt.random(N) < .5)
    rec = np.where(seg, np.round(rec), np.where(dec, np.round(rec, 1), np.round(rec, 2)))
    erro = np.full(N, "", object)
    for i in np.flatnonzero(rt.random(N) < typo_rate):
        kind = _pick(rt, ["minuto", "dezena", "troca", "segundo"])
        t = rec[i]
        if kind == "minuto":
            t = t + 60 if t < 70 or rt.random() < .5 else t - 60
        elif kind == "dezena":
            t = t + 10 if t < 20 or rt.random() < .5 else t - 10
        elif kind == "troca":
            ss = int(t) % 60
            novo = (ss % 10) * 10 + ss // 10
            if ss >= 10 and novo != ss and novo < 60:
                t = t - ss + novo
            else:
                kind, t = "segundo", t + 1
        else:
            t = t + (1 if t < 5 or rt.random() < .5 else -1)
        rec[i], erro[i] = t, kind
    cs = np.rint(rec * 100).astype(int)
    keep_k = np.array([k in wid for k in R["k"]], bool) if N else np.array([], bool)
    logs = []
    for i in np.flatnonzero(keep_k):
        w = wid[int(R["k"][i])]
        st_ = R["stroke"][i]
        logs.append({"id": f"t{len(logs) + 1:06d}", "workoutId": w, "blockId": f"b{int(R['blk'][i])}",
                     "athleteId": aid[int(R["a"][i])], "repNumber": int(R["rep"][i]), "mm": int(cs[i] // 6000),
                     "ss": int(cs[i] % 6000 // 100), "cc": int(cs[i] % 100), "splits": [],
                     "stroke": "" if st_ == "drill" else st_, "pending": False,
                     "recordedAt": (START + timedelta(int(sessoes[int(R["k"][i])]["d"]))).isoformat() + "T00:00:00.000Z"})
    athletes = [{"id": aid[i], "group": grupos[grupo_de[i]]["nome"], "dateOfBirth": ats[i]["dob"], "wellness": wellness[i]}
                for i in range(NA)]
    obs = {"kind": "synthetic", "label": f"gerador {VERSAO}, semente {seed}", "athletes": athletes,
           "workouts": workouts, "timeLogs": logs, "races": races}

    r4 = lambda v: np.round(np.asarray(v, float)[keep_k], 4).tolist()
    atl_v = {}
    for i, p in enumerate(ats):
        q = {k: v for k, v in p.items() if k not in ("provas",)}
        q.update(grupo=grupos[grupo_de[i]]["nome"], provas=[list(e) for e in p["provas"]],
                 taper_efetivo=p["taper_ganho"] * p["taper_aderencia"], forma_final_100=float(forma_final[i]))
        atl_v[aid[i]] = q
    grupos_v = [{k: (v if k != "gym_dias" else {str(a): b for a, b in v.items()}) for k, v in x.items()} for x in grupos]
    verdade = {
        "versao": VERSAO, "semente": seed, "celula": cell,
        "athleteTypes": {aid[i]: p["tipo"] for i, p in enumerate(ats)},
        "truth": {"timeLogs": {"nadadoS": r4(R["t"]), "erro": [str(e) for e in erro[keep_k]],
                               "eSessao": r4(R["es"]), "eIndividual": r4(R["ei"]), "eRep": r4(R["er"])},
                  "races": races_v},
        "efeitos": {"clube": {**ef, "f_forte": f_club, "seguidos": seguidos, "recup": recup, "pl": pl_club,
                              "p_sem_tempos": p_sem_tempos, "typo_rate": typo_rate, "focus_falta": focus_falta,
                              "frac_reporta": frac_reporta, "repertorio": {t: len(v) for t, v in repert.items()}},
                    "grupos": grupos_v, "atletas": atl_v,
                    "sessoes": {wid[k]: v for k, v in s_info.items() if k in wid}},
    }
    return obs, verdade
