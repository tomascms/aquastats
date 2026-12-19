"""Active attacks through the real API (audit 2026-12, F1 #3, #4, #7).

Forged or altered sessions, forbidden fields in bodies (mass assignment, OWASP API3) and simultaneous requests
(race conditions). Every attack must fail closed: nothing beyond the caller's own data, no inconsistent rows,
never a 5xx.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import threading
import time
import uuid
from datetime import date

import psycopg
import pytest

PASSWORD = "Teste-sintetico-2026"  # the conftest seed's password


def key() -> dict:
    return {"Idempotency-Key": uuid.uuid4().hex}


@pytest.fixture
def team(team_factory):
    return team_factory("AT" + uuid.uuid4().hex[:6].upper())


@pytest.fixture
def other(team_factory):
    return team_factory("AO" + uuid.uuid4().hex[:6].upper())


def _one(world, sql: str, *args):
    with psycopg.connect(world.admin_url) as conn:
        return conn.execute(sql, args).fetchone()


# --- forged and altered sessions --------------------------------------------------------------------------------


def _forge(token: str, change=None, secret: bytes | None = None, signature: str | None = None) -> str:
    from app.core.sessions import _b64, _b64d, _secret

    body, sig = token.rsplit(".", 1)
    payload = json.loads(_b64d(body))
    if change:
        payload.update(change)
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    if signature is not None:
        return f"{body}.{signature}"
    if secret is not None:
        return f"{body}.{_b64(hmac.new(secret, body.encode(), hashlib.sha256).digest())}"
    return f"{body}.{sig}"  # the original signature over a changed body


@pytest.mark.parametrize("attack", [
    "payload_changed", "other_users_signature", "wrong_secret", "no_signature", "expired", "garbage", "alg_none",
])
def test_altered_access_tokens_are_refused(world, team, api_engine, client_for, attack):
    from app.core.sessions import ACCESS_COOKIE, _secret, sign_access

    swimmer = str(team.swimmers[0])
    token = sign_access(swimmer, "swimmer", str(team.team), str(team.org))
    coach_token = sign_access(str(team.coach), "coach", str(team.team), str(team.org))
    forged = {
        "payload_changed": lambda: _forge(token, {"sub": str(team.coach)}),
        "other_users_signature": lambda: _forge(token, signature=coach_token.rsplit(".", 1)[1]),
        "wrong_secret": lambda: _forge(token, {"sub": str(team.coach)}, secret=b"x" * 48),
        "no_signature": lambda: token.rsplit(".", 1)[0] + ".",
        "expired": lambda: _forge(token, {"exp": int(time.time()) - 5}, secret=_secret()),
        "garbage": lambda: "nao.e.um.token",
        "alg_none": lambda: _forge(token, {"alg": "none"}, signature=""),
    }[attack]()
    client = client_for(api_engine, team.swimmers[0], "swimmer", team)
    client.cookies.set(ACCESS_COOKIE, forged)
    for path in ("/api/v1/auth/me", "/api/v1/snapshot", "/api/v1/predictions"):
        response = client.get(path)
        assert response.status_code == 401, (attack, path, response.status_code, response.text[:200])


def test_claims_inside_a_valid_token_never_grant_more(world, team, other, api_engine, client_for):
    """Role and team come from the database. A token that claims "coach of the other team" (signed correctly, as
    after a role change or with a leaked secret for this user) still gets the swimmer's own view."""
    from app.core.sessions import ACCESS_COOKIE, sign_access

    client = client_for(api_engine, team.swimmers[0], "swimmer", team)
    client.cookies.set(ACCESS_COOKIE, sign_access(str(team.swimmers[0]), "coach", str(other.team), str(other.org)))
    snapshot = client.get("/api/v1/snapshot")
    assert snapshot.status_code == 200, snapshot.text
    assert [a["id"] for a in snapshot.json()["athletes"]] == [str(team.athletes[0])]
    assert str(other.team) not in snapshot.text and str(other.athletes[0]) not in snapshot.text
    assert client.get("/api/v1/predictions").status_code == 403
    assert client.patch("/api/v1/team", json={"name": "Tomada"}, headers=key()).status_code == 403


