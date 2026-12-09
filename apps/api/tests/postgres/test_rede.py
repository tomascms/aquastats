"""Network model ("rede") on a real PostgreSQL, through the API role: a club writes and reads only its own rows,
gets only its own conformal factor (or the global one), and the model table is written only in system context."""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import psycopg
import pytest
from psycopg.types.json import Jsonb
from sqlalchemy import text
from sqlalchemy.orm import Session

MIGRATION = Path(__file__).resolve().parents[2] / "db" / "migrations" / "021_rede.sql"


@pytest.fixture
def team(team_factory):
    return team_factory("R" + uuid.uuid4().hex[:8].upper())


def _reps(world, team, athlete=None) -> list[tuple[uuid.UUID, uuid.UUID]]:
    """(rep id, athlete id) of the team's seeded times, or of one athlete's."""
    with psycopg.connect(world.admin_url) as conn:
        return conn.execute(
            "select id, athlete_id from time_logs where workout_id = %s and (%s::uuid is null or athlete_id = %s) order by athlete_id, rep_number",
            (team.workout, athlete, athlete),
        ).fetchall()


def _item(rep, athlete, team, features=None):
    return {
        "repId": str(rep), "athleteId": str(athlete), "workoutId": str(team.workout), "date": date.today().isoformat(),
        "featureVersion": "1", "baseVersion": "1.0.1+p1", "baseMeanDay": 70.0, "baseLoDay": 68.0, "baseHiDay": 72.0,
        "features": features or [None] + [0.25] * 30, "health": [1.5, None, -0.5], "timeMid": 70.5, "precision": 100,
    }


def _rows(world, rep) -> list[tuple]:
    with psycopg.connect(world.admin_url) as conn:
        return conn.execute("select team_id, features, health from ml_rede_rows where rep_id = %s", (rep,)).fetchall()


def test_rows_upsert_and_resend(world, api_engine, client_for, team):
    coach = client_for(api_engine, team.coach, "coach", team)
    rep, athlete = _reps(world, team, team.athletes[0])[0]  # an athlete whose health is consented (the seed's guardian)
    first = coach.post("/api/v1/ml/rede/rows", json={"items": [_item(rep, athlete, team)]})
    assert first.status_code == 200, first.text
    assert first.json() == {"stored": 1, "skippedInvalid": 0}
    [(team_id, features, health)] = _rows(world, rep)
    assert team_id == team.team and features[0] != features[0] and features[1] == 0.25  # null stored as NaN
    assert health[0] == 1.5 and health[1] != health[1]

    again = coach.post("/api/v1/ml/rede/rows", json={"items": [_item(rep, athlete, team, features=[0.75] * 31)]})
    assert again.json() == {"stored": 1, "skippedInvalid": 0}
    [(_, features, _)] = _rows(world, rep)
    assert features == [0.75] * 31


def test_resend_with_new_inputs_clears_the_correction(world, api_engine, client_for, team):
    """Sleep or gym added late: the row comes back with other features, and the nightly correction built on the old
    ones goes until the next training. The same row again (NaN included) keeps it."""
    coach = client_for(api_engine, team.coach, "coach", team)
    rep, athlete = _reps(world, team, team.athletes[0])[0]
    send = lambda item: coach.post("/api/v1/ml/rede/rows", json={"items": [item]}).json()  # noqa: E731
    assert send(_item(rep, athlete, team)) == {"stored": 1, "skippedInvalid": 0}

    def oos():
        with psycopg.connect(world.admin_url) as conn:
            return conn.execute("select oos_correction, oos_porque, oos_at from ml_rede_rows where rep_id = %s", (rep,)).fetchone()

    with psycopg.connect(world.admin_url) as conn:  # the nightly job, in system context
        conn.execute("update ml_rede_rows set oos_correction = 0.012, oos_porque = %s, oos_at = now() where rep_id = %s",
                     (Jsonb([["sleepDelta", 0.008]]), rep))
    send(_item(rep, athlete, team))
    kept = oos()
    assert kept[0] == pytest.approx(0.012) and kept[1] == [["sleepDelta", 0.008]] and kept[2] is not None

    send(_item(rep, athlete, team, features=[0.75] * 31))
    assert oos() == (None, None, None)


def test_rows_other_team_refused(world, api_engine, client_for, team):
    coach_a = client_for(api_engine, world.a.coach, "coach", world.a)
    rep, athlete = _reps(world, team)[0]
    before = _rows(world, rep)
    response = coach_a.post("/api/v1/ml/rede/rows", json={"items": [_item(rep, athlete, team, features=[9.0] * 31)]})
    assert response.status_code == 200 and response.json() == {"stored": 0, "skippedInvalid": 1}
    assert _rows(world, rep) == before and all(row[0] == team.team for row in before)


