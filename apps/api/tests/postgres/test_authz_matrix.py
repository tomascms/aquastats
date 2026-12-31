"""Authorization matrix: every API route, called as every kind of caller (audit 2026-12, OWASP API1/API5).

Each route has a policy (who may call it, on whose data). Every case then checks:
- refused: 401/403/404, the victim's rows are byte-for-byte unchanged and the answer names nothing of theirs;
- allowed: never 401/403, never 5xx;
- nothing ever answers 5xx.

Callers: anonymous, pending (role not chosen yet), swimmer A1, coach A. Targets: A1's own athlete ("own"), a
teammate's ("mate") and another team's ("other"). Every case gets fresh rows, so a refused delete is proven by
the row still being there, not by an earlier case having removed it. Object-level refusals also run on a
superuser connection (RLS off), so the application's own checks are tested without the database's help.

A route added to the API without an entry here fails `test_every_route_is_in_the_matrix`.
"""
from __future__ import annotations

import base64
import json
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone

import psycopg
import pytest
from psycopg.types.json import Jsonb
from sqlalchemy import text

TODAY = date.today().isoformat()
PASSWORD = "Teste-sintetico-2026"  # the conftest seed's password
REFUSED = {401, 403, 404}
BLOCKS = [{"id": "w1", "type": "main", "rounds": 1, "noSendOff": False,
           "segments": [{"id": "s1", "reps": 4, "distanceM": 50, "stroke": "free"}], "betweenRounds": None}]

# Who may call: public, any signed-in user, a team member, swimmers only, coaches only, the athlete themselves or
# their coach, only the athlete themselves, nobody without the cron key, or nobody at all (retired route: 410).
PUBLIC, USER, MEMBER, SWIMMER, COACH, SELF, SELF_ONLY, INTERNAL, GONE, NOT_COACH = (
    "public", "user", "member", "swimmer", "coach", "self", "self_only", "internal", "gone", "not_coach")
# A real Lenex file, so a refused import is refused for ownership and not because the file is unreadable.
LENEX = base64.b64encode(b"""<?xml version="1.0" encoding="UTF-8"?><LENEX version="3.0"><MEETS>
<MEET name="Torneio Matriz" city="Braga" course="SCM" nation="POR"><SESSIONS><SESSION number="1" date="2026-12-12"><EVENTS>
<EVENT eventid="11" number="1"><SWIMSTYLE distance="50" stroke="FREE" relaycount="1" /></EVENT></EVENTS></SESSION></SESSIONS>
<CLUBS><CLUB clubid="7" name="Clube Matriz" code="MTZ" nation="POR"><ATHLETES>
<ATHLETE athleteid="100" firstname="Pessoa" lastname="Desconhecida" birthdate="2004-03-02" gender="M">
<RESULTS><RESULT eventid="11" swimtime="00:00:25.73" /></RESULTS></ATHLETE></ATHLETES></CLUB></CLUBS></MEET></MEETS></LENEX>""").decode()


@dataclass(frozen=True)
class Spec:
    method: str
    path: str
    policy: str
    body: object = None
    # Targets the case is run against; routes that name no row run once, on the caller's own data.
    targets: tuple[str, ...] = ("own",)
    # The caller's own account or membership changes (logout, delete…): allowed cases get a throwaway team.
    fresh_actor: bool = False
    # Cross-team ids in the body are ignored or replaced instead of refused: the call may succeed, but the victim's
    # rows must not change and the answer must not name them.
    cross_ignored: bool = False
    # A swimmer's call always lands on their own athlete, whatever id they send.
    swimmer_redirect: bool = False
    query: dict = field(default_factory=dict)
    # Status codes that only mean "not configured in this test environment" (no engine, no Google/Polar keys).
    tolerate: frozenset = frozenset()
    # (module, attribute, value) set for the case: turns an integration on so its own checks are reached.
    patches: tuple = ()


