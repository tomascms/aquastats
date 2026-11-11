import numpy as np
import pandas as pd
from scipy import stats as sst

from aquastats_ml.metrics import (by_group, coverage, crps_from_quantiles, mape, pinball, pit, pit_ks_p,
                                  reliability_table)


def test_pinball_known_values():
    y = np.array([10.0, 10.0])
    assert np.allclose(pinball(y, np.array([8.0, 12.0]), 0.9), [0.9 * 2, 0.1 * 2])
    assert np.allclose(pinball(y, y, 0.5), 0)
    assert np.isclose(mape(np.array([10.0, 20.0]), np.array([11.0, 18.0])), 10.0)


def test_crps_is_two_times_mean_pinball_over_three_quantiles():
    y = np.array([10.0, 20.0])
    q10, q50, q90 = np.array([8.0, 15.0]), np.array([9.0, 21.0]), np.array([12.0, 30.0])
    exp = 2 * (pinball(y, q10, .1) + pinball(y, q50, .5) + pinball(y, q90, .9)) / 3
    assert np.allclose(crps_from_quantiles(y, q10, q50, q90), exp)
    p = np.array([9.0, 25.0])  # só pontual: 3 quantis iguais -> erro absoluto
    assert np.allclose(crps_from_quantiles(y, p, p, p), np.abs(y - p))


def test_coverage_and_groups_skip_small_n():
    assert coverage(np.array([1, 5, 9]), np.array([0, 0, 0]), np.array([6, 6, 6])) == 2 / 3
    df = pd.DataFrame({"g": ["a"] * 200 + ["b"] * 199, "v": 1.0})
    out = by_group(df, ["g"], lambda d: d["v"].mean(), min_n=200)
    assert list(out["g"]) == ["a"] and list(out["n"]) == [200]


def test_pit_uniform_for_true_model():
    rng = np.random.default_rng(1)
    mean, sd, df = 100.0, 5.0, 6
    y = mean + sd * rng.standard_t(df, 2000)
    u = pit(y, mean, sd, df)
    assert pit_ks_p(u) > 0.01
    assert pit_ks_p(pit(y + 10, mean, sd, df)) < 0.01
    rt = reliability_table(u, [0.5, 0.8])
    assert np.allclose(rt["observed"], rt["nominal"], atol=0.04)
    assert np.isclose(sst.t.cdf(0, 3), pit(np.array([0.0]), 0.0, 1.0, 3)[0])