def test_rows_swimmer_refused(world, api_engine, client_for, team):
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    rep, athlete = _reps(world, team)[0]
    assert swimmer.post("/api/v1/ml/rede/rows", json={"items": [_item(rep, athlete, team)]}).status_code == 403


def test_rows_batch_limit(world, api_engine, client_for, team):
    coach = client_for(api_engine, team.coach, "coach", team)
    rep, athlete = _reps(world, team)[0]
    response = coach.post("/api/v1/ml/rede/rows", json={"items": [_item(rep, athlete, team)] * 501})
    assert response.status_code == 400


def _model(world, conformal: dict) -> None:
    with psycopg.connect(world.admin_url) as conn:
        conn.execute(
            "insert into ml_rede_models (feature_version, base_version, n_rows, model, conformal) values ('1', '1.0.1+p1', 250, %s, %s)",
            (Jsonb({"columns": ["repInSet"], "categorical": ["sex"], "dump": {"tree_info": []}}), Jsonb(conformal)),
        )


def test_model_etag_and_conformal_own_team(world, api_engine, client_for):
    a, b = world.a, world.b
    coach_a = client_for(api_engine, a.coach, "coach", a)
    coach_b = client_for(api_engine, b.coach, "coach", b)
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("delete from ml_rede_models")
    assert coach_a.get("/api/v1/ml/rede/model").status_code == 204

    _model(world, {"global": 1.3, "teams": {str(b.team): 2.0}})
    got_a, got_b = coach_a.get("/api/v1/ml/rede/model"), coach_b.get("/api/v1/ml/rede/model")
    assert got_a.status_code == got_b.status_code == 200
    assert got_a.json()["conformal"] == 1.3 and got_b.json()["conformal"] == 2.0  # A never gets B's
    body = got_a.json()
    assert (body["featureVersion"], body["baseVersion"], body["columns"], body["categorical"], body["dump"]) == (
        "1", "1.0.1+p1", ["repInSet"], ["sex"], {"tree_info": []})
    assert datetime.fromisoformat(body["modelo"]).tzinfo is not None
    etag = got_a.headers["etag"]
    assert etag != got_b.headers["etag"]
    assert coach_a.get("/api/v1/ml/rede/model", headers={"If-None-Match": etag}).status_code == 304
    assert coach_b.get("/api/v1/ml/rede/model", headers={"If-None-Match": etag}).status_code == 200

    _model(world, {"global": 1.3, "teams": {str(a.team): 1.1, str(b.team): 2.0}})  # the newest is active
    newer = coach_a.get("/api/v1/ml/rede/model", headers={"If-None-Match": etag})
    assert newer.status_code == 200 and newer.json()["conformal"] == 1.1 and newer.headers["etag"] != etag


def test_models_written_only_in_system_context(world, api_engine):
    from app.core.rls import set_tenant_context

    with Session(api_engine) as session:
        set_tenant_context(session, team_id=world.a.team, user_id=world.a.coach, role="coach")
        with pytest.raises(Exception) as err:
            session.execute(text(
                "insert into ml_rede_models (feature_version, base_version, n_rows, model, conformal) "
                "values ('1', '1.0.1+p1', 1, '{}', '{}')"))
        session.rollback()
    assert "permission denied" in str(err.value)


def test_corrections_only_own_team(world, api_engine, client_for, team_factory):
    mine, other = team_factory("C" + uuid.uuid4().hex[:8].upper()), team_factory("D" + uuid.uuid4().hex[:8].upper())
    with psycopg.connect(world.admin_url) as conn:
        for t in (mine, other):
            conn.execute(
                "update ml_rede_rows set oos_correction = 0.012, oos_porque = %s, oos_at = now() where team_id = %s",
                (Jsonb([["sleepDelta", 0.008]]), t.team))
    mine_reps = [rep for rep, _ in _reps(world, mine)]
    with psycopg.connect(world.admin_url) as conn:  # a rep the training has not reached yet
        conn.execute("update ml_rede_rows set oos_correction = null where rep_id = %s", (mine_reps[0],))
    coach = client_for(api_engine, mine.coach, "coach", mine)
    since = (date.today() - timedelta(days=1)).isoformat()
    response = coach.get(f"/api/v1/ml/rede/corrections?since={since}")
    assert response.status_code == 200, response.text
    got = response.json()
    assert {c["repId"] for c in got} == {str(rep) for rep in mine_reps[1:]}
    assert got[0]["correction"] == pytest.approx(0.012) and got[0]["porque"] == [["sleepDelta", 0.008]]
    later = (date.today() + timedelta(days=1)).isoformat()
    assert coach.get(f"/api/v1/ml/rede/corrections?since={later}").json() == []
    assert coach.get("/api/v1/ml/rede/corrections?since=ontem").status_code == 400