ROW_TARGETS = ("own", "mate", "other")
SPECS: list[Spec] = [
    # --- infrastructure ---
    Spec("GET", "/api/v1/health", PUBLIC),
    Spec("GET", "/api/v1/health/ready", PUBLIC, tolerate=frozenset({503})),  # the module engine is not used by tests
    Spec("GET", "/api/v1/sync", PUBLIC),
    Spec("PUT", "/api/v1/sync", PUBLIC),
    Spec("POST", "/api/v1/client-errors", PUBLIC, {"route": "/x", "message": "erro", "stack": ""}),
    # --- authentication (public by design: credentials or a signed token are the check) ---
    Spec("GET", "/api/v1/auth/status", PUBLIC),
    Spec("GET", "/api/v1/auth/google/start", PUBLIC, tolerate=frozenset({503})),  # 503: Google keys not set in tests
    Spec("GET", "/api/v1/auth/google/callback", PUBLIC, query={"code": "x", "state": "x"}, tolerate=frozenset({503})),
    Spec("POST", "/api/v1/auth/google", PUBLIC, {"credential": "x"}, tolerate=frozenset({503})),
    Spec("POST", "/api/v1/auth/register", PUBLIC, {"email": "{fresh_email}", "password": PASSWORD + "x1", "acceptTerms": True, "birthDate": "1990-01-01"}),
    Spec("POST", "/api/v1/auth/login", PUBLIC, {"email": "ninguem@mx.test", "password": "errada-123456"}),
    Spec("POST", "/api/v1/auth/forgot", PUBLIC, {"email": "ninguem@mx.test"}),
    Spec("POST", "/api/v1/auth/reset", PUBLIC, {"token": "x.y", "password": PASSWORD + "x2"}),
    Spec("POST", "/api/v1/auth/confirm", PUBLIC, {"token": "x.y"}),
    Spec("POST", "/api/v1/auth/resend-confirmation", PUBLIC, {"email": "ninguem@mx.test"}),
    Spec("POST", "/api/v1/auth/refresh", PUBLIC),
    Spec("GET", "/api/v1/auth/join/{join_code}", PUBLIC),
    Spec("POST", "/api/v1/auth/guardian/view", PUBLIC, {"token": "x.y"}),
    Spec("POST", "/api/v1/auth/guardian/decide", PUBLIC, {"token": "x.y", "decision": "grant"}),
    Spec("GET", "/api/v1/coach-approval", PUBLIC, query={"t": "x.y"}),
    Spec("POST", "/api/v1/coach-approval", PUBLIC, {"t": "x.y", "decision": "approve"}),
    Spec("GET", "/api/v1/integrations/polar/callback", PUBLIC, query={"code": "x", "state": "x"}),
    # --- the signed-in user's own account ---
    Spec("GET", "/api/v1/auth/me", USER),
    Spec("GET", "/api/v1/auth/export", USER),
    Spec("GET", "/api/v1/auth/join/{join_code}/details", USER),
    Spec("POST", "/api/v1/auth/join/{join_code}", USER, {"acceptTerms": True, "birthDate": "1990-01-01"}, fresh_actor=True),
    Spec("POST", "/api/v1/auth/choose-role", USER, {"role": "swimmer", "acceptTerms": True, "birthDate": "1990-01-01"}, fresh_actor=True),
    Spec("POST", "/api/v1/auth/leave-team", USER, fresh_actor=True),
    Spec("POST", "/api/v1/auth/change-password", USER, {"currentPassword": PASSWORD, "newPassword": PASSWORD + "-novo"}, fresh_actor=True),
    Spec("POST", "/api/v1/auth/delete-account", USER, {"confirm": "ELIMINAR", "password": PASSWORD}, fresh_actor=True),
    Spec("POST", "/api/v1/auth/logout", PUBLIC, fresh_actor=True),  # idempotent: without a session it only clears cookies
    Spec("POST", "/api/v1/auth/guardian-consent", USER, {"guardianEmail": "responsavel@mx.test", "birthDate": "2015-01-01", "acceptTerms": True}, fresh_actor=True),
    Spec("PUT", "/api/v1/auth/health-consent", USER, {"grant": True}, fresh_actor=True),
    Spec("PUT", "/api/v1/auth/model-choices", USER, {"use": True}, fresh_actor=True),
    Spec("POST", "/api/v1/auth/accept-terms", USER, fresh_actor=True),
    Spec("GET", "/api/v1/auth/coach-request", USER),
    Spec("POST", "/api/v1/auth/coach-request", USER, {"name": "Treinador Novo", "contact": "x", "teamName": "Clube", "message": "olá", "acceptTerms": True}, fresh_actor=True),
    # The athlete's own profile; a pending user sees the profile they are filling in. Coaches have none.
    Spec("GET", "/api/v1/swimmer/profile", NOT_COACH),
    Spec("PATCH", "/api/v1/swimmer/profile", NOT_COACH, {"primaryStroke": "back"}),
    # --- team data ---
    Spec("GET", "/api/v1/snapshot", MEMBER),
    Spec("GET", "/api/v1/integrations/status", MEMBER),
    Spec("GET", "/api/v1/integrations/polar/start", SWIMMER, patches=(("app.domain.polar", "enabled", lambda: True),)),
    Spec("POST", "/api/v1/integrations/polar/sync", MEMBER),
    Spec("DELETE", "/api/v1/integrations/polar", MEMBER, fresh_actor=True),
    Spec("POST", "/api/v1/athletes", GONE, {"name": "Atleta Novo", "primaryStroke": "free"}),  # athletes join by invite
    Spec("PATCH", "/api/v1/athletes/{athlete}", SELF_ONLY, {"primaryStroke": "back"}, targets=ROW_TARGETS),
    Spec("PATCH", "/api/v1/athletes/{athlete}/coach", COACH, {"name": "Renomeado"}, targets=("own", "other")),
    Spec("DELETE", "/api/v1/athletes/{spare_athlete}", COACH, targets=("own", "other")),
    Spec("POST", "/api/v1/workouts", COACH, {"date": TODAY, "shift": "morning", "course": "scm", "athleteIds": ["{athlete}"], "blocks": BLOCKS}, targets=("own", "other"), cross_ignored=True),
    Spec("PATCH", "/api/v1/workouts/{workout}", COACH, {"title": "Editado"}, targets=("own", "other")),
    Spec("DELETE", "/api/v1/workouts/{workout}", COACH, targets=("own", "other")),
    Spec("PUT", "/api/v1/times", COACH, {"workoutId": "{workout}", "blockId": "w1", "athleteId": "{athlete}", "repNumber": 3, "mm": 0, "ss": 31, "cc": 5}, targets=("own", "other")),
    Spec("POST", "/api/v1/competitions", COACH, {"date": TODAY, "course": "scm", "athleteIds": ["{athlete}"]}, targets=("own", "other"), cross_ignored=True),
    Spec("PATCH", "/api/v1/competitions/{competition}", COACH, {"venue": "Outra piscina"}, targets=("own", "other")),
    Spec("DELETE", "/api/v1/competitions/{competition}", COACH, targets=("own", "other")),
    Spec("POST", "/api/v1/meet-entries/toggle", COACH, {"competitionId": "{competition}", "athleteId": "{athlete}", "stroke": "back", "distanceM": 50}, targets=("own", "other")),
    Spec("PUT", "/api/v1/meet-entries", COACH, {"id": "{entry}", "competitionId": "{competition}", "athleteId": "{athlete}", "stroke": "free", "distanceM": 100, "seedMm": 1}, targets=("own", "other")),
    Spec("DELETE", "/api/v1/meet-entries/{entry}", COACH, targets=("own", "other")),
    Spec("PUT", "/api/v1/meet-results", COACH, {"entryId": "{entry}", "mm": 0, "ss": 59, "cc": 10}, targets=("own", "other")),
    Spec("POST", "/api/v1/meet-files/lenex", COACH, {"competitionId": "{competition}", "data": LENEX, "clubKey": "7", "dryRun": True}, targets=("own", "other")),
    Spec("POST", "/api/v1/meet-files/lenex", COACH, {"competitionId": "{competition}", "data": LENEX, "clubKey": "7"}, targets=("own", "other")),
    Spec("PUT", "/api/v1/competitions/{competition}/live", COACH, {"url": None}, targets=("own", "other")),
    Spec("POST", "/api/v1/competitions/{competition}/live/sync", COACH, targets=("own", "other")),
    Spec("POST", "/api/v1/live/sync", COACH),
    Spec("POST", "/api/v1/athletes/{athlete}/swimrankings", SELF, {"text": "sem resultados", "dryRun": True}, targets=ROW_TARGETS),
    Spec("PUT", "/api/v1/athletes/{athlete}/records/splits", SELF, {"course": "scm", "stroke": "free", "distanceM": 100, "splits": []}, targets=ROW_TARGETS),
    Spec("POST", "/api/v1/predictions", COACH, {"model": "rede", "modelVersion": "1.0", "role": "champion", "horizon": "day", "items": [
        {"athleteId": "{athlete}", "workoutId": "{workout}", "blockId": "w1", "repNumber": 2, "targetDate": TODAY, "meanS": 32.1, "loS": 31.0, "hiS": 33.5, "nominal": 0.8}]},
        targets=("own", "other"), cross_ignored=True),
    Spec("GET", "/api/v1/predictions", COACH, query={"athleteId": "{athlete}"}, targets=("own", "other"), cross_ignored=True),
    Spec("POST", "/api/v1/ml/rede/rows", COACH, {"items": [{
        "repId": "{rep}", "athleteId": "{athlete}", "workoutId": "{workout}", "date": TODAY, "featureVersion": "1", "baseVersion": "1.0.1+p1",
        "baseMeanDay": 70.0, "baseLoDay": 68.0, "baseHiDay": 72.0, "features": [0.25] * 31, "health": [1.5, None, -0.5], "timeMid": 70.5, "precision": 100}]},
        targets=("own", "other"), cross_ignored=True),
    Spec("GET", "/api/v1/ml/rede/model", COACH),
    Spec("GET", "/api/v1/ml/rede/corrections", COACH, query={"athleteId": "{athlete}"}, targets=("own", "other"), cross_ignored=True),
    Spec("PUT", "/api/v1/goals", SELF, {"athleteId": "{athlete}", "stroke": "free", "distanceM": 100, "course": "scm", "targetValue": 61.5}, targets=ROW_TARGETS),
    Spec("PUT", "/api/v1/goals", SELF, {"id": "{goal}", "athleteId": "{athlete}", "stroke": "free", "distanceM": 100, "course": "scm", "targetValue": 60.5}, targets=ROW_TARGETS),
    Spec("DELETE", "/api/v1/goals/{goal}", SELF, targets=ROW_TARGETS),
    Spec("POST", "/api/v1/hr/upload", SELF, {"athleteId": "{athlete}", "filename": "x.fit", "data": base64.b64encode(b"nao e um fit").decode()}, targets=ROW_TARGETS, swimmer_redirect=True),
    Spec("GET", "/api/v1/hr/{hr}", SELF, targets=ROW_TARGETS),
    Spec("DELETE", "/api/v1/hr/{hr}", SELF, targets=ROW_TARGETS),
    Spec("PUT", "/api/v1/race-sessions", COACH, {"athleteId": "{athlete}", "course": "scm", "distanceM": 100, "stroke": "free", "date": TODAY}, targets=("own", "other")),
    Spec("PUT", "/api/v1/race-sessions", COACH, {"id": "{race}", "athleteId": "{athlete}", "course": "scm", "distanceM": 100, "stroke": "free", "date": TODAY}, targets=("own", "other")),
    Spec("DELETE", "/api/v1/race-sessions/{race}", COACH, targets=("own", "other")),
    Spec("PUT", "/api/v1/season-plans", COACH, {"id": "{plan}", "name": "Época", "start": TODAY, "end": "2027-07-31"}, targets=("own", "other"), cross_ignored=True),
    Spec("DELETE", "/api/v1/season-plans/{plan}", COACH, targets=("own", "other")),
    Spec("PUT", "/api/v1/attendance", COACH, {"id": "{attendance}", "date": TODAY, "marks": [{"athleteId": "{athlete}", "status": "present"}]}, targets=("own", "other")),
    Spec("PATCH", "/api/v1/team", COACH, {"name": "Equipa renomeada"}),
    Spec("PATCH", "/api/v1/profile", COACH, {"name": "Treinador Renomeado"}),
    # --- cron jobs: nobody without the key ---
    Spec("POST", "/api/v1/auth/internal/retention", INTERNAL),
    Spec("POST", "/api/v1/auth/internal/rede-train", INTERNAL),
    Spec("POST", "/api/v1/auth/internal/backup-branch", INTERNAL),
]


