"""Network model ("rede") rules that need no database: item validation, NaN for missing, batch limit, the club's
own rows only, ETag, and the conformal factor (own club, else global, never another club's).
The SQL side (RLS, upsert, cascade, purge) is in tests/postgres/test_rede.py."""
import math
from datetime import date, datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

from app.domain import rede

TEAM = uuid4()
OTHER_TEAM = uuid4()
COACH = {"role": "coach", "team_uuid": TEAM, "user_id": uuid4()}


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def all(self):
        return self.rows


class FakeSession:
    """First execute: the reps looked up (with their workout's team); second: the upsert, recorded."""

    def __init__(self, reps=(), athletes=()):
        self.reps = list(reps)
        self.objects = {a.id: a for a in athletes}
        self.inserted: list[dict] = []
        self.calls = 0

    def get(self, _model, key):
        return self.objects.get(key)

    def execute(self, query):
        self.calls += 1
        if self.calls == 1:
            return Rows(self.reps)
        self.query = query
        self.inserted = [{getattr(k, "key", k): v for k, v in values.items()} for values in query._multi_values[0]]
        return Rows([])


def _rep(team=TEAM, deleted_at=None):
    return SimpleNamespace(id=uuid4(), athlete_id=uuid4(), workout_id=uuid4(), team_id=team, deleted_at=deleted_at)


def _adult(athlete_id):
    """A club athlete with no account, 20 years old: health rests on the club's basis."""
    return SimpleNamespace(id=athlete_id, user_id=None, date_of_birth=date(date.today().year - 20, 1, 1))


def _item(rep, **change):
    item = {
        "repId": str(rep.id),
        "athleteId": str(rep.athlete_id),
        "workoutId": str(rep.workout_id),
        "date": "2026-12-01",
        "featureVersion": "1",
        "baseVersion": "1.0.1+p1",
        "baseMeanDay": 70.2,
        "baseLoDay": 68.9,
        "baseHiDay": 71.6,
        "features": [None] + [0.25] * 30,
        "health": [1.5, None, -0.5],
        "timeMid": 70.5,
        "precision": 100,
    }
    return {**item, **change}


def test_a_valid_item_is_read_with_nan_for_missing():
    rep = _rep()
    out = rede._item(_item(rep))
    assert (out["rep_id"], out["athlete_id"], out["workout_id"]) == (rep.id, rep.athlete_id, rep.workout_id)
    assert (out["feature_version"], out["base_version"]) == ("1", "1.0.1+p1")
    assert out["rep_date"] == date(2026, 12, 1)
    assert (out["base_mean"], out["base_lo"], out["base_hi"], out["time_mid"], out["precision_cs"]) == (70.2, 68.9, 71.6, 70.5, 100)
    assert len(out["features"]) == 31 and math.isnan(out["features"][0]) and out["features"][1:] == [0.25] * 30
    assert out["health"][0] == 1.5 and math.isnan(out["health"][1]) and out["health"][2] == -0.5


def test_null_is_nan_never_zero_and_health_may_be_absent():
    out = rede._item(_item(_rep(), features=[None] * 31, health=None))
    assert all(math.isnan(v) for v in out["features"])
    assert out["health"] is None


@pytest.mark.parametrize("change", [
    {"features": [0.1] * 30},
    {"features": [0.1] * 32},
    {"features": None},
    {"features": ["x"] + [0.1] * 30},
    {"features": [True] + [0.1] * 30},
    {"features": [float("inf")] + [0.1] * 30},
    {"features": [1e12] + [0.1] * 30},
    {"health": [1.0, 2.0]},
    {"health": "abc"},
    {"baseMeanDay": 0},
    {"baseMeanDay": "abc"},
    {"baseLoDay": 71.0},
    {"baseHiDay": 69.0},
    {"baseHiDay": None},
    {"timeMid": -1},
    {"timeMid": float("nan")},
    {"precision": 5},
    {"date": "ontem"},
    {"repId": "x"},
    {"athleteId": None},
    {"featureVersion": "0"},
    {"baseVersion": "1.0"},
])
def test_rejects_malformed_items(change):
    with pytest.raises(HTTPException) as err:
        rede._item(_item(_rep(), **change))
    assert err.value.status_code == 400


@pytest.mark.parametrize("items", [None, [], "x", 501])
def test_batch_must_hold_1_to_500_items(items):
    if items == 501:
        items = [_item(_rep()) for _ in range(501)]
    session = FakeSession()
    with pytest.raises(HTTPException) as err:
        rede.record_rows(session, COACH, {"items": items})
    assert err.value.status_code == 400 and session.calls == 0


def test_500_items_are_accepted():
    reps = [_rep() for _ in range(500)]
    session = FakeSession(reps, [_adult(rep.athlete_id) for rep in reps])
    assert rede.record_rows(session, COACH, {"items": [_item(rep) for rep in reps]}) == {"stored": 500, "skippedInvalid": 0}


