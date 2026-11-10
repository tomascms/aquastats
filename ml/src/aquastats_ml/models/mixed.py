"""Efeitos mistos em log-ritmo (§4.4, H3): interceptos aleatórios cruzados por atleta e por prova (a exportação não
tem coluna de prova: prova = estilo × distância, a chave das baselines). `MixedLm` (statsmodels) é o modelo; `Bambi`
é o mesmo em Bayes, atrás do extra opcional `[bayes]`. Só usam o passado."""
import warnings

import numpy as np
import pandas as pd
import patsy
import statsmodels.formula.api as smf
from scipy.stats import norm
from statsmodels.tools.sm_exceptions import ConvergenceWarning

from ..baselines import COLS, day_number, last_usable_day

Z90 = norm.ppf(0.9)
NUM = ["carga7dM", "historicoGrupo", "semanasHistorico", "logDist"]
CAT = ["sexo", "piscina", "intensidade"]
FIXED = " + ".join(NUM + [f"C({c})" for c in CAT])
BOUNDARY = "The MLE may be on the boundary"  # variância 0 é estimativa válida; os outros ConvergenceWarning contam-se
FIT_ERRORS = (np.linalg.LinAlgError, ValueError, FloatingPointError)  # o resto é bug e propaga


class _Mixed:
    """Ajuste em expansão por data de origem. Valores fixos, não afinados (sem tuning; sementes de desenvolvimento
    por usar): MIN_TRAIN = 200 linhas e refit_days = 7. Subclasses dão `_fit(train, target)` -> (mu, sd) do log-ritmo
    nas linhas `target`, ou None se falhar (linhas ficam NaN: entra o fallback). Contadores: n_fits, n_failed,
    n_convergence_warnings."""

    MIN_TRAIN = 200

    def __init__(self, refit_days: int = 7):
        self.refit_days = refit_days
        self.n_fits = self.n_failed = self.n_convergence_warnings = 0

    def fit_predict(self, df: pd.DataFrame, horizon: str) -> pd.DataFrame:
        out = pd.DataFrame(np.nan, index=df.index, columns=COLS)
        d = df.assign(logDist=np.log(df["distância"].astype(float)), prova=df["estilo"] + "_" + df["distância"].astype(str))
        d = d.assign(pace=np.log(d["timeS"].astype(float)) - d["logDist"])
        day, usable = day_number(df), last_usable_day(df, horizon)
        feat_ok = d[NUM + CAT + ["pace"]].notna().all(axis=1).to_numpy()  # linhas com NaN: sem treino nem previsão
        ok = df["plausible"].to_numpy(dtype=bool) & feat_ok
        d0 = day.min()
        anchor = d0 + self.refit_days * ((usable - d0) // self.refit_days)
        for a in np.unique(anchor[usable >= d0]):
            train = d[ok & (day <= a)]
            if len(train) < self.MIN_TRAIN:
                continue
            seen = feat_ok.copy()  # categorias fixas nunca vistas no treino: sem previsão
            for c in CAT:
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
            with np.errstate(over="ignore"):
                q = np.exp(np.column_stack([mu, mu - Z90 * sd, mu + Z90 * sd]) + ld[:, None])
            fin = np.isfinite(q).all(axis=1) & (q > 0).all(axis=1)  # sd enorme (desenho quase singular): sem previsão
            idx = target.index[fin]
            out.loc[idx, ["mean", "q50"]] = q[fin, :1]
            out.loc[idx, ["lo", "q10"]] = q[fin, 1:2]
            out.loc[idx, ["hi", "q90"]] = q[fin, 2:]
        return out

    def _fit(self, train: pd.DataFrame, target: pd.DataFrame):
        raise NotImplementedError


class MixedLm(_Mixed):
    name = "mixedlm"

    def _fit(self, train, target):
        train = train.assign(_g=0)  # um só grupo: atleta e prova entram como componentes de variância cruzados
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            try:
                res = smf.mixedlm(f"pace ~ {FIXED}", train, groups=train["_g"],
                                  vc_formula={"atleta": "0 + C(atleta)", "prova": "0 + C(prova)"}).fit(method=["lbfgs", "powell"])
            except FIT_ERRORS:
                return None
        self.n_convergence_warnings += sum(
            issubclass(w.category, ConvergenceWarning) and BOUNDARY not in str(w.message) for w in caught)
        if not res.converged:
            return None
        x = np.asarray(patsy.build_design_matrices([res.model.data.model_spec], target, NA_action="raise")[0])
        k = len(res.fe_params)
        var_fe = np.einsum("ij,jk,ik->i", x, res.cov_params().to_numpy()[:k, :k], x)
        mu, var = x @ res.fe_params.to_numpy() + 0.0, var_fe + res.scale
        blup = res.random_effects[0]
        for name, s2 in zip(("atleta", "prova"), res.vcomp):
            key = f"{name}[C({name})[" + target[name] + "]]"
            known = key.isin(blup.index).to_numpy()
            mu = mu + np.where(known, blup.reindex(key).fillna(0.0).to_numpy(), 0.0)
            n = target[name].map(train[name].value_counts()).fillna(0).to_numpy()
            # vistos: variância condicional (encolhimento) s2/(1 + n s2/scale); nunca vistos: s2 completa
            var = var + np.where(known, s2 / (1 + n * s2 / res.scale), s2)
        if not (np.isfinite(var).all() and (var > 0).all()):  # desenho quase singular
            return None
        return mu, np.sqrt(var)


class Bambi(_Mixed):
    """Mesmo modelo em `bambi` (extra `[bayes]`): `(1|atleta) + (1|prova)`. Preditiva por momentos da posterior, sem
    sorteios (§4.5.4): média e variância de efeitos fixos + efeito do grupo visto; grupo novo = mistura dos grupos
    existentes em cada sorteio (os momentos exatos do `sample_new_groups=True` do bambi); mais σ². Assim a previsão de
    uma rep não depende das outras reps pedidas (teste de fuga) nem de ruído de Monte Carlo. Falha do ajuste -> None."""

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
        from pymc.exceptions import SamplingError

        try:
            model = bmb.Model(f"pace ~ {FIXED} + (1|atleta) + (1|prova)", train.reset_index(drop=True))
            # cores=1: sem multiprocessamento (no Windows os processos filhos podem ficar presos); mesmo resultado com a semente
            idata = model.fit(draws=self.draws, tune=self.tune, chains=2, cores=1, random_seed=0, progressbar=False)
            post = model.predict(idata, data=target.reset_index(drop=True), kind="response_params",
                                 include_group_specific=False, inplace=False).posterior
        except (*FIT_ERRORS, SamplingError):
            return None
        draws = post["mu"].stack(s=("chain", "draw")).transpose("__obs__", "s").to_numpy()  # efeitos fixos (rep × sorteio)
        new_var = np.zeros(len(target))
        for g in ("atleta", "prova"):
            re = post[f"1|{g}"].stack(s=("chain", "draw")).transpose(f"{g}__factor_dim", "s")
            pos = pd.Index(re[f"{g}__factor_dim"].to_numpy()).get_indexer(target[g])
            seen, re = pos >= 0, re.to_numpy()
            draws = draws + np.where(seen[:, None], re[pos], re.mean(axis=0)[None, :])
            new_var += np.where(seen, 0.0, re.var(axis=0).mean())
        var = draws.var(axis=1) + new_var + float((post["sigma"] ** 2).mean())
        return draws.mean(axis=1), np.sqrt(var)