def _expected(spec: Spec, actor: str, target: str) -> str:
    """'allow', 'deny', 'public', 'ignored' (cross ids dropped) or 'redirect' (lands on the caller's own athlete)."""
    if spec.policy == PUBLIC:
        return "public"
    if spec.policy == GONE:
        return "gone"
    if spec.policy == INTERNAL or actor == "anon":
        return "deny"
    if spec.policy == USER:
        return "allow"
    if spec.policy == NOT_COACH:
        return "deny" if actor == "coach" else "allow"
    if actor == "pending":
        return "deny"
    if spec.policy == MEMBER:
        return "allow"
    if spec.policy == SWIMMER:
        return "allow" if actor == "swimmer" else "deny"
    if spec.policy == COACH:
        if actor != "coach":
            return "deny"
        return "allow" if target == "own" else ("ignored" if spec.cross_ignored else "deny")
    if spec.policy == SELF_ONLY:
        return "allow" if actor == "swimmer" and target == "own" else "deny"
    # SELF: the athlete themselves, or any coach of the team.
    if actor == "coach":
        return "allow" if target in ("own", "mate") else "deny"
    if target == "own":
        return "allow"
    return "redirect" if spec.swimmer_redirect else "deny"


CASES = [(spec, actor, target) for spec in SPECS for actor in ("anon", "pending", "swimmer", "coach") for target in spec.targets]


