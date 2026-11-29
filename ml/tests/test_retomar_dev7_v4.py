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
    p.write_text("".join(json.dumps({"experiment": e, "status": s, "fase": (f[0] if f else "dev7")}) + "\n"
                         for e, s, *f in estados), encoding="utf-8")
    return p


def test_checar_runs_aceita_so_o_inicio(tmp_path):
    r.checar_runs(_runs(tmp_path, ("ponte", "inicio"), ("v4-v4", "inicio"), ("ponte", "feito")))


def test_checar_runs_ignora_as_linhas_de_afinar(tmp_path):
    r.checar_runs(_runs(tmp_path, ("v4-v4", "feito", "afinar"), ("v4-v4", "aborted", "afinar"), ("v4-v4", "inicio")))


@pytest.mark.parametrize("extra", ["feito", "aborted", "retoma"])
def test_checar_runs_recusa_depois_de_feito_aborted_ou_retoma(tmp_path, extra):
    with pytest.raises(ValueError, match="só a linha inicio"):
        r.checar_runs(_runs(tmp_path, ("v4-v4", "inicio"), ("v4-v4", extra)))


def test_checar_runs_recusa_sem_inicio(tmp_path):
    with pytest.raises(ValueError):
        r.checar_runs(_runs(tmp_path, ("ponte", "inicio")))


def _manifest(d, nome, seeds):
    (d / nome).write_text(json.dumps({"perSeed": [{"seed": s} for s in seeds]}), encoding="utf-8")


def test_cobertas_recusa_semente_em_dois_manifests(tmp_path):
    _manifest(tmp_path, "manifest_1-2.json", [1, 2])
    _manifest(tmp_path, "manifest_3-4.json", [2, 3])
    with pytest.raises(ValueError, match="mais de um manifest"):
        r.cobertas(tmp_path)


def _csvs(d, s, reps, preds, corta=None, falta=None):
    for k, n in (("reps", reps), ("pred", preds), ("ctx", reps)):
        if k == falta:
            continue
        txt = "h\n" + "x\n" * n
        (d / f"{s}_{k}.csv").write_text(txt[:-3] if k == corta else txt, encoding="utf-8")


def _log(d, a, b, linhas):
    (d / f"ponte_{a}-{b}.log").write_text("\n".join(linhas), encoding="utf-8")


def _info(s, reps=3, preds=5):
    return json.dumps({"seed": s, "reps": reps, "predictions": preds})


def test_intactas_seleciona_so_trios_completos(tmp_path):
    for s in (1, 2, 3, 4, 5, 6):
        _csvs(tmp_path, s, 3, 5, corta="pred" if s == 2 else None, falta="ctx" if s == 3 else None)
    # 2: pred truncado; 3: falta ctx; 4: linha final do log cortada; 5: linha que não é JSON; 6: completa
    _log(tmp_path, 1, 6, [_info(1), _info(2), _info(3), "texto de erro", _info(6), '{"seed": 4, "reps": 3, "predi'])
    ok, incompletas = r.intactas(tmp_path, 1, 6)
    assert ok == {1, 6} and sorted(incompletas) == [2, 3]


def test_intactas_recusa_log_em_falta_e_zero_comparaveis(tmp_path):
    with pytest.raises(ValueError, match="log"):
        r.intactas(tmp_path, 1, 6)
    _csvs(tmp_path, 1, 3, 5, corta="reps")
    _log(tmp_path, 1, 6, [_info(1)])
    with pytest.raises(ValueError, match="nenhuma semente comparável"):
        r.intactas(tmp_path, 1, 6)
