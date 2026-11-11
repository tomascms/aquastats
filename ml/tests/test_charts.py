import xml.etree.ElementTree as ET

from aquastats_ml import charts


def test_advantage_sign_matches_recorded_results():
    groups = {label: cells for label, _, cells in charts.advantage_rows()}
    # H1 grava v1 − baseline (−4,93 em arranque): o gráfico mostra a vantagem do v1, +4,93, com o IC invertido.
    c, v, lo, hi = groups["H1 · vs «devia fazer»"][0]
    assert c == "arranque" and round(v, 2) == 4.93 and lo < v < hi
    # H2 grava candidato − v1 (+5,11 em arranque): fica igual.
    assert round(groups["H2 · LightGBM quantis + CQR"][0][1], 2) == 5.11


def test_main_writes_valid_svgs(tmp_path):
    paths = charts.main(["--out", str(tmp_path)])
    for p in paths:
        assert ET.fromstring(p.read_text(encoding="utf-8")).tag.endswith("svg")
    assert "0,617" in (tmp_path / "cobertura.svg").read_text(encoding="utf-8")