def _case_id(case) -> str:
    spec, actor, target = case
    return f"{spec.method} {spec.path} [{spec.body and json.dumps(spec.body)[:20] or ''}] as {actor} on {target}"


# --- fixtures -------------------------------------------------------------------------------------------------

_SHARED: dict = {}


@pytest.fixture
def teams(team_factory):
    """Two teams of the matrix's own (the session's teams A and B stay as other tests expect them)."""
    if not _SHARED:
        _SHARED["a"] = team_factory("MXA")
        _SHARED["b"] = team_factory("MXB")
    return _SHARED["a"], _SHARED["b"]


def _pending_user(admin_url: str) -> uuid.UUID:
    uid = uuid.uuid4()
    with psycopg.connect(admin_url, autocommit=True) as conn:
        conn.execute("insert into users (id, email, role, is_active, is_verified) values (%s, %s, 'pending', true, true)",
                     (uid, f"pendente.{uid.hex[:8]}@mx.test"))
        conn.execute("insert into profiles (user_id, full_name) values (%s, 'Pendente')", (uid,))
    return uid


def _fresh(admin_url: str, team, athlete: uuid.UUID) -> dict:
    """New rows of every kind for one athlete of `team`: whatever a case does to them, nothing else is touched."""
    ids: dict[str, str] = {}
    with psycopg.connect(admin_url, autocommit=True) as conn:
        one = lambda sql, args: str(conn.execute(sql, args).fetchone()[0])  # noqa: E731
        workout = one("insert into workouts (team_id, created_by, title, workout_date, shift, athlete_ids, blocks, extra) "
                      "values (%s, %s, 'Treino matriz', %s, 'afternoon', %s, %s, %s) returning id",
                      (team.team, team.coach, date.today(), [athlete], Jsonb(BLOCKS), Jsonb({"course": "scm"})))
        competition = one("insert into competitions (team_id, created_by, title, meet_date, course, athlete_ids) "
                          "values (%s, %s, 'Prova matriz', %s, 'scm', %s) returning id", (team.team, team.coach, date.today(), [athlete]))
        entry = one("insert into meet_entries (competition_id, athlete_id, stroke, distance_m) values (%s, %s, 'free', 100) returning id",
                    (competition, athlete))
        conn.execute("insert into meet_results (entry_id, mm, ss, cc, recorded_by) values (%s, 1, 4, 0, %s)", (entry, team.coach))
        rep = one("insert into time_logs (workout_id, block_id, athlete_id, rep_number, mm, ss, cc, stroke, recorded_by) "
                  "values (%s, 'w1', %s, 1, 0, 32, 0, 'free', %s) returning id", (workout, athlete, team.coach))
        ids.update(
            workout=workout, competition=competition, entry=entry, rep=rep, athlete=str(athlete),
            goal=one("insert into goals (team_id, athlete_id, author_role, author_user_id, kind, text) values (%s, %s, 'coach', %s, 'other', 'matriz') returning id",
                     (team.team, athlete, team.coach)),
            hr=one("insert into hr_sessions (team_id, athlete_id, workout_id, source, external_id, started_at) values (%s, %s, %s, 'file', %s, %s) returning id",
                   (team.team, athlete, workout, uuid.uuid4().hex, datetime.now(timezone.utc))),
            race=one("insert into race_sessions (team_id, athlete_id, competition_id, session_date, course, distance_m, stroke, created_by) "
                     "values (%s, %s, %s, %s, 'scm', 100, 'free', %s) returning id", (team.team, athlete, competition, date.today(), team.coach)),
            plan=one("insert into season_plans (team_id, name, start_date, end_date, created_by) values (%s, 'Plano matriz', %s, %s, %s) returning id",
                     (team.team, date.today(), date.today() + timedelta(days=200), team.coach)),
            attendance=one("insert into attendance_sessions (team_id, workout_id, session_date, marks, created_by) values (%s, %s, %s, %s, %s) returning id",
                           (team.team, workout, date.today(), Jsonb([{"athleteId": str(athlete), "status": "present"}]), team.coach)),
            spare_athlete=one("insert into athletes (team_id, name, primary_stroke, is_placeholder) values (%s, 'Suplente matriz', 'free', true) returning id",
                              (team.team,)),
            join_code=conn.execute("select join_code from teams where id = %s", (team.team,)).fetchone()[0],
        )
    return ids