# --- forbidden fields (mass assignment) --------------------------------------------------------------------------

MASS = [
    # (who, method, path, body, sql returning the protected columns, args from ids)
    ("swimmer", "PATCH", "/api/v1/swimmer/profile", {"primaryStroke": "back", "teamId": "{other_team}", "role": "coach", "userId": "{coach}"},
     "select u.role, a.team_id::text, a.user_id::text from users u join athletes a on a.user_id = u.id where u.id = %s", "swimmer"),
    ("swimmer", "PATCH", "/api/v1/athletes/{athlete}", {"primaryStroke": "back", "teamId": "{other_team}", "userId": "{coach}", "isPlaceholder": True},
     "select team_id::text, user_id::text, is_placeholder from athletes where id = %s", "athlete"),
    ("coach", "PATCH", "/api/v1/athletes/{athlete}/coach", {"name": "Renomeado", "teamId": "{other_team}", "userId": "{coach}"},
     "select team_id::text, user_id::text from athletes where id = %s", "athlete"),
    ("coach", "PATCH", "/api/v1/workouts/{workout}", {"title": "Editado", "teamId": "{other_team}", "createdBy": "{other_coach}"},
     "select team_id::text, created_by::text from workouts where id = %s", "workout"),
    ("coach", "PATCH", "/api/v1/competitions/{competition}", {"venue": "Outra", "teamId": "{other_team}", "createdBy": "{other_coach}"},
     "select team_id::text, created_by::text from competitions where id = %s", "competition"),
    ("coach", "PATCH", "/api/v1/team", {"name": "Equipa", "organizationId": "{other_org}", "id": "{other_team}", "joinCode": "AAAA"},
     "select organization_id::text, join_code from teams where id = %s", "team"),
    ("coach", "PATCH", "/api/v1/profile", {"name": "Treinador", "role": "swimmer", "email": "outro@x.test", "isVerified": False},
     "select role, email, is_verified from users where id = %s", "coach"),
    ("swimmer", "PUT", "/api/v1/goals", {"athleteId": "{athlete}", "stroke": "free", "distanceM": 50, "course": "scm", "targetValue": 28.5,
                                         "author": "coach", "authorRole": "coach", "teamId": "{other_team}"},
     "select string_agg(author_role || ':' || team_id::text, ',') from goals where athlete_id = %s and kind = 'time'", "athlete"),
]


@pytest.mark.parametrize("who,method,path,body,sql,subject", MASS, ids=[f"{m[0]} {m[1]} {m[2]}" for m in MASS])
def test_forbidden_fields_change_nothing(world, team, other, api_engine, client_for, who, method, path, body, sql, subject):
    ids = {"athlete": str(team.athletes[0]), "workout": str(team.workout), "competition": str(team.competition),
           "team": str(team.team), "coach": str(team.coach), "swimmer": str(team.swimmers[0]),
           "other_team": str(other.team), "other_org": str(other.org), "other_coach": str(other.coach)}
    fill = lambda v: v.format(**ids) if isinstance(v, str) else v  # noqa: E731
    before = _one(world, sql, ids[subject])
    user = team.coach if who == "coach" else team.swimmers[0]
    response = client_for(api_engine, user, who, team).request(method, fill(path), json={k: fill(v) for k, v in body.items()}, headers=key())
    assert response.status_code < 500, response.text
    after = _one(world, sql, ids[subject])
    if subject == "athlete" and method == "PUT":  # a goal may be created, but only as the athlete's own, in their team
        assert after[0] is None or set(after[0].split(",")) <= {f"athlete:{team.team}"}, after
        return
    assert after == before, (response.status_code, response.text[:200], before, after)


# --- simultaneous requests ---------------------------------------------------------------------------------------