def test_corrections_only_the_dates_asked(world, api_engine, client_for, team):
    """Ruling 34: since..until (inclusive) on the rep's date, so an old session is never cut by the cap."""
    reps = [rep for rep, _ in _reps(world, team)][:3]
    days = [date.today() - timedelta(days=d) for d in (10, 5, 1)]
    with psycopg.connect(world.admin_url) as conn:
        for rep, day in zip(reps, days):
            conn.execute("update ml_rede_rows set rep_date = %s, oos_correction = 0.01, oos_porque = '[]', oos_at = now() where rep_id = %s",
                         (day, rep))
    coach = client_for(api_engine, team.coach, "coach", team)

    def got(since, until):
        return {c["repId"] for c in coach.get(f"/api/v1/ml/rede/corrections?since={since}&until={until}").json()}

    assert got(days[1], days[1]) == {str(reps[1])}
    assert got(days[0], days[1]) == {str(reps[0]), str(reps[1])}
    assert coach.get(f"/api/v1/ml/rede/corrections?since={days[0]}&until=amanha").status_code == 400


def test_corrections_of_one_athlete_with_the_inputs_they_saw(world, api_engine, client_for, team, team_factory):
    """The athlete panel asks for one athlete (weeks of a whole team would pass the cap); never another team's athlete.
    Each correction says which day inputs its row had (seed: sleep, recovery, and gymType 0.5, a gym logged)."""
    other = team_factory("E" + uuid.uuid4().hex[:8].upper())
    with psycopg.connect(world.admin_url) as conn:
        for t in (team, other):
            conn.execute("update ml_rede_rows set oos_correction = 0.01, oos_porque = '[]', oos_at = now() where team_id = %s", (t.team,))
    athlete = team.athletes[0]
    coach = client_for(api_engine, team.coach, "coach", team)
    today = date.today().isoformat()
    got = coach.get(f"/api/v1/ml/rede/corrections?since={today}&until={today}&athleteId={athlete}").json()
    assert {c["repId"] for c in got} == {str(rep) for rep, _ in _reps(world, team, athlete)}
    assert all(c["entradas"] == ["sono", "recuperacao", "ginasio"] for c in got)
    assert coach.get(f"/api/v1/ml/rede/corrections?since={today}&athleteId={other.athletes[0]}").json() == []
    assert coach.get(f"/api/v1/ml/rede/corrections?since={today}&athleteId=nao-e-uuid").status_code == 400


def test_ledger_only_the_dates_asked(world, api_engine, client_for, team):
    """Ruling 34: since..until (inclusive) on the session's date (target_date), for the screen's ledger prediction."""
    athlete = team.athletes[0]
    days = [date.today() - timedelta(days=d) for d in (10, 5, 1)]
    with psycopg.connect(world.admin_url) as conn:
        for rep, day in zip((4, 5, 6), days):
            conn.execute(
                "insert into prediction_ledger (team_id, athlete_id, workout_id, block_id, rep_number, target_date, model, model_version, role, mean_s, predicted_by) "
                "values (%s, %s, %s, 'b1', %s, %s, 'rede', '1.0', 'champion', 71.0, %s)",
                (team.team, athlete, team.workout, rep, day, team.coach))
    coach = client_for(api_engine, team.coach, "coach", team)

    def got(since, until):
        return sorted(e["repNumber"] for e in coach.get(f"/api/v1/predictions?athleteId={athlete}&since={since}&until={until}").json())

    assert got(days[1], days[1]) == [5]
    assert got(days[0], days[1]) == [4, 5]
    assert coach.get(f"/api/v1/predictions?since={days[0]}&until=amanha").status_code == 400


def test_existing_teams_excluded(world, admin_engine):
    """021 puts every team that exists when it runs out of the training; teams created afterwards are in."""
    with admin_engine.connect() as conn:
        trans = conn.begin()
        try:
            conn.execute(text("alter table teams drop column ml_rede"))
            conn.exec_driver_sql(MIGRATION.read_text(encoding="utf-8"))
            existing = conn.execute(text("select ml_rede from teams where id = :t"), {"t": str(world.a.team)}).scalar()
            org, new = uuid.uuid4(), uuid.uuid4()
            conn.execute(text("insert into organizations (id, name) values (:o, 'Org nova')"), {"o": str(org)})
            conn.execute(text("insert into teams (id, organization_id, name, join_code) values (:t, :o, 'Nova', :c)"),
                         {"t": str(new), "o": str(org), "c": "JOIN" + new.hex[:8]})
            created = conn.execute(text("select ml_rede from teams where id = :t"), {"t": str(new)}).scalar()
            conn.exec_driver_sql(MIGRATION.read_text(encoding="utf-8"))  # running it again flips nobody back
            rerun = conn.execute(text("select ml_rede from teams where id = :t"), {"t": str(new)}).scalar()
        finally:
            trans.rollback()
    assert existing is False and created is True and rerun is True


