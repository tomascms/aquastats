"""Entrada do site do v3.0 (pré-registo v3, Adenda A2): descanso planeado = max(0, ciclo − ritmo causal), calculado dos
dados exportados da ponte (Dataset JSON), nunca do `descanso` do `_g6.csv`."""
import json
import math

import numpy as np
import pandas as pd

from aquastats_ml.v3_model import Config, inputs, predict, site_rest

P1 = Config(p1=True, R=60.0, lam=100.0)


def dataset(series):
    """Dataset mínimo da ponte: série = (atleta, data, sessão, n.º da série, distância, estilo, curso, ciclo ou None
    (= noSendOff), tempos)."""
    workouts, logs = {}, []
    for a, date, s, r, dist, est, curso, ciclo, tempos in series:
        wid = f"{a}-s{s}"
        w = workouts.setdefault(wid, {"id": wid, "date": date, "course": curso, "athleteIds": [a], "blocks": []})
        w["blocks"].append({"id": f"r{r}", "noSendOff": ciclo is None, "segments": [
            {"reps": len(tempos), "distanceM": dist, "sendOffSeconds": 60 if ciclo is None else ciclo, "stroke": est}]})
        for k, t in enumerate(tempos, 1):
            cs = round(t * 100)
            logs.append({"id": f"{wid}-r{r}-{k}", "workoutId": wid, "blockId": f"r{r}", "athleteId": a, "repNumber": k,
                         "mm": cs // 6000, "ss": cs % 6000 // 100, "cc": cs % 100, "stroke": est})
    return {"workouts": list(workouts.values()), "timeLogs": logs}


def rest_by_id(series) -> dict:
    ds = dataset(series)
    df = pd.DataFrame({"id": [x["id"] for x in ds["timeLogs"]]})
    return dict(zip(df["id"], site_rest(df, ds)))


def test_ritmo_is_causal_only_earlier_days_of_the_same_type():
    base = [("a", "2026-01-01", 1, 1, 100, "free", "scm", 90, [70.0, 72.0]),
            ("a", "2026-01-01", 1, 2, 100, "back", "scm", 90, [60.0, 60.0]),  # outro estilo: não entra
            ("a", "2026-01-01", 2, 1, 100, "free", "lcm", 90, [50.0, 50.0]),  # outro curso: não entra
            ("a", "2026-01-02", 3, 1, 100, "free", "scm", 95, [80.0, 81.0]),
            ("a", "2026-01-02", 4, 1, 100, "free", "scm", 95, [99.0, 99.0])]  # 2.ª sessão do mesmo dia
    r = rest_by_id(base)
    assert math.isnan(r["a-s1-r1-1"]) and math.isnan(r["a-s1-r1-2"])  # 1.º dia do tipo: nenhuma rep anterior
    assert r["a-s3-r1-1"] == r["a-s3-r1-2"] == r["a-s4-r1-1"] == 95 - 71.0  # só o dia 1, nunca o próprio dia
    later = [s if s[1] != "2026-01-02" else (*s[:8], [10.0, 200.0]) for s in base]
    later += [("a", "2026-01-03", 5, 1, 100, "free", "scm", 95, [1.0, 1.0])]
    r2 = rest_by_id(later)
    assert r2["a-s3-r1-1"] == r["a-s3-r1-1"]  # os tempos do próprio dia e dos seguintes não mudam o descanso
    assert np.isclose(r2["a-s5-r1-1"], 95 - np.mean([70, 72, 10, 200, 10, 200]))  # dia 3: dias 1 e 2


def test_clamp_at_zero_and_no_grid():
    r = rest_by_id([("a", "2026-01-01", 1, 1, 100, "free", "scm", 60, [70.0]),
                    ("a", "2026-01-02", 2, 1, 100, "free", "scm", 60, [70.0]),
                    ("a", "2026-01-02", 2, 2, 50, "free", "scm", 30, [31.3]),
                    ("a", "2026-01-03", 3, 1, 50, "free", "scm", 45, [30.0])])
    assert r["a-s2-r1-1"] == 0.0  # ciclo 60 − ritmo 70 < 0 → 0
    assert np.isclose(r["a-s3-r1-1"], 45 - 31.3)  # 13,7 s: sem arredondamento à grelha de 5 s


def _model(series):
    """Entrada do modelo com o v1 de média 75 s e termo `set` 0 (a forma toda vem do pacote 1); `_g6.csv` com o
    `descanso` NaN: o modo site não pode lê-lo."""
    ds = dataset(series)
    logs = pd.DataFrame(ds["timeLogs"])
    day = {w["id"]: w["date"] for w in ds["workouts"]}
    t = (logs["mm"] * 6000 + logs["ss"] * 100 + logs["cc"]) / 100
    df = pd.DataFrame({"id": logs["id"], "data": logs["workoutId"].map(day), "atleta": logs["athleteId"], "timeS": t,
                       "plausible": True, "distância": 100, "estilo": logs["stroke"], "piscina": "scm", "grupo": "g"})
    fac = json.dumps({"structural": math.log(75), "form": 0, "returnDeficit": 0, "day": 0, "session": 0, "set": 0}, separators=(",", ":"))
    pred = pd.DataFrame({"rep": df["id"], "preditor": "v1.0.1", "horizonte": "dia", "mean": 75.0, "lo": 70.0, "hi": 80.0,
                         "sd": 3.0, "df": 5.0, "factors": fac})
    g6 = pd.DataFrame({"id": df["id"], "rep": logs["repNumber"], "zona": "Z1", "descanso": np.nan})
    m = inputs(df, pred, g6, rest=site_rest(df, ds))
    return m, predict(m, P1)


def _fatigue(a, date, s, r, ciclo, est="free"):
    return (a, date, s, r, 100, est, "scm", ciclo, [74.0, 76.0, 78.0, 80.0])


def test_no_send_off_and_no_earlier_rep_get_no_correction_and_teach_nothing():
    days = ["2026-01-01", "2026-01-02", "2026-01-03"]
    series = [_fatigue(a, d, 10 * i + j, 1, 90) for i, d in enumerate(days) for j, a in enumerate("ab")]
    series += [_fatigue("a", days[0], 0, 2, 90, est="back"),  # costas com historial a partir do dia 2
               ("a", days[2], 50, 1, 100, "free", "scm", None, [74.0, 76.0, 78.0, 80.0]),  # noSendOff
               _fatigue("a", days[2], 50, 2, 90, est="breast")]  # tipo novo: nenhuma rep anterior
    m, out = _model(series)
    fixed = m["id"].str.startswith("a-s50-")
    assert m.loc[fixed, "rest"].isna().all()
    assert (out.loc[fixed, ["mean", "lo", "hi"]].to_numpy() == m.loc[fixed, ["mean", "lo", "hi"]].to_numpy()).all()  # = v1.0.1
    first = m["data"] == days[0]
    assert m.loc[first, "rest"].isna().all() and (out.loc[first, "mean"] == 75.0).all()  # 1.º dia: sem ritmo
    known = (m["data"] == days[2]) & ~fixed
    assert m.loc[known, "rest"].notna().all() and not np.allclose(out.loc[known, "mean"], 75.0)  # o p1 corrige
    wild = [60.0, 90.0, 120.0, 150.0]  # forma forte: ensinaria muito se entrasse
    m2, out2 = _model(series + [("a", days[1], 30, 1, 100, "back", "scm", None, wild),  # noSendOff com historial
                                ("b", days[1], 31, 1, 100, "fly", "scm", 90, wild)])  # ciclo sem rep anterior
    assert m2["id"].str.startswith(("a-s30-", "b-s31-")).sum() == 8
    assert m2.loc[m2["id"].str.startswith(("a-s30-", "b-s31-")), "rest"].isna().all()
    same = out2.set_index("id").loc[out["id"], ["mean", "lo", "hi"]].to_numpy()
    assert np.array_equal(same, out[["mean", "lo", "hi"]].to_numpy())  # não ensinam β, nem ao atleta nem à equipa
