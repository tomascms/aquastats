"""Explorador de erros do v3 (spec §7.3; pré-registo v3 §6, R11, R12, R18, e Adenda A3).

Analisa os resíduos de previsão **depois do facto**: não é um preditor. Por isso o catálogo pode usar valores realizados
do próprio dia (descanso, ginásio registado, erros dos colegas na mesma sessão…); nada disto entra no modelo.

Entrada de `explore`:
- `residuals`: uma linha por rep com `atleta`, `data`, `sessao` (sessão do atleta) e `residuo` (% do tempo,
  100 · (tempo / previsão − 1));
- `catalog`: mesmo índice; uma coluna por variável do vocabulário da Adenda A3 (iii), já em níveis (`binar`), e
  `sessao_equipa` (data × turno);
- `temporal_split`: `Corte` (R18: 59 % do calendário para hipóteses, 28 dias de lacuna, o resto para confirmação).

Saída: `Finding`s com estado `hipotese` (padrão do período de hipótese, por confirmar; nunca apresentado como verdade),
`descoberta` (confirmado nos dados posteriores com BH q ≤ 0,10 por família de âmbito e efeito ≥ 0,3 %) ou
`sem_explicacao` (viés do atleta confirmado, sem variável do catálogo).
"""
from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations

import numpy as np
import pandas as pd
from scipy import stats

ESTADOS = ("hipotese", "descoberta", "sem_explicacao")
Q, EFEITO_MIN = 0.10, 0.3  # BH por família (§6) e efeito mínimo em % do tempo (R12)
FRAC_HIP, LACUNA = 59, 28  # R18: dias 0–59 % do calendário; lacuna de 28 dias de calendário
MIN_SESS, MIN_REPS, MIN_ATL = 5, 10, 10  # contagens mínimas por lado (sessões / reps) e atletas num teste de equipa

# Famílias (Adenda A3 (v); `ginasio_depois` pela A3.1, como `ginasio_antes`). DENTRO: variam dentro do atleta (âmbito
# atleta e interações de equipa).
DENTRO = ("descanso", "posicao", "dia_semana", "turno", "treino_anterior", "ginasio_antes", "ginasio_depois",
          "dias_desde_prova", "fase", "curso", "erros_colegas")
EQUIPA = ("descanso", "posicao", "treino_anterior", "ginasio_antes", "ginasio_depois", "erros_colegas", "grupo")
SESSAO = ("dia_semana", "turno", "dias_desde_prova", "fase", "curso")
BINARIAS = {"turno": "tarde", "treino_anterior": "sim", "ginasio_antes": "sim", "ginasio_depois": "sim", "curso": "PC"}
DIAS_SEMANA = ("seg", "ter", "qua", "qui", "sex", "sab", "dom")


def binar(variavel: str, valores) -> pd.Series:
    """Níveis da Adenda A3 (vi). `descanso` em s, `posicao` = nº da rep, `dias_desde_prova` em dias, `erros_colegas`
    em %, `dia_semana` a partir da data. Valor em falta → NaN (fora do teste)."""
    v = pd.Series(valores).reset_index(drop=True)
    if variavel == "dia_semana":
        return pd.to_datetime(v).dt.day_of_week.map(dict(enumerate(DIAS_SEMANA))).astype(object)
    x = pd.to_numeric(v, errors="coerce").to_numpy(float)
    if variavel == "erros_colegas":
        out = np.select([x < -0.5, x > 0.5, x <= 0.5], ["baixo", "alto", "medio"], default=None)
        return pd.Series(out, dtype=object).where(~np.isnan(x))
    edges, labels = {
        "descanso": ([0, 7.5, 12.5, 17.5, 25, 45, np.inf], ["0-7,5", "7,5-12,5", "12,5-17,5", "17,5-25", "25-45", "45+"]),
        "posicao": ([1, 2, 3, 4, 6, np.inf], ["1", "2", "3", "4-5", "6+"]),
        "dias_desde_prova": ([1, 4, 8, 15, 29, np.inf], ["1-3", "4-7", "8-14", "15-28", "29+"]),
    }[variavel]
    return pd.Series(pd.cut(x, edges, right=False, labels=labels).astype(object)).where(lambda s: s.notna())


