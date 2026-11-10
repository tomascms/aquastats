"""Efeitos mistos em log-ritmo (§4.4): intercepto aleatório por atleta + componente de variância por estilo.
`MixedLm` (statsmodels) é o modelo; `Bambi` é o mesmo em Bayes, atrás do extra opcional `[bayes]`. Só usam o passado."""
import warnings

import numpy as np
import pandas as pd
import patsy
import statsmodels.formula.api as smf
from scipy.stats import norm

from ..baselines import COLS, day_number, last_usable_day

Z90 = norm.ppf(0.9)
NUM = ["carga7dM", "historicoGrupo", "semanasHistorico", "logDist"]
CAT = ["sexo", "piscina", "intensidade"]  # `estilo` é o vc_formula (a "categórica" mais próxima de `event`, como nas baselines)
FIXED = " + ".join(NUM + [f"C({c})" for c in CAT])


class _Mixed:
    """Ajuste em expansão por data de origem (`refit_days`), como o GbmCqr. Subclasses dão `_fit(train, target)`
    -> (mu, sd) do log-ritmo nas linhas `target`, ou None se não convergir (linhas ficam NaN: entra o fallback)."""

    MIN_TRAIN = 200
    n_fits = 0
    n_failed = 0

    def __init__(self, refit_days: int = 7):
        self.refit_days = refit_days

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        out = pd.DataFrame(np.nan, index=df.index, columns=COLS)
        d = df.assign(logDist=np.log(df["distância"].astype(float)))
        d = d.assign(pace=np.log(d["timeS"].astype(float)) - d["logDist"])
        day, usable = day_number(df), last_usable_day(df, horizon)
        ok = df["plausible"].to_numpy(dtype=bool)
        d0 = day.min()
        anchor = d0 + self.refit_days * ((usable - d0) // self.refit_days)
        for a in np.unique(anchor[usable >= d0]):
            train = d[ok & (day <= a)]
            if len(train) < self.MIN_TRAIN:
                continue
            seen = np.ones(len(d), dtype=bool)  # categorias nunca vistas no treino: sem previsão
            for c in CAT + ["estilo"]:
                seen &= d[c].isin(train[c].unique()).to_numpy()
            target = d[(anchor == a) & (usable >= d0) & seen]
            if target.empty:
                continue
            self.n_fits += 1
            res = self._fit(train, target)
            if res is None:
                self.n_failed += 1
                continue
            mu, sd = res
            ld = target["logDist"].to_numpy()
            idx = target.index
            out.loc[idx, ["mean", "q50"]] = np.exp(mu + ld)[:, None]
            out.loc[idx, ["lo", "q10"]] = np.exp(mu - Z90 * sd + ld)[:, None]
            out.loc[idx, ["hi", "q90"]] = np.exp(mu + Z90 * sd + ld)[:, None]
        return out

    def _fit(self, train: pd.DataFrame, target: pd.DataFrame):
        raise NotImplementedError


class MixedLm(_Mixed):
    name = "mixedlm"

    def _fit(self, train, target):
        with warnings.catch_warnings():  # "MLE na fronteira" (variância 0) é estimativa válida; falha = `converged` falso
            warnings.simplefilter("ignore")
            try:
                res = smf.mixedlm(f"pace ~ {FIXED}", train, groups=train["atleta"], re_formula="1",
                                  vc_formula={"estilo": "0 + C(estilo)"}).fit(method=["lbfgs", "powell"])
            except Exception:  # ajuste singular / não-finito
                return None
        if not res.converged:
            return None
        x = np.asarray(patsy.build_design_matrices([res.model.data.model_spec], target)[0])
        k = len(res.fe_params)
        beta = res.fe_params.to_numpy()
        re = res.random_effects  # atleta -> BLUP do intercepto (1.º elemento); desconhecido -> 0
        u = target["atleta"].map(lambda g: float(np.asarray(re[g])[0]) if g in re else 0.0).to_numpy()
        var_fe = np.einsum("ij,jk,ik->i", x, res.cov_params().to_numpy()[:k, :k], x)
        var = var_fe + float(np.sum(res.cov_re.to_numpy())) + float(np.sum(res.vcomp)) + res.scale
        if not (np.isfinite(var).all() and (var > 0).all()):  # desenho quase singular
            return None
        return x @ beta + u, np.sqrt(var)


class Bambi(_Mixed):
    """Mesmo modelo em `bambi` (extra `[bayes]`). Não testado com o extra instalado."""

    name = "bambi"

    def __init__(self, refit_days: int = 7, draws: int = 500, tune: int = 500):
        super().__init__(refit_days)
        self.draws, self.tune = draws, tune

    def fit_predict(self, df, horizon):
        try:
            import bambi  # noqa: F401  (import tardio: o extra é opcional)
        except ImportError as e:
            raise ImportError("bambi não está instalado: corre `uv sync --extra bayes`") from e
        return super().fit_predict(df, horizon)

    def _fit(self, train, target):
        import bambi as bmb

        model = bmb.Model(f"pace ~ {FIXED} + (1|atleta) + (0 + C(estilo)|atleta)", train.reset_index(drop=True))
        idata = model.fit(draws=self.draws, tune=self.tune, chains=2, random_seed=0, progressbar=False)
        model.predict(idata, data=target.reset_index(drop=True), kind="response")
        s = idata.posterior_predictive["pace"].stack(s=("chain", "draw")).to_numpy()
        return s.mean(axis=-1), s.std(axis=-1)