# Every table that holds a team's data, and how to find the team of a row.
TEAM_TABLES = {
    "teams": "id", "team_members": "team_id", "athletes": "team_id", "workouts": "team_id", "competitions": "team_id",
    "season_plans": "team_id", "attendance_sessions": "team_id", "goals": "team_id", "hr_sessions": "team_id",
    "race_sessions": "team_id", "prediction_ledger": "team_id", "ml_rede_rows": "team_id", "polar_links": "team_id",
    "time_logs": "(select w.team_id from workouts w where w.id = time_logs.workout_id)",
    "meet_entries": "(select c.team_id from competitions c where c.id = meet_entries.competition_id)",
    "meet_results": "(select c.team_id from meet_entries me join competitions c on c.id = me.competition_id where me.id = meet_results.entry_id)",
    "personal_records": "(select a.team_id from athletes a where a.id = personal_records.athlete_id)",
    "users": "(select tm.team_id from team_members tm where tm.user_id = users.id)",
    "profiles": "(select tm.team_id from team_members tm where tm.user_id = profiles.user_id)",
}


def _digest(admin_url: str, team_id) -> dict:
    with psycopg.connect(admin_url) as conn:
        return {
            table: conn.execute(f"select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from {table} x where {expr.replace(table + '.', 'x.')} = %s",
                                (team_id,)).fetchone()[0]
            for table, expr in TEAM_TABLES.items()
        }


