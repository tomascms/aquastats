"""Funções puras da retoma de dev7 do v4 (ml/scripts/retomar_dev7_v4.py): sem ponte, sem dados reais."""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("retomar_dev7_v4", SCRIPTS / "retomar_dev7_v4.py")
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

SEEDS = list(range(21001, 21985))
MORTAS = [(21083, 21164), (21247, 21328), (21329, 21410), (21821, 21902)]


def _cobertas(sem=MORTAS):
    mortas = {s for a, b in sem for s in range(a, b + 1)}
    return set(SEEDS) - mortas


def test_por_cobrir_da_as_4_gamas_mortas():
    assert r.por_cobrir(SEEDS, _cobertas()) == MORTAS


def test_por_cobrir_recusa_gama_parcial_e_semente_fora():
    parcial = _cobertas() - {21001}
    with pytest.raises(ValueError, match="parcialmente"):
        r.por_cobrir(SEEDS, parcial)
    with pytest.raises(ValueError, match="fora de dev7"):
        r.por_cobrir(SEEDS, _cobertas() | {99999})


def test_partes_contiguas_sem_buracos_nem_sobreposicao():
    for a, b in MORTAS:
        p = r.partes(a, b)
        assert len(p) == 3 and p[0][0] == a and p[-1][1] == b
        assert all(q[0] == o[1] + 1 for o, q in zip(p, p[1:]))
    assert r.partes(21083, 21164) == [(21083, 21110), (21111, 21137), (21138, 21164)]


def _runs(tmp_path, *estados):
    p = tmp_path / "runs.jsonl"
    p.write_text("".join(json.dumps({"experiment": e, "status": s}) + "\n" for e, s in estados), encoding="utf-8")
    return p


def test_checar_runs_aceita_so_o_inicio(tmp_path):
    r.checar_runs(_runs(tmp_path, ("ponte", "inicio"), ("v4-v4", "inicio"), ("ponte", "feito")))


@pytest.mark.parametrize("extra", ["feito", "aborted", "retoma"])
def test_checar_runs_recusa_depois_de_feito_aborted_ou_retoma(tmp_path, extra):
    with pytest.raises(ValueError, match="só a linha inicio"):
        r.checar_runs(_runs(tmp_path, ("v4-v4", "inicio"), ("v4-v4", extra)))


def test_checar_runs_recusa_sem_inicio(tmp_path):
    with pytest.raises(ValueError):
        r.checar_runs(_runs(tmp_path, ("ponte", "inicio")))
