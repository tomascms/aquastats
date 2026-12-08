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