def _fill(value, ids: dict):
    if isinstance(value, str):
        try:
            return value.format(**ids)
        except (KeyError, IndexError):
            return value
    if isinstance(value, list):
        return [_fill(item, ids) for item in value]
    if isinstance(value, dict):
        return {k: _fill(v, ids) for k, v in value.items()}
    return value


def _actor_client(client_for, api_engine, engine, actor: str, team, world):
    if actor == "coach":
        return client_for(engine, team.coach, "coach", team)
    if actor == "swimmer":
        return client_for(engine, team.swimmers[0], "swimmer", team)
    if actor == "pending":
        uid = _pending_user(world.admin_url)
        client = client_for(engine, uid, "pending", team)
        from app.core.sessions import ACCESS_COOKIE, sign_access

        # A pending user has just signed in (registration is the only way to that state): a fresh session.
        client.cookies.set(ACCESS_COOKIE, sign_access(str(uid), "pending", "", "", fresh=True))
        return client
    client = client_for(engine, team.coach, "coach", team)
    client.cookies.clear()
    return client


def _call(client, spec: Spec, ids: dict):
    headers = {} if spec.method == "GET" else {"Idempotency-Key": uuid.uuid4().hex}
    return client.request(spec.method, _fill(spec.path, ids), json=_fill(spec.body, ids), params=_fill(spec.query, ids) or None,
                          headers=headers, follow_redirects=False)


