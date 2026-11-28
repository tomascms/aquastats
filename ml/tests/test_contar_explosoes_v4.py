"""contar_explosoes_v4.contagens: os limiares de 3×, 10× e 100× contam dos dois lados e o MAPE ignora as NaN."""
import importlib.util
import sys
from pathlib import Path

import pandas as pd

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"


def test_contagens():
    sys.path.insert(0, str(SCRIPTS))  # o script importa torneio_v4, ao lado
    spec = importlib.util.spec_from_file_location("contar_explosoes_v4", SCRIPTS / "contar_explosoes_v4.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    media = pd.Series([10.0, 31.0, 3.0, 0.9, 1001.0, float("nan")])  # razões 1, 3,1, 0,3, 0,09, 100,1 e sem previsão
    c = m.contagens(media, pd.Series([10.0] * 6))
    assert {k: v for k, v in c.items() if k != "mape"} == {"n": 5, "gt3": 4, "acima3": 2, "abaixo3": 2, "gt10": 2, "gt100": 1}
    assert abs(c["mape"] - (0 + 210 + 70 + 91 + 9910) / 5) < 1e-9
