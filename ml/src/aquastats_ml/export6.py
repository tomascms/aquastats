"""Ponte gerador 6.0 → `Dataset` do v1.0.1 (`docs/ml/pre-registo-v3.md`, Adenda A1).

`export` escreve, por semente:
- `<out>/<semente>_g6.csv`: todas as reps com tempo do gerador (`COLUNAS` + `id`; data ISO);
- `<out>/<config>/<semente>.json`: o tipo `Dataset` de `apps/web/src/lib/ml/backtest.ts`, lido por
  `apps/web/scripts/ml-v1-gerador6.ts`.

O `id` do CSV é o `TimeLog.id` do TS nas reps de treino. As provas têm `id` próprio, sem TimeLog.

| Gerador 6 | Dataset | Regra |
|---|---|---|
| `atleta` | `AthleteInfo.id`, `Workout.athleteIds`, `TimeLog.athleteId`, `RaceResult.athleteId` | `g6-a<NNN>` |
| `sessao`, `data` | `Workout.id`, `Workout.date` | `g6-a<NNN>-s<sessao>`, 1 atleta por workout, `title` "" |
| `turno` | `Workout.shift` | manha → morning, tarde → afternoon (P3) |
| `curso` | `Workout.course`, `RaceResult.course` | PC → scm, PL → lcm |
| `serie` | `WorkoutBlock` com 1 `SetSegment` | bloco `r<serie>`, main, rounds 1, betweenRounds null |
| `rep` | `TimeLog.repNumber` | igual; `segment.reps` = maior `rep` com tempo da série |
| `distancia` | `segment.distanceM`, `RaceResult.distanceM` | igual |
| `estilo` | `segment.stroke`, `TimeLog.stroke`, `RaceResult.stroke` | livres/costas/bruços/mariposa/estilos → free/back/breast/fly/im |
| `zona` | `segment.intensity` | `zona*`: Z1/Z2/Z3 → A1/A2/A3; `max*`: todas → MAX (P2) |
| `tempo` | `TimeLog.mm/ss/cc`, `RaceResult.timeS` | centésimos = round(tempo × 100) |
| `descanso` (só o alvo planeado) | `segment.sendOffSeconds`, `block.noSendOff` | ciclo = ritmo dos dias anteriores + alvo, grelha de 5 s em [30; 600]; sem ritmo → noSendOff (P5) |
| `serie_prova` | `Dataset.races` | as provas são só RaceResult, nunca TimeLog (P1) |
| verdade `grupo` | `AthleteInfo.group` | `grupo-<g>` (param 27) |
| verdade `faixa` | `AthleteInfo.dateOfBirth` | `*-dn`: idade do meio da faixa à data da 1.ª sessão; senão ausente (P4) |

Não passado ao v1: `saida` e `descanso` realizados (fuga ou outra semântica), `ginasio_antes`, `ginasio_depois`,
`fato`, sexo, estilo principal, `truth`, `athleteTypes` e o resto da verdade (`tipo`, parâmetros). Treino:
`fromBlock` false, `gear` [], `details` [] (o TS usa `makeDetail`), `splits` [], `splitMarks` [], `wellness` [].
"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from . import gerador6
from .seeds import SEED_SETS

ESTILO = {"livres": "free", "costas": "back", "bruços": "breast", "mariposa": "fly", "estilos": "im"}
CURSO = {"PC": "scm", "PL": "lcm"}
TURNO = {"manha": "morning", "tarde": "afternoon"}
ZONA = {"Z1": "A1", "Z2": "A2", "Z3": "A3"}
IDADE = {"11-12": 12.0, "13": 13.5, "14-15": 15.0, "elite": 19.0}  # anos no meio da faixa (Adenda A1)
CONFIGS = {"zona-dn": ("zona", True), "zona": ("zona", False), "max-dn": ("max", True), "max": ("max", False)}


def _atleta(df: pd.DataFrame) -> pd.Series:
    return "g6-a" + df["atleta"].map("{:03d}".format)


def ids(df: pd.DataFrame) -> pd.Series:
    """`id` estável da rep: `TimeLog.id` no TS e coluna `id` do CSV."""
    return _atleta(df) + "-s" + df["sessao"].astype(str) + "-r" + df["serie"].astype(str) + "-" + df["rep"].astype(str)


def ciclo(treino: pd.DataFrame) -> pd.Series:
    """Ciclo planeado (s) por rep, igual em toda a série, ou NaN sem historial (Adenda A1, P5).

    alvo = descanso sem o ruído U[0; 3) (o alvo é múltiplo de 10 em Z3 e de 5 em Z1/Z2); ritmo = média do tempo do
    atleta na mesma distância × estilo × piscina nos dias anteriores. Arredonda como `snapSendOff` (`send-off.ts`).
    """
    # ponytail: média de todos os dias anteriores; atrasa-se à forma (ganho de ~2–3 % no fim da época nos jovens),
    # abaixo da grelha de 5 s na maioria das reps. Janela móvel se o descanso implícito do v1 se mostrar enviesado.
    passo = np.where(treino["zona"] == "Z3", 10, 5)
    alvo = passo * np.floor(treino["descanso"].to_numpy() / passo)
    chave = ["atleta", "distancia", "estilo", "curso"]
    dia = treino.groupby(chave + ["data"])["tempo"].agg(["sum", "count"])
    antes = dia.groupby(level=chave).cumsum() - dia  # só dias anteriores: o próprio dia fica de fora
    ritmo = (antes["sum"] / antes["count"].where(antes["count"] > 0)).rename("ritmo")
    r = treino[chave + ["data"]].join(ritmo, on=chave + ["data"])["ritmo"].to_numpy()
    return pd.Series(np.clip(np.floor((r + alvo) / 5 + 0.5) * 5, 30, 600), index=treino.index)


def dataset(df: pd.DataFrame, verdade: dict, seed: int, config: str) -> dict:
    """`Dataset` (JSON) de uma semente. `df` = saída de `gerador6.generate` com a coluna `data` em ISO."""
    intensidade, com_dn = CONFIGS[config]
    prova = df["serie_prova"].astype(bool).to_numpy()
    aid = _atleta(df)
    t = df[~prova].assign(aid=aid[~prova], wid=aid[~prova] + "-s" + df["sessao"][~prova].astype(str), id=ids(df[~prova]))
    t["ciclo"] = ciclo(t)
    s = t.groupby(["wid", "serie"], sort=False).agg(
        aid=("aid", "first"), data=("data", "first"), turno=("turno", "first"), curso=("curso", "first"),
        dist=("distancia", "first"), estilo=("estilo", "first"), zona=("zona", "first"), reps=("rep", "max"),
        ciclo=("ciclo", "first")).reset_index()
    workouts: list[dict] = []
    for r in s.itertuples(index=False):
        if not workouts or workouts[-1]["id"] != r.wid:
            workouts.append({"id": r.wid, "title": "", "date": r.data, "shift": TURNO[r.turno], "course": CURSO[r.curso],
                             "athleteIds": [r.aid], "blocks": []})
        sem = bool(np.isnan(r.ciclo))
        workouts[-1]["blocks"].append({"id": f"r{r.serie}", "type": "main", "rounds": 1, "noSendOff": sem, "segments": [{
            "reps": int(r.reps), "distanceM": int(r.dist), "intensity": "MAX" if intensidade == "max" else ZONA[r.zona],
            "sendOffSeconds": 60 if sem else int(r.ciclo), "fromBlock": False, "gear": [], "details": [],
            "splitMarks": [], "stroke": ESTILO[r.estilo]}], "betweenRounds": None})
    cs = np.rint(t["tempo"].to_numpy() * 100).astype(int)
    logs = pd.DataFrame({"id": t["id"], "workoutId": t["wid"], "blockId": "r" + t["serie"].astype(str),
                         "athleteId": t["aid"], "repNumber": t["rep"], "mm": cs // 6000, "ss": cs % 6000 // 100,
                         "cc": cs % 100, "stroke": t["estilo"].map(ESTILO), "pending": False,
                         "recordedAt": t["data"] + "T00:00:00.000Z"}).to_dict("records")
    for log in logs:
        log["splits"] = []
    p = df[prova]
    races = [{"athleteId": a, "date": d, "distanceM": int(m), "stroke": ESTILO[e], "course": CURSO[c], "timeS": float(x)}
             for a, d, m, e, c, x in zip(aid[prova], p["data"], p["distancia"], p["estilo"], p["curso"], p["tempo"])]
    primeira = pd.to_datetime(df.groupby("atleta")["data"].min())
    athletes = []
    for a, first in primeira.items():
        info = {"id": f"g6-a{a:03d}", "group": f"grupo-{verdade['grupo'][a]}", "wellness": []}
        if com_dn:
            info["dateOfBirth"] = (first - pd.Timedelta(days=round(IDADE[verdade["faixa"][a]] * 365.25))).strftime("%Y-%m-%d")
        athletes.append(info)
    return {"kind": "synthetic", "label": f"gerador 6.0, semente {seed}, {config}", "athletes": athletes,
            "workouts": workouts, "timeLogs": logs, "races": races}


def export(seed: int, out_dir: Path | str, configs: tuple[str, ...] = tuple(CONFIGS), *, n_atletas: int = 100,
           dias: int = 334) -> Path:
    """Gera a semente uma vez (`efeitos=None`) e escreve o CSV do gerador e um JSON por configuração. Devolve o CSV."""
    out = Path(out_dir)
    df = gerador6.generate(seed, n_atletas=n_atletas, efeitos=None, dias=dias)
    df["data"] = pd.to_datetime(df["data"]).dt.strftime("%Y-%m-%d")
    for config in configs:
        (out / config).mkdir(parents=True, exist_ok=True)
        payload = dataset(df, df.attrs["verdade"], seed, config)
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), default=lambda o: o.item())
        (out / config / f"{seed}.json").write_text(text, encoding="utf-8")
    csv = out / f"{seed}_g6.csv"
    df.assign(id=ids(df))[gerador6.COLUNAS + ["id"]].to_csv(csv, index=False)
    return csv


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Exporta o gerador 6.0 para o v1.0.1 (Adenda A1). Só tune5/dev5.")
    ap.add_argument("--seeds", required=True, choices=["tune5", "dev5"])
    ap.add_argument("--only", type=int, help="só esta semente do conjunto")
    ap.add_argument("--out", required=True)
    ap.add_argument("--configs", default=",".join(CONFIGS))
    a = ap.parse_args()
    seeds = list(SEED_SETS[a.seeds])
    if a.only is not None:
        if a.only not in seeds:
            raise SystemExit(f"{a.only} não pertence a {a.seeds}")
        seeds = [a.only]
    for s in seeds:
        print(export(s, a.out, tuple(a.configs.split(","))))
