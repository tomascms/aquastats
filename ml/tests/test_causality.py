import pandas as pd

from aquastats_ml.baselines import MovingAverage, _empty
from aquastats_ml.causality import check_causality
from test_baselines import make_df


class Peeker:
    """Lê o tempo do dia seguinte do mesmo atleta (fuga)."""
    name = "peeker"

    def fit_predict(self, df, horizon):
        out = _empty(df)
        nxt = df.groupby("atleta")["timeS"].shift(-1)
        out["mean"] = nxt
        return out


class SameDay:
    """Média dos tempos de todas as reps do mesmo atleta e dia, incluindo a própria (corrida no mesmo dia)."""
    name = "sameday"

    def fit_predict(self, df, horizon):
        out = _empty(df)
        out["mean"] = df.groupby(["atleta", "data"])["timeS"].transform("mean")
        return out


def test_causality_catches_a_peeking_model():
    assert check_causality(Peeker(), make_df(n_days=20), "dia")


def test_causality_catches_same_day_race():
    # proxy: média do dia inclui o próprio tempo; a exportação não tem provas (races), logo não há corrida real
    assert check_causality(SameDay(), make_df(n_days=20), "dia")


def test_causality_clean_model_and_small_data():
    assert check_causality(MovingAverage(), make_df(n_days=20), "dia") == []
    assert check_causality(Peeker(), make_df(n_days=3), "dia") == []