def _names_victim(response, victim_ids: dict) -> list[str]:
    """Ids of the victim's rows that appear in the answer (a refused call must not echo any)."""
    body = response.text
    return [key for key, value in victim_ids.items() if key not in ("join_code",) and value and value in body]


# --- the matrix -------------------------------------------------------------------------------------------------


def test_every_route_is_in_the_matrix():
    from fastapi.routing import APIRoute

    from app.main import app

    routes = set()
    for route in app.routes:
        inner = route.original_router.routes if hasattr(route, "original_router") else [route]
        for sub in inner:
            if isinstance(sub, APIRoute):
                routes |= {(method, sub.path) for method in sub.methods - {"HEAD", "OPTIONS"}}
    normalise = lambda path: re.sub(r"\{[^}]+\}", "{x}", path)  # noqa: E731
    spec_paths = {(spec.method, normalise(spec.path)) for spec in SPECS}
    api_paths = {(m, normalise(p)) for m, p in routes}
    assert api_paths - spec_paths == set(), "routes with no authorization policy in the matrix"
    assert spec_paths - api_paths == set(), "matrix entries for routes that no longer exist"


@pytest.mark.parametrize("case", CASES, ids=[_case_id(c) for c in CASES])
def test_matrix(case, world, teams, api_engine, admin_engine, client_for, team_factory, monkeypatch):
    spec, actor, target = case
    expected = _expected(spec, actor, target)
    for module, attribute, value in spec.patches:
        monkeypatch.setattr(f"{module}.{attribute}", value)
    a, b = teams
    team = a
    if spec.fresh_actor and actor != "anon" and expected in ("allow", "public"):
        team = team_factory("MXF" + uuid.uuid4().hex[:6].upper())
    victim_team, victim_athlete = {"own": (team, team.athletes[0]), "mate": (team, team.athletes[1]), "other": (b, b.athletes[0])}[target]
    ids = _fresh(world.admin_url, victim_team, victim_athlete)
    ids["fresh_email"] = f"novo.{uuid.uuid4().hex[:10]}@mx.test"
    engines = [("api", api_engine)]
    if expected in ("deny", "ignored", "redirect") and target in ("mate", "other"):
        engines.append(("superuser", admin_engine))  # the application's own check, without RLS

    for label, engine in engines:
        if label == "superuser":
            ids = {**_fresh(world.admin_url, victim_team, victim_athlete), "fresh_email": f"novo.{uuid.uuid4().hex[:10]}@mx.test"}
        client = _actor_client(client_for, api_engine, engine, actor, team, world)
        watch = victim_team.team if target != "own" or expected == "deny" else None
        before = _digest(world.admin_url, watch) if watch else None
        response = _call(client, spec, ids)
        where = f"{spec.method} {spec.path} as {actor} on {target} ({label}): {response.status_code} {response.text[:200]}"
        assert response.status_code < 500 or response.status_code in spec.tolerate, where
        if expected == "public":
            continue
        if expected == "gone":
            assert response.status_code == 410, where
            continue
        if expected == "allow":
            assert response.status_code not in (401, 403), where
            continue
        if expected == "deny":
            assert response.status_code in REFUSED, where
        victim = {k: v for k, v in ids.items() if k not in ("fresh_email",)} if target != "own" else {}
        assert _names_victim(response, victim) == [], where
        if before is not None:
            assert _digest(world.admin_url, watch) == before, "victim's rows changed: " + where