def erros_colegas(residuals: pd.DataFrame, sessao_equipa: pd.Series) -> pd.Series:
    """Resíduo médio (%) dos outros atletas na mesma sessão da equipa, por rep; NaN com < 3 colegas."""
    s = pd.factorize(residuals["sessao"])[0]
    m = np.bincount(s, residuals["residuo"].to_numpy(float)) / np.bincount(s)  # média por sessão do atleta
    first = np.unique(s, return_index=True)[1]
    ts = pd.factorize(pd.Series(sessao_equipa).to_numpy()[first])[0]  # sessão da equipa de cada sessão do atleta
    soma, k = np.bincount(ts, m), np.bincount(ts)
    outros = np.where(k[ts] - 1 >= 3, (soma[ts] - m) / np.maximum(k[ts] - 1, 1), np.nan)
    return pd.Series(outros[s], index=residuals.index)


@dataclass(frozen=True)
class Corte:
    """R18 por semente: hipótese até `fim_hipotese` (inclusive), confirmação desde `inicio_confirmacao`."""
    fim_hipotese: pd.Timestamp
    inicio_confirmacao: pd.Timestamp

    def periodo(self, datas) -> np.ndarray:
        d = pd.to_datetime(pd.Series(datas)).to_numpy()
        return np.where(d <= np.datetime64(self.fim_hipotese), "h",
                        np.where(d >= np.datetime64(self.inicio_confirmacao), "c", ""))


def corte(datas) -> Corte:
    """Dias 0 … n_h − 1 com n_h = ⌊0,59 · D⌋ (D = dias de calendário da semente), lacuna de 28 dias, confirmação depois."""
    d = pd.to_datetime(pd.Series(datas))
    first, D = d.min().normalize(), (d.max().normalize() - d.min().normalize()).days + 1
    n_h = FRAC_HIP * D // 100  # inteiros: 0,59 em vírgula flutuante arredondaria 59,0 para 58
    return Corte(first + pd.Timedelta(days=n_h - 1), first + pd.Timedelta(days=n_h + LACUNA))


def bh(p) -> np.ndarray:
    """q de Benjamini–Hochberg. p em falta (NaN) conta como 1: um NaN não pode pôr a família toda em NaN."""
    p = np.nan_to_num(np.asarray(p, float), nan=1.0)
    if not len(p):
        return p
    o = np.argsort(p)
    q = np.minimum.accumulate((p[o] * len(p) / np.arange(1, len(p) + 1))[::-1])[::-1]
    out = np.empty(len(p))
    out[o] = np.minimum(q, 1.0)
    return out


def bh_por_familia(p, familias) -> np.ndarray:
    p, f = np.asarray(p, float), np.asarray(familias)
    q = np.full(len(p), np.nan)
    for fam in np.unique(f):
        q[f == fam] = bh(p[f == fam])
    return q


def q_confirmacao(p, testada, familias) -> np.ndarray:
    """A3 (v): BH por família sobre **todas** as hipóteses levadas à confirmação; sem teste de confirmação, p = 1 (conta
    no m). q fica NaN nas não testadas."""
    testada = np.asarray(testada, bool)
    return np.where(testada, bh_por_familia(np.where(testada, p, 1.0), familias), np.nan)


@dataclass(frozen=True)
class Finding:
    state: str  # ESTADOS
    ambito: str  # atleta | equipa | sessao
    variavel: str | None  # vocabulário da Adenda A3 (iii), "a×b", ou None (viés do atleta)
    nivel: str | None
    sinal: int
    atletas: frozenset
    tamanho_est: float  # % do tempo, contraste nível − resto no período de confirmação (NaN se não testada)
    tamanho_hip: float  # idem, no período de hipótese
    q: float  # BH na confirmação (NaN se não testada)

    def texto(self) -> str:
        n, alvo = len(self.atletas), f"{self.variavel} = {self.nivel}" if self.variavel else "viés do atleta"
        if self.state == "descoberta":
            return f"Descoberta ({self.ambito}): {alvo}, {self.tamanho_est:+.2f} % do tempo em {n} atleta(s), q = {self.q:.3f}."
        if self.state == "sem_explicacao":
            return (f"Padrão sem explicação ({self.ambito}): viés de {self.tamanho_est:+.2f} % do tempo em {n} atleta(s), "
                    "sem variável do catálogo que o explique.")
        return (f"Hipótese (não confirmada, não é um facto) ({self.ambito}): {alvo}, {self.tamanho_hip:+.2f} % do tempo "
                f"no período de hipótese, {n} atleta(s).")


def descobertas(findings: list[Finding]) -> list[Finding]:
    return [f for f in findings if f.state == "descoberta"]


# ---------- testes de um período ----------

def _niveis(var: str, vals: np.ndarray) -> list:
    if var in BINARIAS:
        return [BINARIAS[var]] if (vals == BINARIAS[var]).any() else []
    return sorted(pd.unique(vals[pd.notna(vals)]))