def test_stores_own_reps_and_counts_the_rest():
    mine, foreign, deleted, unknown = _rep(), _rep(OTHER_TEAM), _rep(deleted_at=datetime.now(timezone.utc)), _rep()
    wrong_athlete, wrong_workout = _rep(), _rep()
    session = FakeSession([mine, foreign, deleted, wrong_athlete, wrong_workout], [_adult(mine.athlete_id)])
    items = [
        _item(mine), _item(foreign), _item(deleted), _item(unknown),
        _item(wrong_athlete, athleteId=str(uuid4())), _item(wrong_workout, workoutId=str(uuid4())),
    ]
    assert rede.record_rows(session, COACH, {"items": items}) == {"stored": 1, "skippedInvalid": 5}
    [row] = session.inserted
    assert row["rep_id"] == mine.id and row["team_id"] == TEAM and row["athlete_id"] == mine.athlete_id
    assert row["updated_at"] is not None


def test_nothing_from_another_team_reaches_the_insert():
    foreign = _rep(OTHER_TEAM)
    session = FakeSession([foreign], [_adult(foreign.athlete_id)])
    assert rede.record_rows(session, COACH, {"items": [_item(foreign)]}) == {"stored": 0, "skippedInvalid": 1}
    assert session.calls == 1 and session.inserted == []


def test_the_same_rep_twice_in_a_batch_keeps_the_last():
    rep = _rep()
    session = FakeSession([rep], [_adult(rep.athlete_id)])
    items = [_item(rep, features=[0.1] * 31), _item(rep, features=[0.9] * 31)]
    assert rede.record_rows(session, COACH, {"items": items})["stored"] == 1
    [row] = session.inserted
    assert row["features"] == pytest.approx([0.9] * 31)


def test_health_is_not_stored_without_consent():
    rep = _rep()
    unknown_birth = SimpleNamespace(id=rep.athlete_id, user_id=None, date_of_birth=None)  # consent "missing"
    session = FakeSession([rep], [unknown_birth])
    assert rede.record_rows(session, COACH, {"items": [_item(rep)]})["stored"] == 1
    [row] = session.inserted
    assert row["health"] is None and row["features"][1:] == [0.25] * 30


def test_health_is_stored_on_the_clubs_basis():
    rep = _rep()
    session = FakeSession([rep], [_adult(rep.athlete_id)])
    rede.record_rows(session, COACH, {"items": [_item(rep)]})
    assert session.inserted[0]["health"][0] == 1.5


def test_etag_is_model_and_team():
    etag = rede.model_etag(7, TEAM)
    assert etag != rede.model_etag(8, TEAM) and etag != rede.model_etag(7, OTHER_TEAM)
    assert rede.etag_matches(etag, etag)
    assert rede.etag_matches(f'W/"x", {etag}', etag)
    assert not rede.etag_matches("", etag)
    assert not rede.etag_matches(rede.model_etag(7, OTHER_TEAM), etag)


def test_conformal_is_own_club_else_global_never_another_clubs():
    a, b = str(TEAM), str(OTHER_TEAM)
    assert rede.conformal_factor({"global": 1.3, "teams": {b: 2.0}}, TEAM) == 1.3
    assert rede.conformal_factor({"global": 1.3, "teams": {b: 2.0}}, OTHER_TEAM) == 2.0
    assert rede.conformal_factor({"global": 1.3, "teams": {a: 1.1, b: 2.0}}, TEAM) == 1.1
    assert rede.conformal_factor({"teams": {b: 2.0}}, TEAM) == 1.0
    assert rede.conformal_factor({"global": None, "teams": {a: "x"}}, TEAM) == 1.0
    assert rede.conformal_factor(None, TEAM) == 1.0


def test_model_out_shape():
    row = SimpleNamespace(
        id=3, trained_at=datetime(2026, 12, 7, 3, 30, tzinfo=timezone.utc), feature_version="1", base_version="1.0.1+p1",
        model={"columns": ["a"], "categorical": ["sex"], "dump": {"tree_info": []}}, conformal={"global": 1.2, "teams": {str(OTHER_TEAM): 3.0}},
    )
    assert rede.model_out(row, TEAM) == {
        "modelo": "2026-12-07T03:30:00+00:00", "featureVersion": "1", "baseVersion": "1.0.1+p1",
        "columns": ["a"], "categorical": ["sex"], "dump": {"tree_info": []}, "conformal": 1.2,
    }


def test_correction_out_skips_what_json_cannot_carry():
    rep = uuid4()
    row = SimpleNamespace(rep_id=rep, oos_correction=-0.012, oos_porque=[["sleepDelta", -0.008]], features=None, health=None)
    assert rede.correction_out(row) == {"repId": str(rep), "correction": -0.012, "porque": [["sleepDelta", -0.008]], "entradas": []}
    assert rede.correction_out(SimpleNamespace(rep_id=rep, oos_correction=math.nan, oos_porque=None, features=None, health=None)) is None
    assert rede.correction_out(SimpleNamespace(rep_id=rep, oos_correction=0.01, oos_porque=None, features=None, health=None))["porque"] == []