def test_history_moving_to_another_team_drops_the_old_teams_rows(world, auth_engine, api_engine, client_for, team_factory):
    """As on join (identity.migrate_history, auth role): the times move to the new team, the old team's rows go,
    and the new team can then store its own row for the same rep."""
    from app.core.rls import set_system_context
    from app.domain.athlete_transfer import _move
    from app.domain.models import Athlete

    old_team, new_team = team_factory("M" + uuid.uuid4().hex[:8].upper()), team_factory("N" + uuid.uuid4().hex[:8].upper())
    old_id, new_id = old_team.athletes[0], uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:  # the athlete row a join creates (no records of its own yet)
        conn.execute("insert into athletes (id, team_id, name, primary_stroke, is_placeholder) values (%s, %s, 'Chegada', 'free', true)",
                     (new_id, new_team.team))
    reps = [rep for rep, _ in _reps(world, old_team, old_id)]
    with Session(auth_engine) as session:
        set_system_context(session)
        _move(session, session.get(Athlete, old_id), session.get(Athlete, new_id), datetime.now(timezone.utc))
        session.commit()
    assert reps and all(_rows(world, rep) == [] for rep in reps)
    with psycopg.connect(world.admin_url) as conn:
        workout = conn.execute("select workout_id from time_logs where id = %s", (reps[0],)).fetchone()[0]
    coach = client_for(api_engine, new_team.coach, "coach", new_team)
    item = {**_item(reps[0], new_id, new_team), "workoutId": str(workout)}
    assert coach.post("/api/v1/ml/rede/rows", json={"items": [item]}).json() == {"stored": 1, "skippedInvalid": 0}
    assert [row[0] for row in _rows(world, reps[0])] == [new_team.team]


def test_time_log_delete_cascades_row(world, api_engine, team):
    """Deleted as the API role, which has no DELETE on ml_rede_rows: the foreign key still takes the row."""
    from app.core.rls import set_tenant_context

    rep, _ = _reps(world, team)[0]
    assert _rows(world, rep)
    with Session(api_engine) as session:
        set_tenant_context(session, team_id=team.team, user_id=team.coach, role="coach")
        assert session.execute(text("delete from time_logs where id = :r"), {"r": str(rep)}).rowcount == 1
        session.commit()
    assert _rows(world, rep) == []


CRON = {"x-cron-key": "c" * 40}


@pytest.fixture
def nightly(world, api_engine, client_for, monkeypatch):
    """The real app, signed out, with the cron key set (the job runs on aquastats_auth, in system context)."""
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", CRON["x-cron-key"])
    client = client_for(api_engine, world.a.coach, "coach", world.a)
    client.cookies.clear()
    return client


def _oos(world, rep):
    with psycopg.connect(world.admin_url) as conn:
        return conn.execute("select oos_correction, oos_porque, oos_at from ml_rede_rows where rep_id = %s", (rep,)).fetchone()


def _set_oos(world, rep, value=0.5):
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("update ml_rede_rows set oos_correction = %s, oos_porque = %s, oos_at = now() where rep_id = %s",
                     (value, Jsonb([["weeklyKm", value]]), rep))


def _models(world) -> list[tuple]:
    with psycopg.connect(world.admin_url) as conn:
        return conn.execute("select id, n_rows from ml_rede_models order by trained_at desc, id desc").fetchall()


def test_train_endpoint_needs_the_cron_key(nightly):
    assert nightly.post("/api/v1/auth/internal/rede-train").status_code == 404
    assert nightly.post("/api/v1/auth/internal/rede-train", headers={"x-cron-key": "d" * 40}).status_code == 404


def test_train_endpoint_keeps_previous_on_failure(world, nightly, team, monkeypatch):
    from app.domain import rede_train

    _model(world, {"global": 1.3, "teams": {}})
    rep, _ = _reps(world, team)[0]
    _set_oos(world, rep)
    before_models, before_oos = _models(world), _oos(world, rep)

    def boom(data, today):
        raise RuntimeError("treino falhou a meio")

    monkeypatch.setattr(rede_train, "train_rede", boom)
    assert nightly.post("/api/v1/auth/internal/rede-train", headers=CRON).status_code == 500  # main.runtime_errors
    assert _models(world) == before_models and _oos(world, rep) == before_oos