class _Periodo:
    """Arrays de um período: atleta (a), sessão do atleta (s), sessão da equipa por sessão do atleta (ts)."""

    def __init__(self, res: pd.DataFrame, cat: pd.DataFrame, atletas: pd.Index):
        self.r = res["residuo"].to_numpy(float)
        self.a = atletas.get_indexer(res["atleta"])
        self.na = len(atletas)
        self.s, sess = pd.factorize(res["sessao"])
        self.ns = len(sess)
        first = np.unique(self.s, return_index=True)[1]
        self.sa = self.a[first]  # atleta de cada sessão
        self.ts = pd.factorize(cat["sessao_equipa"].to_numpy()[first])[0]
        self.cat = {c: cat[c].to_numpy(object) for c in cat.columns if c != "sessao_equipa"}
        self.first = first

    def medias(self, rows, x):
        """n e média por atleta de `r[rows]` com `x` verdadeiro."""
        a, r = self.a[rows], self.r[rows]
        n = np.bincount(a, x, self.na)
        with np.errstate(invalid="ignore", divide="ignore"):
            return n, np.bincount(a, r * x, self.na) / n

    def contraste(self, rows, x):
        """Contraste nível − resto por atleta, com variância robusta por sessão (cluster) e nº de sessões por lado."""
        a, s, r = self.a[rows], self.s[rows], self.r[rows]
        n1, m1 = self.medias(rows, x)
        n0, m0 = self.medias(rows, ~x)
        with np.errstate(invalid="ignore", divide="ignore"):
            e = r - np.where(x, m1[a], m0[a])
            w = np.where(x, 1 / n1[a], -1 / n0[a])
            sg = np.bincount(s, e * w, self.ns)
            g1 = np.bincount(self.sa, np.bincount(s, x, self.ns) > 0, self.na)
            g0 = np.bincount(self.sa, np.bincount(s, ~x, self.ns) > 0, self.na)
            g = np.bincount(self.sa, np.bincount(s, minlength=self.ns) > 0, self.na)
            var = g / (g - 1) * np.bincount(self.sa, sg ** 2, self.na)
        return m1 - m0, var, g, g1, g0, n1, n0


def _linha(fam, atleta, var, nivel, c, t, df, atletas, e=None):
    """`c` = contraste (tamanho); `e` = efeito testado (no âmbito atleta, o desvio do atleta à média dos colegas)."""
    return {"familia": fam, "atleta": atleta, "variavel": var, "nivel": nivel, "c": float(c), "t": float(t),
            "df": float(df), "atletas": frozenset(atletas), "e": float(c if e is None else e)}


def _testes(P: _Periodo, atletas: pd.Index) -> list[dict]:
    out = []
    todos = np.ones(len(P.r), bool)
    # viés do atleta (sem variável): média com variância robusta por sessão
    n, m = P.medias(todos, todos)
    with np.errstate(invalid="ignore", divide="ignore"):
        sg = np.bincount(P.s, (P.r - m[P.a]) / n[P.a], P.ns)
        g = np.bincount(P.sa, minlength=P.na)
        var = g / (g - 1) * np.bincount(P.sa, sg ** 2, P.na)
    for i in np.flatnonzero(g >= MIN_SESS):
        out.append(_linha("atleta", atletas[i], None, None, m[i], m[i] / np.sqrt(var[i]), g[i] - 1, {atletas[i]}))

    for var_ in [v for v in DENTRO + ("grupo",) if v in P.cat]:
        vals = P.cat[var_]
        rows = pd.notna(vals)
        for nivel in _niveis(var_, vals):
            x = vals[rows] == nivel
            if var_ == "grupo":
                out += _grupo(P, rows, x, nivel, atletas)
                continue
            c, v, g, g1, g0, n1, n0 = P.contraste(rows, x)
            if var_ in DENTRO:
                # Desvio à mediana dos atletas: um efeito de toda a equipa fica nas famílias equipa/sessão e não gera
                # descobertas de atleta; a mediana não se desloca com um subconjunto (variância da mediana ≈ π/2 · v/n).
                ok = np.flatnonzero((g1 >= MIN_SESS) & (g0 >= MIN_SESS) & (v > 0))
                if len(ok) >= 2:
                    e = c[ok] - np.median(c[ok])
                    ve = v[ok] + np.pi / 2 * v[ok].mean() / len(ok)
                    for i, ei, vi in zip(ok, e, ve):
                        out.append(_linha("atleta", atletas[i], var_, nivel, c[i], ei / np.sqrt(vi), g[i] - 1, {atletas[i]}, ei))
            if var_ in EQUIPA:
                ok = np.flatnonzero((n1 >= MIN_REPS) & (n0 >= MIN_REPS))
                if len(ok) >= MIN_ATL:
                    out.append(_linha("equipa", None, var_, nivel, *_media_t(c[ok]), atletas[ok]))
            if var_ in SESSAO:
                out += _sessao(P, rows, x, var_, nivel, c, n1, n0, atletas)
    out += _interacoes(P, atletas)
    return out


