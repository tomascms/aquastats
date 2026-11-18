"""Ponte gerador 6.0 → Dataset (export6, pré-registo v3 Adenda A1). Semente de demonstração 9001 (nunca decide nada)."""
import json
import os
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from aquastats_ml import export6, gerador6

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "apps" / "web" / "src" / "lib" / "ml" / "g6-bridge.fixture.ts"
TS_UNIONS = {  # apps/web/src/lib/types.ts
    "shift": {"morning", "afternoon"}, "course": {"scm", "lcm"}, "stroke": {"free", "back", "breast", "fly", "im"},
    "intensity": {"SUAVE", "A1", "A2", "A3", "PROG", "PA", "MAX", "P50", "P100", "P200", "P400"},
}


@pytest.fixture(scope="module")
def out(tmp_path_factory):
    d = tmp_path_factory.mktemp("g6")
    csv = export6.export(9001, d, n_atletas=2, dias=48)
    payloads = {c: json.loads((d / c / "9001.json").read_text(encoding="utf-8")) for c in export6.CONFIGS}
    return pd.read_csv(csv), payloads


def blocks(p):
    return [(w, b, b["segments"][0]) for w in p["workouts"] for b in w["blocks"]]


def trim(p: dict) -> dict:
    """Fixture TS: a última sessão de cada atleta (já com ciclos), só os 3 primeiros blocos, os seus TimeLogs e 1 prova."""
    last = {w["athleteIds"][0]: w for w in p["workouts"]}
    ws = [{**w, "blocks": w["blocks"][:3]} for w in last.values()]
    keep = {(w["id"], b["id"]) for w in ws for b in w["blocks"]}
    return {**p, "workouts": ws, "timeLogs": [t for t in p["timeLogs"] if (t["workoutId"], t["blockId"]) in keep],
            "races": p["races"][:1]}


def test_each_timed_rep_has_one_id_and_matches_its_timelog(out):
    g, ps = out
    assert g["id"].is_unique and g["id"].notna().all()
    treino = g[~g["serie_prova"]].set_index("id")
    for p in ps.values():
        logs = pd.DataFrame(p["timeLogs"]).set_index("id")
        assert sorted(logs.index) == sorted(treino.index)
        assert not logs.duplicated(["workoutId", "blockId", "repNumber"]).any()
        cs = (logs["mm"] * 6000 + logs["ss"] * 100 + logs["cc"]).loc[treino.index]
        assert (cs.to_numpy() == np.rint(treino["tempo"].to_numpy() * 100)).all()
        assert len(p["races"]) == int(g["serie_prova"].sum()) > 0
        reps = {(w["id"], b["id"]): s["reps"] for w, b, s in blocks(p)}
        assert all(t["repNumber"] <= reps[(t["workoutId"], t["blockId"])] for t in p["timeLogs"])


def test_values_are_in_the_ts_unions(out):
    _, ps = out
    for p in ps.values():
        assert {w["shift"] for w in p["workouts"]} <= TS_UNIONS["shift"]
        assert {w["course"] for w in p["workouts"]} | {r["course"] for r in p["races"]} <= TS_UNIONS["course"]
        assert {s["intensity"] for _, _, s in blocks(p)} <= TS_UNIONS["intensity"]
        strokes = {s["stroke"] for _, _, s in blocks(p)} | {t["stroke"] for t in p["timeLogs"]} | {r["stroke"] for r in p["races"]}
        assert strokes <= TS_UNIONS["stroke"]


def test_configs_intensity_and_date_of_birth(out):
    g, ps = out
    zona = {(f"g6-a{a:03d}-s{s}", f"r{r}"): z for a, s, r, z in g[~g["serie_prova"]][["atleta", "sessao", "serie", "zona"]].itertuples(index=False)}
    for name, (intensidade, dn) in export6.CONFIGS.items():
        p = ps[name]
        for w, b, s in blocks(p):
            assert s["intensity"] == ("MAX" if intensidade == "max" else export6.ZONA[zona[(w["id"], b["id"])]])
        verdade = gerador6.sample_atletas(9001, 2)
        for a in p["athletes"]:
            assert ("dateOfBirth" in a) is dn
            i = int(a["id"][-3:])
            assert a["group"] == f"grupo-{verdade['grupo'][i]}"
            if dn:
                first = pd.Timestamp(g.loc[g["atleta"] == i, "data"].min())
                age = (first - pd.Timestamp(a["dateOfBirth"])).days / 365.25  # como ageOn do v1 (state-model.ts)
                assert age == pytest.approx(export6.IDADE[verdade["faixa"][i]], abs=1e-3)


def test_planned_cycle_is_causal_and_never_the_realised_rest():
    df = gerador6.generate(9001, 2, dias=48)
    df["data"] = pd.to_datetime(df["data"]).dt.strftime("%Y-%m-%d")
    t = df[~df["serie_prova"]]
    passo = np.where(t["zona"] == "Z3", 10, 5)
    assert ((t["descanso"] % passo) < 3).all()  # o alvo recupera-se exatamente: ruído U[0; 3) < passo
    c = export6.ciclo(t)
    assert c.groupby([t["atleta"], t["sessao"], t["serie"]]).nunique(dropna=False).max() == 1
    assert c.isna().any() and c.notna().any() and set(c.dropna() % 5) == {0}
    # À mão numa rep com ciclo: média dos dias anteriores na mesma combinação + alvo, grelha de 5 s.
    i = c.dropna().index[-1]
    r = t.loc[i]
    same = t[(t["atleta"] == r["atleta"]) & (t["distancia"] == r["distancia"]) & (t["estilo"] == r["estilo"])
             & (t["curso"] == r["curso"]) & (t["data"] < r["data"])]
    alvo = (10 if r["zona"] == "Z3" else 5) * np.floor(r["descanso"] / (10 if r["zona"] == "Z3" else 5))
    assert c[i] == min(600, max(30, np.floor((same["tempo"].mean() + alvo) / 5 + 0.5) * 5))
    # Causal: mudar tempos e descansos realizados a partir do dia D não muda nenhum ciclo até D (inclusive).
    d = sorted(t["data"].unique())[20]
    t2 = t.copy()
    later = t2["data"] >= d
    t2.loc[later, "tempo"] *= 1.1
    t2.loc[later & (t2["data"] > d), "descanso"] += 1.0
    c2 = export6.ciclo(t2)
    upto = t["data"] <= d
    assert c[upto].equals(c2[upto]) and not c[~upto].equals(c2[~upto])


def test_ts_fixture_is_in_sync(out):
    """`g6-bridge.fixture.ts` (tipado `Dataset`, verificado pelo tsc e por g6-bridge.test.ts) = trim do export atual."""
    _, ps = out
    want = trim(ps["zona-dn"])
    if os.environ.get("ATUALIZA_FIXTURE"):
        FIXTURE.write_text(
            "// Gerado por ml/tests/test_export6.py (ATUALIZA_FIXTURE=1): trim de export6.export(9001, n_atletas=2, dias=48), zona-dn.\n"
            'import type { Dataset } from "./backtest";\n\n'
            f"export const G6_FIXTURE: Dataset = {json.dumps(want, ensure_ascii=False, indent=1)};\n", encoding="utf-8")
    text = FIXTURE.read_text(encoding="utf-8")
    assert json.loads(text.split("Dataset = ", 1)[1].rstrip().removesuffix(";")) == want
