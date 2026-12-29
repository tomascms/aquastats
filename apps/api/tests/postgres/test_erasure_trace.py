"""Erasure leaves no trace (audit 2026-12, F3; GDPR art. 17).

The deletion tests elsewhere check a list of tables by user_id and athlete_id. Here, after each way of erasing, every
column of every table is read as JSON text, and the person's ids, email and name (and their guardian's email) must
appear nowhere: a table added later, an id kept in a JSON list or an answer kept for retries fails it.

The audit found, after a swimmer deleted their account: their email in `outbox_events` and their id in
`saga_instances` (written at every sign-up, never read, never deleted; migration 024 dropped both), and their name, birth date and wellness in the
coach's answers kept for retries (`idempotency_keys`, kept until the daily cleanup 31 days later). Withdrawing health
consent left the wellness there too.

One exception, by design: another user's audit trail keeps the id of what they acted on (`audit_logs.resource_id`, a
coach's "edited athlete X"). It is a random id, and nothing it pointed to exists any more.
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta

import psycopg
import pytest

PASSWORD = "Teste-sintetico-2026"  # the conftest seed's password
KEPT = {"audit_logs": "resource_id"}  # see the module docstring
DELETE_ACCOUNT = {"password": PASSWORD, "confirm": "ELIMINAR"}


def _key() -> dict:
    return {"Idempotency-Key": uuid.uuid4().hex}


def _label(prefix: str) -> str:
    return prefix + uuid.uuid4().hex[:7].upper()


def _traces(world, needles: dict[str, str]) -> dict[str, list[str]]:
    """{table: ["needle×rows", ...]}: every table with rows that contain a needle anywhere (any case)."""
    found: dict[str, list[str]] = {}
    with psycopg.connect(world.admin_url) as conn:
        tables = [row[0] for row in conn.execute(
            "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1")]
        for table in tables:
            row_text = f"(to_jsonb(t) - '{KEPT[table]}')::text" if table in KEPT else "to_jsonb(t)::text"
            for label, needle in needles.items():
                rows = conn.execute(f'select count(*) from "{table}" t where strpos(lower({row_text}), lower(%s)) > 0', (needle,)).fetchone()[0]
                if rows:
                    found.setdefault(table, []).append(f"{label}×{rows}")
    return found


def _found_before(world, needles: dict[str, str]) -> None:
    """Every needle is somewhere before the erasure: the search finds what it looks for."""
    before = _traces(world, needles)
    seen = {entry.split("×")[0] for entries in before.values() for entry in entries}
    assert seen == set(needles), (set(needles) - seen, before)


def test_a_seeded_swimmer_deleting_their_account_leaves_no_trace(world, api_engine, client_for, team_factory):
    """The seed puts a swimmer in nearly every table (times, results, records, races, goals, heart rate, Polar, the
    network model's rows, predictions, attendance marks, selections, consents, tokens)."""
    team = team_factory(_label("R"))
    user, athlete = team.swimmers[0], team.athletes[0]
    with psycopg.connect(world.admin_url) as conn:
        email = conn.execute("select email from users where id = %s", (user,)).fetchone()[0]
        name = conn.execute("select full_name from profiles where user_id = %s", (user,)).fetchone()[0]
        athlete_name = conn.execute("select name from athletes where id = %s", (athlete,)).fetchone()[0]
        guardian = conn.execute("select guardian_email from parental_consents where user_id = %s", (user,)).fetchone()[0]
    needles = {"user": str(user), "athlete": str(athlete), "email": email, "name": name, "athleteName": athlete_name, "guardian": guardian}
    _found_before(world, needles)
    assert len(_traces(world, {"athlete": str(athlete)})) >= 10

    deleted = client_for(api_engine, user, "swimmer", team).post("/api/v1/auth/delete-account", json=DELETE_ACCOUNT)
    assert deleted.status_code == 200, deleted.text
    assert _traces(world, needles) == {}


@pytest.mark.parametrize("before_deleting", ["stays in the team", "leaves the team", "is removed by the coach"])
def test_a_swimmer_who_signed_up_and_trained_leaves_no_trace(world, api_engine, client_for, team_factory, before_deleting):
    """The real flows: choosing the role (under 13, with a guardian), joining by code, the coach editing the athlete and
    recording a time (their audit trail and answers kept for retries). Leaving, or being removed, keeps the history in
    the team; deleting the account then takes it too."""
    from app.core.passwords import hash_password

    team = team_factory(_label("S"))
    uid = uuid.uuid4()
    email, name, guardian = f"rasto.{uid.hex[:8]}@p.test", f"Rasto {uid.hex[:8]}", f"guardiao.{uid.hex[:8]}@p.test"
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("insert into users (id, email, role, is_active, is_verified, password_hash) values (%s, %s, 'pending', true, true, %s)",
                     (uid, email, hash_password(PASSWORD)))
        conn.execute("insert into profiles (user_id, full_name) values (%s, %s)", (uid, name))
        code = conn.execute("select join_code from teams where id = %s", (team.team,)).fetchone()[0]
    swimmer = client_for(api_engine, uid, "pending", team)
    eleven = date(date.today().year - 11, 1, 1).isoformat()
    chosen = swimmer.post("/api/v1/auth/choose-role", json={"role": "swimmer", "acceptTerms": True, "birthDate": eleven, "guardianEmail": guardian})
    assert chosen.status_code == 200, chosen.text
    joined = swimmer.post(f"/api/v1/auth/join/{code}", json={})
    assert joined.status_code == 200, joined.text
    with psycopg.connect(world.admin_url) as conn:
        athlete = conn.execute("select id from athletes where user_id = %s", (uid,)).fetchone()[0]

    coach = client_for(api_engine, team.coach, "coach", team)
    edited = coach.patch(f"/api/v1/athletes/{athlete}/coach", json={"groupName": "velocidade"}, headers=_key())
    assert edited.status_code == 200, edited.text
    stamp = "2026-01-10T10:00:00+00:00"
    time_body = {"id": str(uuid.uuid4()), "workoutId": str(team.workout), "blockId": "b1", "athleteId": str(athlete), "repNumber": 7,
                 "mm": 1, "ss": 2, "cc": 3, "precisionCs": 1, "splits": [], "stroke": "free", "skipped": False,
                 "recordedAt": stamp, "clientUpdatedAt": stamp}
    timed = coach.put("/api/v1/times", json=time_body, headers=_key())
    assert timed.status_code == 200, timed.text
    needles = {"user": str(uid), "athlete": str(athlete), "email": email, "name": name, "guardian": guardian}
    _found_before(world, needles)

    if before_deleting == "leaves the team":
        assert client_for(api_engine, uid, "swimmer", team).post("/api/v1/auth/leave-team").status_code == 200
    elif before_deleting == "is removed by the coach":
        assert coach.delete(f"/api/v1/athletes/{athlete}", headers=_key()).status_code == 200
    with psycopg.connect(world.admin_url) as conn:  # the history stayed with the team until now
        assert conn.execute("select count(*) from time_logs where athlete_id = %s", (athlete,)).fetchone()[0] == 1
    deleted = client_for(api_engine, uid, "swimmer", team).post("/api/v1/auth/delete-account", json=DELETE_ACCOUNT)
    assert deleted.status_code == 200, deleted.text
    assert _traces(world, needles) == {}


def test_a_coach_purging_an_athlete_leaves_no_trace_of_them(world, api_engine, client_for, team_factory):
    """Purged by the coach (an athlete without an account): under row-level security, on the API's role."""
    team = team_factory(_label("P"))
    athlete = team.athletes[2]
    coach = client_for(api_engine, team.coach, "coach", team)
    assert coach.patch(f"/api/v1/athletes/{athlete}/coach", json={"groupName": "fundo"}, headers=_key()).status_code == 200
    with psycopg.connect(world.admin_url) as conn:
        name = conn.execute("select name from athletes where id = %s", (athlete,)).fetchone()[0]
    needles = {"athlete": str(athlete), "name": name}
    _found_before(world, needles)

    purged = coach.delete(f"/api/v1/athletes/{athlete}?purge=1", headers=_key())
    assert purged.status_code == 200 and purged.json()["purged"] is True, purged.text
    assert _traces(world, needles) == {}


def test_a_coach_deleting_their_account_takes_the_whole_team(world, api_engine, client_for, team_factory):
    """The owner of a team without swimmers: the team, its organisation and everything in them."""
    team = team_factory(_label("C"))
    coach = client_for(api_engine, team.coach, "coach", team)
    placeholder = team.athletes[2]
    assert coach.patch(f"/api/v1/athletes/{placeholder}/coach", json={"groupName": "fundo"}, headers=_key()).status_code == 200
    for athlete in team.athletes[:2]:  # a team with swimmers can't be deleted: they are removed first (history kept)
        assert coach.delete(f"/api/v1/athletes/{athlete}", headers=_key()).status_code == 200
    with psycopg.connect(world.admin_url) as conn:
        email, name = conn.execute("select u.email, p.full_name from users u join profiles p on p.user_id = u.id where u.id = %s",
                                   (team.coach,)).fetchone()
        team_name = conn.execute("select name from teams where id = %s", (team.team,)).fetchone()[0]
        athlete_name = conn.execute("select name from athletes where id = %s", (placeholder,)).fetchone()[0]
    needles = {"coach": str(team.coach), "email": email, "name": name, "team": str(team.team), "org": str(team.org),
               "teamName": team_name, "athlete": str(placeholder), "athleteName": athlete_name, "workout": str(team.workout),
               "competition": str(team.competition)}
    _found_before(world, needles)

    deleted = coach.post("/api/v1/auth/delete-account", json=DELETE_ACCOUNT)
    assert deleted.status_code == 200, deleted.text
    assert _traces(world, needles) == {}


def test_withdrawing_health_consent_leaves_no_wellness_anywhere(world, api_engine, client_for, team_factory):
    """Withdrawing deletes the health data stored so far: also from the answers kept for retries."""
    team = team_factory(_label("W"))
    user, athlete = team.swimmers[0], team.athletes[0]
    birth = date(date.today().year - 20, 1, 1)
    with psycopg.connect(world.admin_url) as conn:  # an adult: their own consent, no guardian
        conn.execute("delete from parental_consents where user_id = %s", (user,))
        conn.execute("update profiles set date_of_birth = %s where user_id = %s", (birth, user))
        conn.execute("update athletes set date_of_birth = %s where id = %s", (birth, athlete))
    swimmer = client_for(api_engine, user, "swimmer", team)
    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": True}).status_code == 200
    day = (date.today() - timedelta(days=3)).isoformat()
    saved = swimmer.patch(f"/api/v1/athletes/{athlete}", json={"wellness": [{"date": day, "sleepHours": 7.75, "recovery": 4}]}, headers=_key())
    assert saved.status_code == 200, saved.text
    coach = client_for(api_engine, team.coach, "coach", team)
    assert coach.patch(f"/api/v1/athletes/{athlete}/coach", json={"groupName": "fundo"}, headers=_key()).status_code == 200
    sleep = {"sleep": '"sleepHours": 7.75'}
    _found_before(world, sleep)

    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": False}).status_code == 200
    assert _traces(world, sleep) == {}


def test_the_queues_nothing_read_are_gone(world):
    """Migration 024: outbox_events, saga_instances and saga_logs no longer exist (nothing wrote or read them)."""
    with psycopg.connect(world.admin_url) as conn:
        left = [name for name in ("outbox_events", "saga_instances", "saga_logs")
                if conn.execute("select to_regclass(%s)", (f"public.{name}",)).fetchone()[0] is not None]
    assert left == []