def _media_t(c: np.ndarray) -> tuple[float, float, float]:
    sd = c.std(ddof=1)
    return c.mean(), c.mean() / (sd / np.sqrt(len(c))) if sd > 0 else 0.0, len(c) - 1


def _welch(y1: np.ndarray, y0: np.ndarray) -> tuple[float, float]:
    v1, v0 = y1.var(ddof=1) / len(y1), y0.var(ddof=1) / len(y0)
    if v1 + v0 <= 0:
        return 0.0, 1.0
    return (y1.mean() - y0.mean()) / np.sqrt(v1 + v0), (v1 + v0) ** 2 / (v1 ** 2 / (len(y1) - 1) + v0 ** 2 / (len(y0) - 1))


def _grupo(P: _Periodo, rows, x, nivel, atletas) -> list[dict]:
    """`grupo` é constante no atleta: média do resíduo dos atletas do grupo − a dos outros (Welch sobre atletas)."""
    n, m = P.medias(rows, np.ones(rows.sum(), bool))
    no_grupo = np.bincount(P.a[rows], x, P.na) > 0
    ok = n >= MIN_REPS
    y1, y0 = m[ok & no_grupo], m[ok & ~no_grupo]
    if len(y1) < 3 or len(y0) < 3:
        return []
    t, df = _welch(y1, y0)
    return [_linha("equipa", None, "grupo", nivel, y1.mean() - y0.mean(), t, df, atletas[ok & no_grupo])]


def _sessao(P: _Periodo, rows, x, var_, nivel, c, n1, n0, atletas) -> list[dict]:
    """Unidade = sessão da equipa: média dos atletas da sessão (cada um com a média da sua sessão); Welch entre sessões
    com e sem o nível. Tamanho = média dos contrastes por atleta (Adenda A3 (vii))."""
    # ponytail: sessões tratadas como independentes (sem correlação serial entre dias); blocos contíguos (fase) ficam
    # anti-conservadores. Agregar por semana se o desenvolvimento mostrar falsas por deriva.
    s = P.s[rows]
    ns = np.bincount(s, minlength=P.ns)
    ms = np.bincount(s, P.r[rows], P.ns) / np.maximum(ns, 1)
    xs = np.bincount(s, x, P.ns) > 0
    tem = ns > 0
    k = np.bincount(P.ts[tem], minlength=P.ts.max() + 1)
    y = np.bincount(P.ts[tem], ms[tem], len(k)) / np.maximum(k, 1)
    xt = np.bincount(P.ts[tem], xs[tem], len(k)) > 0
    y1, y0 = y[(k > 0) & xt], y[(k > 0) & ~xt]
    ok = np.flatnonzero((n1 >= 1) & (n0 >= 1))
    if len(y1) < MIN_SESS or len(y0) < MIN_SESS or not len(ok):
        return []
    t, df = _welch(y1, y0)
    return [_linha("sessao", None, var_, nivel, c[ok].mean(), t, df, atletas[ok])]


def _interacoes(P: _Periodo, atletas) -> list[dict]:
    """a×b (equipa): diferença de diferenças por atleta, t de uma amostra sobre os atletas com as 4 células."""
    out = []
    for va, vb in combinations(sorted(v for v in DENTRO if v in P.cat), 2):
        A, B = P.cat[va], P.cat[vb]
        rows = pd.notna(A) & pd.notna(B)
        a, r = P.a[rows], P.r[rows]
        for la in _niveis(va, A[rows]):
            xa = A[rows] == la
            for lb in _niveis(vb, B[rows]):
                cell = a * 4 + 2 * xa + (B[rows] == lb)
                n = np.bincount(cell, minlength=P.na * 4).reshape(P.na, 4)
                ok = np.flatnonzero((n >= MIN_REPS).all(axis=1))
                if len(ok) < MIN_ATL:
                    continue
                m = (np.bincount(cell, r, P.na * 4).reshape(P.na, 4) / np.maximum(n, 1))[ok]
                did = (m[:, 3] - m[:, 2]) - (m[:, 1] - m[:, 0])  # células: 2·xa + xb
                out.append(_linha("equipa", None, f"{va}×{vb}", f"{la}×{lb}", *_media_t(did), atletas[ok]))
    return out


