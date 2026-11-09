import numpy as np

from aquastats_ml.stats import cluster_bootstrap_bca, dm_hln, holm


def _sim(rng, n_ath=40, reps=10, sd_ath=2.0):
    ath = np.repeat(np.arange(n_ath), reps)
    return rng.normal(0, sd_ath, n_ath)[ath] + rng.normal(0, 1, n_ath * reps) + 1.0, ath


def test_bca_contains_true_mean_and_clusters_by_athlete():
    rng = np.random.default_rng(3)
    d, ath = _sim(rng)
    m, lo, hi = cluster_bootstrap_bca(d, ath, iterations=1000)
    assert np.isclose(m, d.mean()) and lo < 1.0 < hi
    _, lo_i, hi_i = cluster_bootstrap_bca(d, np.arange(len(d)), iterations=1000)  # i.i.d.
    assert hi - lo > 1.5 * (hi_i - lo_i)
    assert cluster_bootstrap_bca(d, ath, iterations=300) == cluster_bootstrap_bca(d, ath, iterations=300)


def test_dm_hln_matches_reference():
    from scipy import stats
    d = np.array([1.2, 0.4, -0.3, 0.9, 1.5, 0.2, 0.8, -0.1, 1.1, 0.6, 0.3, 1.0])
    week = np.arange(12) + 3  # 1 rep por semana
    T = 12
    L = int(np.floor(T ** (1 / 3)))  # 2
    e = d - d.mean()
    g = [np.sum(e[k:] * e[:T - k]) / T for k in range(L + 1)]
    lrv = g[0] + 2 * sum((1 - k / (L + 1)) * g[k] for k in range(1, L + 1))
    stat = d.mean() / np.sqrt(lrv / T) * np.sqrt((T - 1) / T)
    p = 2 * stats.t.sf(abs(stat), T - 1)
    s, pv = dm_hln(d, week)
    assert abs(s - stat) < 1e-9 and abs(pv - p) < 1e-9


def test_dm_hln_pools_reps_by_week_and_orders_by_index():
    d = np.array([1.0, 3.0, 2.0, 5.0, 4.0, 6.0, 7.0, 8.0])
    week = np.array([1, 1, 0, 2, 3, 3, 4, 5])  # fora de ordem, reps desiguais
    a = dm_hln(d, week)
    ordem = np.array([5, 0, 1, 2, 3, 4, 6, 7])
    assert np.allclose(a, dm_hln(d[ordem], week[ordem]))
    assert np.allclose(a, dm_hln(np.array([2.0, 2.0, 5.0, 5.0, 7.0, 8.0]), np.arange(6)))


def test_dm_hln_null_is_not_significant():
    d = np.random.default_rng(7).normal(0, 1, 60)
    assert dm_hln(d, np.arange(60))[1] > 0.05


def test_holm_order():
    assert np.allclose(holm([0.01, 0.04, 0.03]), [0.03, 0.06, 0.06])