def _clean_answers(statuses: list) -> None:
    """Data integrity is asserted first by each test. The request that loses the race gets an answer it can act
    on (409, "cruzou-se com outro"), never a crash (audit 2026-12, A-03: they answered 500)."""
    crashed = [s for s in statuses if not (isinstance(s, int) and s < 500)]
    assert not crashed, statuses


def _parallel(n: int, work) -> list:
    results, barrier = [None] * n, threading.Barrier(n)

    def run(i):
        barrier.wait()
        try:
            results[i] = work(i)
        except Exception as exc:  # noqa: BLE001 — a crash is a result too (a 500 in production)
            results[i] = f"500:{type(exc).__name__}"

    threads = [threading.Thread(target=run, args=(i,)) for i in range(n)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    return results


def test_one_new_athlete_joining_two_teams_at_once_ends_in_one(world, team, other, api_engine, client_for):
    uid = uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("insert into users (id, email, role, is_active, is_verified) values (%s, %s, 'pending', true, true)",
                     (uid, f"corrida.{uid.hex[:8]}@at.test"))
        conn.execute("insert into profiles (user_id, full_name, date_of_birth) values (%s, 'Corrida', '1995-01-01')", (uid,))
        codes = [conn.execute("select join_code from teams where id = %s", (t.team,)).fetchone()[0] for t in (team, other)]

    def join(i):
        client = client_for(api_engine, uid, "pending", team)
        return client.post(f"/api/v1/auth/join/{codes[i % 2]}", json={"acceptTerms": True}).status_code

    codes_seen = _parallel(8, join)
    memberships = _one(world, "select count(*), string_agg(team_id::text, ',') from team_members where user_id = %s", uid)
    athletes = _one(world, "select count(*), string_agg(team_id::text, ',') from athletes where user_id = %s and deleted_at is null", uid)
    role = _one(world, "select role from users where id = %s", uid)[0]
    names = {str(team.team): "A", str(other.team): "B"}
    state = (f"athletes={athletes[0]} {[names.get(t) for t in (athletes[1] or '').split(',')]} members={memberships[0]} "
             f"{[names.get(t) for t in (memberships[1] or '').split(',')]} role={role} answers={codes_seen}")
    assert (memberships[0], athletes[0], role) == (1, 1, "swimmer"), state
    assert memberships[1] == athletes[1], state  # the athlete row is in the team the user belongs to
    _clean_answers(codes_seen)


def test_one_refresh_token_used_ten_times_at_once_gives_one_session(world, team, api_engine, client_for):
    from app.core.sessions import REFRESH_COOKIE

    login = client_for(api_engine, team.coach, "coach", team)
    login.cookies.clear()
    email = _one(world, "select email from users where id = %s", team.coach)[0]
    assert login.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).status_code == 200
    refresh = login.cookies.get(REFRESH_COOKIE)
    assert refresh

    def use(_):
        client = client_for(api_engine, team.coach, "coach", team)
        client.cookies.clear()
        client.cookies.set(REFRESH_COOKIE, refresh)
        return client.post("/api/v1/auth/refresh").status_code

    statuses = _parallel(10, use)
    assert all(isinstance(s, int) and s < 500 for s in statuses), statuses
    assert statuses.count(200) <= 1, statuses


def test_one_idempotency_key_with_different_bodies_at_once_writes_once(world, team, api_engine, client_for):
    shared = uuid.uuid4().hex

    def save(i):
        client = client_for(api_engine, team.coach, "coach", team)
        body = {"athleteId": str(team.athletes[1]), "stroke": "back", "distanceM": 200, "course": "lcm", "targetValue": 150 + i}
        return client.put("/api/v1/goals", json=body, headers={"Idempotency-Key": shared}).status_code

    statuses = _parallel(6, save)
    assert all(isinstance(s, int) and s < 500 for s in statuses), statuses
    goals = _one(world, "select count(*) from goals where athlete_id = %s and stroke = 'back' and distance_m = 200", team.athletes[1])[0]
    assert goals == 1, (statuses, goals)