def test_train_endpoint_writes_model_corrections_and_keeps_7(world, nightly, team, team_factory, monkeypatch):
    """One transaction: the new model, tonight's correction on every row read, none on a row without one or of a club
    out of the training, and only the 7 newest models. An unchanged correction is not rewritten."""
    from app.domain import rede_train

    out = team_factory("O" + uuid.uuid4().hex[:8].upper())
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("update teams set ml_rede = false where id = %s", (out.team,))
    (skip, _), (kept, _) = _reps(world, team)[:2]
    out_rep, _ = _reps(world, out)[0]
    for rep in (skip, out_rep):
        _set_oos(world, rep)
    for _ in range(8):
        _model(world, {"global": 1.3, "teams": {}})
    seen = {}

    def fake(data, today):
        seen.update(teams=set(data.team_id), shape=data.X.shape)
        corrections = [(rep, 0.0125, [("sleepDelta", 0.004)]) for rep in data.rep_id if rep != str(skip)]
        return rede_train.RedeResult(dump={"tree_info": []}, conformal={"global": 1.1, "teams": {str(team.team): 1.4}},
                                     corrections=corrections, n=len(data.rep_id))

    monkeypatch.setattr(rede_train, "train_rede", fake)
    response = nightly.post("/api/v1/auth/internal/rede-train", headers=CRON)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["trained"] is True and body["n"] >= 6 and body["seconds"] >= 0
    assert str(team.team) in seen["teams"] and str(out.team) not in seen["teams"] and seen["shape"][1] == 34

    models = _models(world)
    assert len(models) == 7 and models[0][1] == body["n"]
    with psycopg.connect(world.admin_url) as conn:
        model, conformal = conn.execute("select model, conformal from ml_rede_models where id = %s", (models[0][0],)).fetchone()
    assert model["dump"] == {"tree_info": []} and len(model["columns"]) == 34
    assert model["categorical"] == ["gymType", "sex", "seasonPhase"]
    assert conformal == {"global": 1.1, "teams": {str(team.team): 1.4}}

    assert _oos(world, skip) == (None, None, None)  # its block had no correction tonight
    assert _oos(world, out_rep) == (None, None, None)  # club out of the training
    correction, porque, at = _oos(world, kept)
    assert correction == pytest.approx(0.0125) and porque == [["sleepDelta", 0.004]] and at is not None

    assert nightly.post("/api/v1/auth/internal/rede-train", headers=CRON).json()["trained"] is True
    assert _oos(world, kept)[2] == at  # same correction: the row is not rewritten


def test_train_leaves_out_reps_marked_skipped(world, nightly, team, monkeypatch):
    """A timed rep marked skipped keeps its time and its training row (no cascade, and the device never deletes the
    row): the training must not read it (spec §6.3, "não skipped")."""
    from app.domain import rede_train

    (skipped, _), (kept, _) = _reps(world, team)[:2]
    with psycopg.connect(world.admin_url) as conn:  # as commands.upsert_time_log writes a skipped rep
        conn.execute("update time_logs set splits = %s where id = %s", (Jsonb([{"skipped": True}]), skipped))
    seen = {}

    def fake(data, today):
        seen["reps"] = set(data.rep_id)
        return None

    monkeypatch.setattr(rede_train, "train_rede", fake)
    assert nightly.post("/api/v1/auth/internal/rede-train", headers=CRON).json()["trained"] is False
    assert str(kept) in seen["reps"] and str(skipped) not in seen["reps"]


def test_train_endpoint_refuses_an_oversized_model(world, nightly, team, monkeypatch):
    from app.domain import rede_train

    _model(world, {"global": 1.3, "teams": {}})
    rep, _ = _reps(world, team)[0]
    _set_oos(world, rep)
    before_models, before_oos = _models(world), _oos(world, rep)

    def huge(data, today):
        return rede_train.RedeResult(dump={"tree_info": ["x" * 3_100_000]}, conformal={"global": 1.0, "teams": {}},
                                     corrections=[(r, 0.01, []) for r in data.rep_id], n=len(data.rep_id))

    monkeypatch.setattr(rede_train, "train_rede", huge)
    body = nightly.post("/api/v1/auth/internal/rede-train", headers=CRON).json()
    assert body["trained"] is False and "bytes" in body["reason"]
    assert _models(world) == before_models and _oos(world, rep) == before_oos
