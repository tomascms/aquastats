import json

import numpy as np
import pandas as pd

from aquastats_ml.fidelity import TERMS, fidelity


def test_fidelity_perfect_on_additive_model():
    rng = np.random.default_rng(0)
    rows = []
    for seed in (1, 2, 3):
        scale = rng.permutation([0.5, 1, 2, 4, 8, 16]) * 0.01  # escalas distintas: ordem de importância conhecida
        f = rng.normal(size=(400, 6)) * scale
        for r in f:
            rows.append({"cell": "tipico", "seed": seed, "preditor": "v1.0.1", "horizonte": "dia",
                         "mean": float(np.exp(r.sum())), "factors": json.dumps(dict(zip(TERMS, r)))})
    out = fidelity(pd.DataFrame(rows))
    assert out["n"] == 3 and out["median"] >= 0.95


def test_fidelity_drops_when_target_unrelated_to_factors():
    rng = np.random.default_rng(1)
    rows = []
    for seed in range(8):
        scale = rng.permutation([0.5, 1, 2, 4, 8, 16]) * 0.01
        f = rng.normal(size=(400, 6)) * scale
        for r in f:
            rows.append({"cell": "tipico", "seed": seed, "preditor": "v1.0.1", "horizonte": "dia",
                         "mean": float(np.exp(rng.normal() * 0.05)), "factors": json.dumps(dict(zip(TERMS, r)))})
    assert fidelity(pd.DataFrame(rows))["median"] < 0.7