def test_toggling_one_entry_at_once_never_duplicates_it(world, team, api_engine, client_for):
    body = {"competitionId": str(team.competition), "athleteId": str(team.athletes[0]), "stroke": "breast", "distanceM": 200}

    def toggle(_):
        return client_for(api_engine, team.coach, "coach", team).post("/api/v1/meet-entries/toggle", json=body, headers=key()).status_code

    statuses = _parallel(8, toggle)
    rows = _one(world, "select count(*) from meet_entries where competition_id = %s and athlete_id = %s and stroke = 'breast' and distance_m = 200",
                team.competition, team.athletes[0])[0]
    assert rows <= 1, (statuses, rows)
    _clean_answers(statuses)


def test_deleting_a_competition_while_its_results_are_saved(world, team, api_engine, client_for):
    entry = _one(world, "select id from meet_entries where competition_id = %s limit 1", team.competition)[0]

    def act(i):
        client = client_for(api_engine, team.coach, "coach", team)
        if i == 0:
            return client.delete(f"/api/v1/competitions/{team.competition}", headers=key()).status_code
        return client.put("/api/v1/meet-results", json={"entryId": str(entry), "mm": 1, "ss": 1, "cc": i}, headers=key()).status_code

    statuses = _parallel(6, act)
    gone = _one(world, "select count(*) from competitions where id = %s", team.competition)[0] == 0
    left = _one(world, "select count(*) from meet_results where entry_id = %s", entry)[0]
    assert not gone or left == 0, (statuses, left)  # a deleted meet leaves no result behind
    _clean_answers(statuses)


# --- a write that fails at commit ---------------------------------------------------------------------------------


def test_a_time_that_fails_at_commit_is_never_answered_as_saved(world, team, api_engine, client_for):
    """Audit 2026-12 (A-09): the session committed after the answer had left, so a commit that failed (a dropped
    connection, a write refused at commit) still answered 200 with the time echoed back, the phone marked it saved
    and never retried: the time was lost without a word. A trigger deferred to the commit stands in for those
    failures. Now the answer is an error, the phone keeps the time pending, and its retry saves it."""
    with psycopg.connect(world.admin_url, autocommit=True) as conn:
        conn.execute("create or replace function audit_fail_at_commit() returns trigger language plpgsql as $$ "
                     "begin raise exception 'commit refused (test)'; end $$")
        conn.execute("create constraint trigger audit_fail_at_commit after insert or update on time_logs "
                     "deferrable initially deferred for each row execute function audit_fail_at_commit()")
    client = client_for(api_engine, team.coach, "coach", team)
    client._transport.raise_server_exceptions = False  # what the phone receives, not the server's traceback
    stamp = "2026-01-10T10:00:00+00:00"
    body = {"id": str(uuid.uuid4()), "workoutId": str(team.workout), "blockId": "b1", "athleteId": str(team.athletes[0]),
            "repNumber": 9, "mm": 1, "ss": 2, "cc": 3, "precisionCs": 1, "splits": [], "stroke": "free",
            "skipped": False, "recordedAt": stamp, "clientUpdatedAt": stamp}
    same_request = {"Idempotency-Key": uuid.uuid4().hex}
    saved = "select count(*) from time_logs where workout_id = %s and rep_number = 9"
    try:
        failed = client.put("/api/v1/times", json=body, headers=same_request)
        assert _one(world, saved, team.workout)[0] == 0
        assert failed.status_code >= 500, (failed.status_code, failed.text[:120])
    finally:
        with psycopg.connect(world.admin_url, autocommit=True) as conn:
            conn.execute("drop trigger if exists audit_fail_at_commit on time_logs")
    retried = client.put("/api/v1/times", json=body, headers=same_request)  # the phone's retry, same key
    assert retried.status_code == 200, retried.text[:120]
    assert _one(world, saved, team.workout)[0] == 1
