"""Plantador de desenvolvimento do explorador (Task 14): efeitos de teste escritos pelo construtor, só para tune5.

Mesma interface que o módulo selado (pré-registo v3, Adenda A3 (ii)); os efeitos estão em `efeitos_dev.json`. Não tem
nada da lista selada. Condições por `variavel` (colunas do gerador, como o plantador pode usar):
dia_semana (qua…), treino_anterior (sim), posicao (6+), dias_desde_prova (1-3), dia_semana×turno (sex×tarde),
descanso ([a; b) no `descanso` do gerador), ginasio_antes (sim), grupo (int), fora_do_catalogo (dia do mês ≤ 5).
Só nas reps de treino.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

DIAS = ("seg", "ter", "qua", "qui", "sex", "sab", "dom")
PROVAS = np.array(sorted({"2025-12-13", "2026-03-14", "2026-07-18", "2025-10-18", "2025-11-15", "2026-01-17", "2026-02-14",
                          "2026-04-25", "2026-05-23", "2026-06-20"}), dtype="datetime64[D]")  # gerador6.A_DATAS ∪ B_DATAS


def carregar(caminho_json):
    return json.loads(Path(caminho_json).read_text(encoding="utf-8"))


def _mascara(df: pd.DataFrame, e: dict) -> np.ndarray:
    data = pd.to_datetime(pd.Series(df["data"])).reset_index(drop=True)
    a = df["atleta"].to_numpy()
    treino = ~df["serie_prova"].astype(bool).to_numpy()
    v, n = e["variavel"], e["nivel"]
    if v == "dia_semana":
        m = data.dt.day_of_week.map(dict(enumerate(DIAS))).to_numpy() == n
    elif v == "dia_semana×turno":
        d, t = n.split("×")
        m = (data.dt.day_of_week.map(dict(enumerate(DIAS))).to_numpy() == d) & (df["turno"].to_numpy() == t)
    elif v == "treino_anterior":
        k = pd.DataFrame({"a": a, "d": data, "m": (df["turno"].to_numpy() == "manha") & treino})
        manha = k.groupby(["a", "d"])["m"].transform("any").to_numpy()
        m = (df["turno"].to_numpy() == "tarde") & manha
    elif v == "posicao":
        m = df["rep"].to_numpy() >= 6
    elif v == "dias_desde_prova":
        dd = data.to_numpy().astype("datetime64[D]")
        i = np.searchsorted(PROVAS, dd, side="left") - 1
        dias = np.where(i >= 0, (dd - PROVAS[np.maximum(i, 0)]).astype(float), np.nan)
        m = (dias >= 1) & (dias <= 3)
    elif v == "descanso":
        lo, hi = n
        m = (df["descanso"].to_numpy(float) >= lo) & (df["descanso"].to_numpy(float) < hi)
    elif v == "ginasio_antes":
        m = df["ginasio_antes"].astype(bool).to_numpy()
    elif v == "grupo":
        m = np.asarray(df.attrs["verdade"]["grupo"])[a] == n
    elif v == "fora_do_catalogo":
        m = data.dt.day.to_numpy() <= 5
    else:
        raise ValueError(v)
    if e["atletas"] is not None:
        m = m & np.isin(a, e["atletas"])
    return m & treino


def plantar(df, verdade, semente):
    soma = np.zeros(len(df))
    for e in verdade:
        soma += _mascara(df, e) * e["pct"]
    df["tempo"] = df["tempo"].to_numpy(float) * (1 + soma / 100)
    return df


def verdade_selada(df, verdade, semente):
    out = []
    for e in verdade:
        m = _mascara(df, e)
        atl = {int(x) for x in np.unique(df["atleta"].to_numpy()[m])}
        out.append({"id": e["id"], "tipo": e["tipo"], "variavel": e["variavel"], "ambito": e["ambito"],
                    "sinal": int(np.sign(e["pct"])), "atletas": atl, "tamanho": {x: float(e["pct"]) for x in atl}})
    return out


def nao_plantaveis(verdade):
    return sum(e["variavel"] == "fora_do_catalogo" for e in verdade)
