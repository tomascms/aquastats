"""Métricas por rep (arrays elemento a elemento); quem chama agrega. CRPS como em docs/ml/experiments.md §4.5."""
import numpy as np
import pandas as pd
from scipy import stats

TAUS = (0.1, 0.5, 0.9)


def mape(y, pred) -> float:
    y, pred = np.asarray(y, float), np.asarray(pred, float)
    return float(np.mean(np.abs(pred - y) / y) * 100)


def pinball(y, q, tau: float) -> np.ndarray:
    d = np.asarray(y, float) - np.asarray(q, float)
    return np.maximum(tau * d, (tau - 1) * d)


def crps_from_quantiles(y, q10, q50, q90) -> np.ndarray:
    """2 x média do pinball em τ ∈ {0,1; 0,5; 0,9}; com os 3 quantis iguais dá o erro absoluto."""
    return 2 * np.mean([pinball(y, q, t) for q, t in zip((q10, q50, q90), TAUS)], axis=0)


def coverage(y, lo, hi) -> float:
    y = np.asarray(y, float)
    return float(np.mean((y >= np.asarray(lo)) & (y <= np.asarray(hi))))


def pit(y, mean, sd, df) -> np.ndarray:
    return stats.t.cdf((np.asarray(y, float) - mean) / sd, df)


def pit_ks_p(u) -> float:
    return float(stats.kstest(u, "uniform").pvalue)


def reliability_table(u, levels) -> pd.DataFrame:
    """Cobertura observada dos intervalos centrais nominais, a partir do PIT."""
    u = np.asarray(u, float)
    return pd.DataFrame({"nominal": list(levels), "observed": [float(np.mean(np.abs(u - 0.5) <= p / 2)) for p in levels]})


def by_group(df: pd.DataFrame, keys: list[str], fn, min_n: int = 200) -> pd.DataFrame:
    """fn(sub-df) por grupo; grupos com n < min_n ficam de fora (só relatados à parte)."""
    rows = [{**dict(zip(keys, k if isinstance(k, tuple) else (k,))), "n": len(s), "value": fn(s)}
            for k, s in df.groupby(keys) if len(s) >= min_n]
    return pd.DataFrame(rows, columns=[*keys, "n", "value"])