@pytest.mark.parametrize("method,path,body,table,column", [
    ("POST", "/api/v1/workouts", {"date": TODAY, "shift": "morning", "course": "scm", "athleteIds": ["{other}"], "blocks": BLOCKS}, "workouts", "athlete_ids"),
    ("PATCH", "/api/v1/workouts/{workout}", {"athleteIds": ["{other}"]}, "workouts", "athlete_ids"),
    ("POST", "/api/v1/competitions", {"date": TODAY, "course": "scm", "athleteIds": ["{other}"]}, "competitions", "athlete_ids"),
    ("PATCH", "/api/v1/competitions/{competition}", {"athleteIds": ["{other}"]}, "competitions", "athlete_ids"),
    ("PUT", "/api/v1/attendance", {"date": TODAY, "workoutId": "{workout}", "marks": [{"athleteId": "{other}", "status": "present"}]}, "attendance_sessions", "marks"),
    ("PUT", "/api/v1/times", {"workoutId": "{workout}", "blockId": "w1", "athleteId": "{other}", "repNumber": 2, "mm": 0, "ss": 30, "cc": 0}, "time_logs", "athlete_id"),
    ("POST", "/api/v1/meet-entries/toggle", {"competitionId": "{competition}", "athleteId": "{other}", "stroke": "fly", "distanceM": 50}, "meet_entries", "athlete_id"),
    ("PUT", "/api/v1/goals", {"athleteId": "{other}", "stroke": "free", "distanceM": 50, "course": "scm", "targetValue": 29.0}, "goals", "athlete_id"),
])
def test_own_rows_never_point_at_another_team(world, teams, api_engine, client_for, method, path, body, table, column):
    """Cross-reference injection: an id of another team's athlete inside the coach's own workout, meet, roll call…"""
    a, b = teams
    ids = {**_fresh(world.admin_url, a, a.athletes[0]), "other": str(b.athletes[0])}
    client = client_for(api_engine, a.coach, "coach", a)
    response = client.request(method, _fill(path, ids), json=_fill(body, ids), headers={"Idempotency-Key": uuid.uuid4().hex})
    assert response.status_code < 500, response.text
    with psycopg.connect(world.admin_url) as conn:
        expr = TEAM_TABLES[table].replace(table + ".", "x.")
        hits = conn.execute(f"select count(*) from {table} x where {expr} = %s and x.{column}::text like %s",
                            (a.team, f"%{b.athletes[0]}%")).fetchone()[0]
    assert hits == 0, f"{method} {path}: team A's {table} now references team B's athlete ({response.status_code} {response.text[:200]})"