# ---------- explorador ----------

CHAVE = ["familia", "atleta", "variavel", "nivel"]


def _tabela(res, cat, mask, atletas) -> pd.DataFrame:
    t = pd.DataFrame(_testes(_Periodo(res[mask], cat[mask], atletas), atletas))
    return t if len(t) else pd.DataFrame(columns=CHAVE + ["c", "t", "df", "atletas", "e"])


def explore(residuals: pd.DataFrame, catalog: pd.DataFrame, temporal_split: Corte) -> list[Finding]:
    per = temporal_split.periodo(residuals["data"])
    atletas = pd.Index(pd.unique(residuals["atleta"]))
    h = _tabela(residuals, catalog, per == "h", atletas)
    h["p"] = 2 * stats.t.sf(np.abs(h["t"].to_numpy(float)), h["df"].to_numpy(float))
    # Triagem (regra livre da A3 (v)): BH por família × variável, para que um efeito num subconjunto de atletas não
    # se perca entre os milhares de testes de atleta das outras variáveis. A confirmação usa o BH por família.
    h["q"] = bh_por_familia(h["p"], h["familia"].astype(str) + "|" + h["variavel"].fillna("").astype(str))
    h = h[(h["q"] <= Q) & (h["e"].abs() >= EFEITO_MIN)]
    # Por unidade e variável leva-se só o nível com maior |t|: os outros níveis de "nível − resto" são sobretudo o
    # complemento do mesmo padrão. Estas são as hipóteses levadas à confirmação (estado "hipotese").
    if len(h):
        top = h["t"].abs().groupby([h["familia"], h["atleta"].astype(str), h["variavel"].astype(str)], dropna=False).idxmax()
        h = h.loc[top.to_numpy()]
    c = _tabela(residuals, catalog, per == "c", atletas)
    key = lambda t: ["|".join(map(str, r)) for r in t[CHAVE].itertuples(index=False)]  # noqa: E731
    m = h.assign(k=key(h)).merge(c.assign(k=key(c))[["k", "c", "t", "df", "atletas"]], on="k", how="left",
                                  suffixes=("_h", "_c"))
    sinal = np.sign(m["e"].to_numpy(float))
    testada = m["t_c"].notna().to_numpy()
    p = stats.t.sf(sinal * m["t_c"].fillna(0).to_numpy(float), m["df_c"].fillna(1).to_numpy(float))
    q = q_confirmacao(p, testada, m["familia"].to_numpy())
    conf = testada & (q <= Q) & (np.sign(m["c_c"].fillna(0).to_numpy(float)) == sinal) & (m["c_c"].abs().fillna(0).to_numpy() >= EFEITO_MIN)
    m = m.assign(sinal=sinal.astype(int), q=q, conf=conf)
    return _juntar(m)


def _juntar(m: pd.DataFrame) -> list[Finding]:
    """Âmbito atleta: uma descoberta (ou hipótese) por (variável, nível, sinal, estado); o resto uma por linha."""
    out = []
    est = np.where(m["conf"], np.where(m["variavel"].isna(), "sem_explicacao", "descoberta"), "hipotese")
    m = m.assign(state=est, variavel=m["variavel"].astype(object), nivel=m["nivel"].astype(object))
    for fam, g in m.groupby("familia", sort=True):
        grupos = g.groupby(["variavel", "nivel", "sinal", "state"], dropna=False, sort=True) if fam == "atleta" \
            else ((None, g.iloc[[i]]) for i in range(len(g)))
        for _, x in grupos:
            atl = frozenset().union(*x["atletas_h"]) if fam == "atleta" else x["atletas_c"].iloc[0] \
                if isinstance(x["atletas_c"].iloc[0], frozenset) else x["atletas_h"].iloc[0]
            r0 = x.iloc[0]
            out.append(Finding(r0["state"], fam, None if pd.isna(r0["variavel"]) else r0["variavel"],
                               None if pd.isna(r0["nivel"]) else r0["nivel"], int(r0["sinal"]), atl,
                               float(x["c_c"].mean()) if x["c_c"].notna().any() else float("nan"),
                               float(x["c_h"].mean()), float(x["q"].max()) if x["q"].notna().any() else float("nan")))
    return out
