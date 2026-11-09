"""Inferência fixada em docs/ml/experiments.md §4.5 / §4.5.1."""
import numpy as np
import pandas as pd
from scipy import stats
from statsmodels.stats.multitest import multipletests
from statsmodels.tsa.stattools import acovf

FIRST_DATE = pd.Timestamp("2025-09-01")


def week_index(dates) -> np.ndarray:
    """N1: semanas inteiras desde 2025-09-01."""
    return ((pd.to_datetime(pd.Series(dates)) - FIRST_DATE).dt.days // 7).to_numpy()


def cluster_bootstrap_bca(delta, clusters, iterations: int = 2000, seed: int = 0, alpha: float = 0.05):
    """IC BCa da média de delta (reps com peso igual), reamostrando atletas; aceleração por jackknife sobre atletas."""
    delta = np.asarray(delta, float)
    _, inv = np.unique(np.asarray(clusters), return_inverse=True)
    s, n = np.bincount(inv, delta), np.bincount(inv).astype(float)
    k, theta = len(n), delta.mean()
    idx = np.random.default_rng(seed).integers(0, k, (iterations, k))
    boot = s[idx].sum(1) / n[idx].sum(1)
    jack = (s.sum() - s) / (n.sum() - n)
    d = jack.mean() - jack
    z0 = stats.norm.ppf(np.clip(np.mean(boot < theta), 1 / (iterations + 1), iterations / (iterations + 1)))
    a = np.sum(d ** 3) / (6 * np.sum(d ** 2) ** 1.5) if np.any(d) else 0.0
    zs = stats.norm.ppf([alpha / 2, 1 - alpha / 2])
    lo, hi = np.quantile(boot, stats.norm.cdf(z0 + (z0 + zs) / (1 - a * (z0 + zs))))
    return float(theta), float(lo), float(hi)


def dm_hln(diff, week, h: int = 1) -> tuple[float, float]:
    """Série semanal única: média das diferenças de perda por índice de semana (peso igual por rep), ordenada.
    Newey-West (Bartlett, ⌊T^(1/3)⌋ desfasamentos) + correção HLN; p bicaudal de t(T-1)."""
    d = pd.Series(np.asarray(diff, float)).groupby(np.asarray(week)).mean().sort_index().to_numpy()
    T = len(d)
    L = int(np.floor(T ** (1 / 3)))
    g = acovf(d, demean=True, adjusted=False, fft=False)
    lrv = g[0] + 2 * sum((1 - k / (L + 1)) * g[k] for k in range(1, L + 1))
    stat = d.mean() / np.sqrt(lrv / T) * np.sqrt((T + 1 - 2 * h + h * (h - 1) / T) / T)
    return float(stat), float(2 * stats.t.sf(abs(stat), T - 1))


def holm(pvalues) -> np.ndarray:
    return multipletests(pvalues, method="holm")[1]
