"""Funções puras da recontagem das fugas de dev7 (ml/scripts/adenda_fugas_dev7_v4.py): sem processos, sem dados reais."""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("adenda_fugas_dev7_v4", SCRIPTS / "adenda_fugas_dev7_v4.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

SEEDS = [1, 2, 3, 4]


def _pred(tempo, dia):
    return {"fugasTempo": tempo, "fugasAtletas": {"rep": 99, "dia": dia}}


def _manifest(d, nome, seeds):
    e = [{"seed": s, "preditores": {"v3.0": _pred(1, 2), "v4.0": _pred(0, 0)}} for s in seeds]
    (d / f"manifest_{nome}.json").write_text(json.dumps({"perSeed": e}), encoding="utf-8")


def _fugas(d, nome, seeds):
    e = [{"seed": s, "preditores": {"v3.0": {"rep": 5, "segundos": 1}, "v4.0": {"rep": 0, "segundos": 1}}} for s in seeds]
    (d / f"fugas-rep_{nome}.json").write_text(json.dumps({"perSeed": e}), encoding="utf-8")


def test_somar_usa_rep_novo_e_tempo_dia_dos_manifests(tmp_path):
    _manifest(tmp_path, "1-2", [1, 2])
    _manifest(tmp_path, "3-4", [3, 4])
    _fugas(tmp_path, "1-4", SEEDS)
    f = m.somar(tmp_path, SEEDS)
    assert f["B"] == {"tempo": 4, "rep": 20, "dia": 8, "total": 32}  # o 99 antigo de rep não entra
    assert f["v4"] == {"tempo": 0, "rep": 0, "dia": 0, "total": 0}


def test_somar_recusa_semente_em_falta_ou_repetida(tmp_path):
    _manifest(tmp_path, "1-3", [1, 2, 3])
    _fugas(tmp_path, "1-4", SEEDS)
    with pytest.raises(ValueError, match="sem manifest"):
        m.somar(tmp_path, SEEDS)
    _manifest(tmp_path, "4-4", [4])
    _manifest(tmp_path, "3-3", [3])
    with pytest.raises(ValueError, match="mais de um manifest"):
        m.somar(tmp_path, SEEDS)
    (tmp_path / "manifest_3-3.json").unlink()
    _fugas(tmp_path, "1-1", [1])
    with pytest.raises(ValueError, match="mais de um fugas-rep"):
        m.somar(tmp_path, SEEDS)
    (tmp_path / "fugas-rep_1-4.json").unlink()
    (tmp_path / "fugas-rep_1-1.json").unlink()
    _fugas(tmp_path, "1-3", [1, 2, 3])
    with pytest.raises(ValueError, match="sem fugas-rep"):
        m.somar(tmp_path, SEEDS)


def _crit(leaks, dmape, p=0.001):
    return {"leaks": leaks, "c0": leaks == 0, "dmape": dmape, "lo": dmape - 0.1, "hi": dmape + 0.05, "c1": True,
            "dm": {"stat": -3.0, "p": p}, "cells": {"a|b|c": -0.1}, "falhadas": [], "c3": True, "cobertura": 0.8, "c4": True}


def _tot(v4, b):
    return {"v4": {"total": v4, "tempo": 0, "rep": v4, "dia": 0}, "B": {"total": b, "tempo": 0, "rep": b, "dia": 0}}


def test_montar_so_muda_leaks_e_c0_e_escolhe_o_maior_ganho():
    crit = {"v4": _crit(0, -0.5), "B": _crit(161, -0.3)}
    d, vai = m.montar(crit, _tot(0, 0))
    assert vai == "v4"  # os dois passam, o ΔMAPE mais negativo vai
    assert d["B"]["criteria"]["leaks"] == 0 and d["B"]["criteria"]["c0"] is True
    assert d["B"]["criteria"]["dmape"] == -0.3 and d["B"]["criteria"]["dm"] == crit["B"]["dm"]
    assert crit["B"]["leaks"] == 161  # a entrada não é mudada
    _, vai = m.montar({"v4": _crit(0, -0.2), "B": _crit(161, -0.6)}, _tot(0, 0))
    assert vai == "B"
    d, vai = m.montar(crit, _tot(0, 3))
    assert vai == "v4" and not d["B"]["ganho"]
    _, vai = m.montar(crit, _tot(2, 3))
    assert vai is None


def _cenario(tmp_path, decisao=None, runs=""):
    res, d = tmp_path / "res", tmp_path / "dev7"
    res.mkdir()
    d.mkdir()
    for n in ("v4-dev7-v4", "v4-dev7-B"):
        (res / f"{n}.json").write_text("{}", encoding="utf-8")
    (res / "v4-dev7-decisao.json").write_text(json.dumps(decisao or {"confirm7": None}), encoding="utf-8")
    for s in SEEDS:
        (d / f"{s}.json").write_text("{}", encoding="utf-8")
    _manifest(d, "1-4", SEEDS)
    runs_p = tmp_path / "runs.jsonl"
    runs_p.write_text(runs, encoding="utf-8")
    return runs_p, res, d


def test_checar_aceita_o_estado_inicial(tmp_path):
    runs, res, d = _cenario(tmp_path, runs=json.dumps({"experiment": "v4-v4"}) + "\n")
    m.checar(runs, res, d, SEEDS)


@pytest.mark.parametrize("kw,msg", [
    ({"runs": json.dumps({"experiment": "v4-fugas"}) + "\n"}, "uso único"),
    ({"decisao": {"confirm7": None, "adenda": {}}}, "já tem adenda"),
    ({"decisao": {"confirm7": "v4"}}, "confirm7 não é nulo"),
])
def test_checar_recusa(tmp_path, kw, msg):
    runs, res, d = _cenario(tmp_path, **kw)
    with pytest.raises(ValueError, match=msg):
        m.checar(runs, res, d, SEEDS)


def test_checar_recusa_recontagem_existente(tmp_path):
    runs, res, d = _cenario(tmp_path)
    _fugas(d, "1-4", SEEDS)
    with pytest.raises(ValueError, match="já existem"):
        m.checar(runs, res, d, SEEDS)
