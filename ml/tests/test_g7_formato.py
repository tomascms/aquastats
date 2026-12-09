import copy
import json

import pandas as pd

from aquastats_ml.g7_formato import CELL_ORDER, check_observable, check_stratified, size_label

CELL = {"seed": 1, "filosofia": "polarizada", "tamanho": "pequeno", "densidade": "baixa"}


def _club():
    return {
        "kind": "synthetic", "label": "g7",
        "athletes": [{"id": "a1", "wellness": []}, {"id": "a2", "wellness": []}],
        "workouts": [{"id": "w1", "date": "2026-01-01", "shift": "morning", "course": "SCM",
                      "athleteIds": ["a1", "a2"], "blocks": []}],
        "timeLogs": [{"id": "t1", "workoutId": "w1", "blockId": "b", "athleteId": "a1", "repNumber": 1, "mm": 0, "ss": 30, "cc": 0},
                     {"id": "t2", "workoutId": "w1", "blockId": "b", "athleteId": "a2", "repNumber": 1, "mm": 0, "ss": 31, "cc": 0}],
    }


def _run(tmp_path, mutate=None, cell=CELL):
    d = _club()
    if mutate:
        mutate(d)
    p = tmp_path / "1.json"
    p.write_text(json.dumps(d))
    return check_observable(p, cell)


def _has(v, sub):
    return any(sub in m for m in v)


def test_ok_minimal(tmp_path):
    assert _run(tmp_path) == []


def test_rejects_truth(tmp_path):
    assert _has(_run(tmp_path, lambda d: d.update(truth={})), "chave proibida: truth")
    assert _has(_run(tmp_path, lambda d: d.update(athleteTypes={})), "chave proibida: athleteTypes")


def test_rejects_orphan_log(tmp_path):
    assert _has(_run(tmp_path, lambda d: d["timeLogs"][0].update(workoutId="nope")), "inexistente")
    assert _has(_run(tmp_path, lambda d: d["workouts"][0].update(athleteIds=["a1"])), "fora do workout")


def test_rejects_bad_shift(tmp_path):
    assert _has(_run(tmp_path, lambda d: d["workouts"][0].update(shift="night")), "shift inválido")


def test_rejects_solo_only(tmp_path):
    def m(d):
        d["workouts"][0]["athleteIds"] = ["a1"]
        d["timeLogs"] = d["timeLogs"][:1]
    assert _has(_run(tmp_path, m), ">= 2 atletas")


def test_rejects_size_mismatch(tmp_path):
    assert _has(_run(tmp_path, cell={**CELL, "tamanho": "grande"}), "tamanho pequeno != grande")


def test_rejects_dup_ids(tmp_path):
    assert _has(_run(tmp_path, lambda d: d["timeLogs"][1].update(id="t1")), "ids duplicados em timeLogs")
    assert _has(_run(tmp_path, lambda d: d["athletes"][1].update(id="a1")), "ids duplicados em atletas")
    assert _has(_run(tmp_path, lambda d: d["workouts"].append(copy.deepcopy(d["workouts"][0]))), "ids duplicados em workouts")


def test_rejects_long_season(tmp_path):
    def m(d):
        w = copy.deepcopy(d["workouts"][0])
        w.update(id="w2", date="2026-12-01")
        d["workouts"].append(w)
    assert _has(_run(tmp_path, m), "época de")


def test_rejects_bad_gymwhen(tmp_path):
    v = _run(tmp_path, lambda d: d["athletes"][0]["wellness"].append(
        {"date": "2026-01-01", "sleepHours": 8, "gym": True, "gymWhen": "during"}))
    assert _has(v, "gymWhen inválido")


def test_size_label():
    assert [size_label(n) for n in (19, 20, 45, 46)] == ["pequeno", "medio", "medio", "grande"]


def _cells(first=100, n=48):
    rows = [dict(zip(("filosofia", "tamanho", "densidade"), CELL_ORDER[i % 24]), seed=first + i) for i in range(n)]
    return pd.DataFrame(rows)


def test_stratified():
    assert len(CELL_ORDER) == 24
    df = _cells()
    assert check_stratified(df, 100) == []
    cols = ["filosofia", "tamanho", "densidade"]
    df.loc[[0, 1], cols] = df.loc[[1, 0], cols].to_numpy()
    assert len(check_stratified(df, 100)) >= 1