def _features(gym_type):
    features = [0.25] * rede.FEATURES
    features[rede.GYM_TYPE] = gym_type
    return features


@pytest.mark.parametrize(("features", "health", "entradas"), [
    (_features(0.0), [1.5, math.nan, -0.5], ["sono", "recuperacao", "ginasio"]),  # strength logged
    (_features(3.0), [math.nan, 2.0, math.nan], []),  # NO_GYM: a wellness day with no gym; sleepPrevDelta is not today's
    (_features(math.nan), None, []),  # no wellness entry; no health stored (no consent)
    (_features(2.0), [None, None, 0.1], ["recuperacao", "ginasio"]),
])
def test_correction_out_lists_the_inputs_it_saw(features, health, entradas):
    """As predict.ts `entradasOf` reads the device's row: the screen revises only with inputs the correction saw."""
    row = SimpleNamespace(rep_id=uuid4(), oos_correction=0.01, oos_porque=[], features=features, health=health)
    assert rede.correction_out(row)["entradas"] == entradas


def test_columns_match_the_web_features():
    """COLUMNS (and the indices read from it) follow features.ts: REDE_GENERAL, then REDE_HEALTH; NO_GYM the same."""
    import re
    from pathlib import Path

    source = (Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "ml" / "rede" / "features.ts").read_text(encoding="utf-8")

    def block(name):
        return re.findall(r'"(\w+)"', re.search(rf"export const {name} = \[(.*?)\]", source, re.S).group(1))

    assert rede.COLUMNS == tuple(block("REDE_GENERAL") + block("REDE_HEALTH"))
    assert re.search(r"export const NO_GYM = (\d+);", source).group(1) == str(rede.NO_GYM)


def test_the_upsert_clears_a_correction_built_on_other_inputs():
    """Features or health changed (sleep added late): the nightly correction is stale until the next training."""
    rep = _rep()
    session = FakeSession([rep], [_adult(rep.athlete_id)])
    rede.record_rows(session, COACH, {"items": [_item(rep)]})
    sql = " ".join(str(session.query.compile(dialect=postgresql.psycopg.dialect())).split())
    changed = "ml_rede_rows.features IS DISTINCT FROM excluded.features OR ml_rede_rows.health IS DISTINCT FROM excluded.health"
    for column in ("oos_correction", "oos_porque", "oos_at"):
        assert f"{column} = CASE WHEN ({changed}) THEN NULL ELSE ml_rede_rows.{column} END" in sql
    assert "features = excluded.features" in sql and "health = excluded.health" in sql


class QuerySession:
    def execute(self, query):
        self.query = query
        return Rows([])


def test_corrections_take_exactly_the_dates_asked_until_inclusive():
    """A screen asks for its session's dates only: the cap never cuts an old session (Ruling 34)."""
    session = QuerySession()
    assert rede.list_corrections(session, COACH, "2026-11-03", "2026-11-03") == []
    compiled = session.query.compile(dialect=postgresql.psycopg.dialect())
    sql = " ".join(str(compiled).split())
    assert "ml_rede_rows.rep_date >=" in sql and "ml_rede_rows.rep_date <=" in sql
    assert list(compiled.params.values()).count(date(2026, 11, 3)) == 2
    rede.list_corrections(session, COACH, "2026-11-03")
    assert "rep_date <=" not in str(session.query.compile(dialect=postgresql.psycopg.dialect()))
    for since, until in (("ontem", None), ("2026-11-03", "amanhã")):
        with pytest.raises(HTTPException) as err:
            rede.list_corrections(QuerySession(), COACH, since, until)
        assert err.value.status_code == 400


def test_corrections_of_one_athlete_within_the_team():
    """The athlete panel asks for its athlete only: weeks of a whole team would pass the cap. The team scope stays."""
    athlete = uuid4()
    session = QuerySession()
    rede.list_corrections(session, COACH, "2026-11-01", "2026-11-28", str(athlete))
    compiled = session.query.compile(dialect=postgresql.psycopg.dialect())
    sql = " ".join(str(compiled).split())
    assert "ml_rede_rows.athlete_id =" in sql and "ml_rede_rows.team_id =" in sql
    assert athlete in compiled.params.values() and TEAM in compiled.params.values()
    rede.list_corrections(session, COACH, "2026-11-01")
    assert "athlete_id =" not in str(session.query.compile(dialect=postgresql.psycopg.dialect()))
    with pytest.raises(HTTPException) as err:
        rede.list_corrections(QuerySession(), COACH, "2026-11-01", None, "nao-e-uuid")
    assert err.value.status_code == 400
