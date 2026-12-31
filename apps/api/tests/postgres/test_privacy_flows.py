"""GDPR flows through the real routes: parental consent for under-13s, uniform signup (audit #15), export and
the inactive-account retention job, with the API on aquastats_api and the auth flows on aquastats_auth."""
from __future__ import annotations

import base64
import math
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import psycopg
import pytest
from psycopg.types.json import Jsonb
from sqlalchemy import text

from app.domain import privacy

PASSWORD = "Sintetico-registo-2026"  # synthetic accounts of a throwaway local database
UNIFORM = {"ok": True, "needsConfirmation": True, "next": "/confirmar-pendente"}


def key():
    return {"Idempotency-Key": uuid.uuid4().hex}


def eleven() -> str:
    return date(date.today().year - 11, 1, 1).isoformat()


@pytest.fixture
def anonymous(world, api_engine, client_for):
    """The real app, signed out (auth flows on aquastats_auth)."""
    client = client_for(api_engine, world.a.coach, "coach", world.a)
    client.cookies.clear()
    return client


@pytest.fixture
def team(team_factory):
    return team_factory("P" + uuid.uuid4().hex[:8].upper())  # 8 hex: 3 collided between teams of one run (users_email_key)


def _consent(world, user_id, status: str) -> str:
    """Puts the athlete's consent in `status` and returns a guardian link token for it."""
    nonce = uuid.uuid4().hex
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("update parental_consents set status = %s, nonce = %s where user_id = %s", (status, nonce, user_id))
    row = SimpleNamespace(user_id=user_id, nonce=nonce)
    return privacy.guardian_token(row, datetime.now(timezone.utc) + timedelta(days=7))


def test_signup_answer_is_the_same_for_an_existing_email(anonymous):
    client = anonymous
    body = {"password": PASSWORD + "x1", "acceptTerms": True, "birthDate": "1990-01-01"}
    taken = client.post("/api/v1/auth/register", json={**body, "email": "treinador.a@a.test"})
    fresh = client.post("/api/v1/auth/register", json={**body, "email": f"novo.{uuid.uuid4().hex[:6]}@p.test"})
    assert taken.status_code == fresh.status_code == 200
    assert taken.json() == UNIFORM
    assert {k: v for k, v in fresh.json().items() if k in UNIFORM} == UNIFORM


@pytest.mark.parametrize("before", [None, "2026-11-22"])
def test_an_account_with_older_terms_or_none_is_asked_for_the_new_ones(world, api_engine, client_for, team, before):
    """The terms promise it (§9). The five accounts in production had never accepted any (audit 2026-12)."""
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("update users set terms_version = %s, terms_accepted_at = null where id = %s", (before, team.coach))
    coach = client_for(api_engine, team.coach, "coach", team)
    assert coach.get("/api/v1/auth/me").json()["termsCurrent"] is False
    assert coach.post("/api/v1/auth/accept-terms").json() == {"ok": True}
    assert coach.get("/api/v1/auth/me").json()["termsCurrent"] is True
    with psycopg.connect(world.admin_url) as conn:
        assert conn.execute("select terms_version, terms_accepted_at > now() - interval '1 minute' from users where id = %s", (team.coach,)).fetchone() == (privacy.TERMS_VERSION, True)


def test_signup_needs_terms_and_a_guardian_under_13(anonymous, admin_engine):
    client = anonymous
    email = f"crianca.{uuid.uuid4().hex[:6]}@p.test"
    body = {"email": email, "password": PASSWORD + "x1", "birthDate": eleven()}
    assert client.post("/api/v1/auth/register", json=body).status_code == 400  # terms
    assert client.post("/api/v1/auth/register", json={**body, "acceptTerms": True}).status_code == 400  # guardian
    done = client.post("/api/v1/auth/register", json={**body, "acceptTerms": True, "guardianEmail": "pai@p.test"}).json()
    assert done["guardianUrl"].startswith("/responsavel/")
    token = done["guardianUrl"].rsplit("/", 1)[1]
    assert client.post("/api/v1/auth/guardian/view", json={"token": token}).json()["status"] == "pending"
    assert client.post("/api/v1/auth/guardian/decide", json={"token": token, "decision": "grant"}).json()["status"] == "granted"
    with admin_engine.connect() as conn:
        row = conn.execute(text("select u.terms_version, c.guardian_email from users u join parental_consents c on c.user_id = u.id where u.email = :e"), {"e": email}).one()
    assert tuple(row) == (privacy.TERMS_VERSION, "pai@p.test")


def test_no_health_data_until_the_guardian_agrees_and_withdrawing_erases_it(world, api_engine, admin_engine, client_for, team):
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    coach = client_for(api_engine, team.coach, "coach", team)
    athlete = str(team.athletes[0])
    wellness = {"wellness": [{"date": date.today().isoformat(), "sleepHours": 8, "rpe": 6}]}

    token = _consent(world, team.swimmers[0], "pending")
    blocked = swimmer.patch(f"/api/v1/athletes/{athlete}", json=wellness, headers=key())
    assert blocked.status_code == 403 and "responsável parental" in blocked.json()["detail"]
    hr = coach.post("/api/v1/hr/upload", json={"athleteId": athlete, "filename": "x.fit", "data": base64.b64encode(b"x").decode()}, headers=key())
    assert hr.status_code == 403

    granted = swimmer.post("/api/v1/auth/guardian/decide", json={"token": token, "decision": "grant"})
    assert granted.status_code == 200
    assert swimmer.patch(f"/api/v1/athletes/{athlete}", json=wellness, headers=key()).status_code == 200

    manage = granted.json()["token"]  # the request link was used up; the page keeps the one to withdraw
    assert swimmer.post("/api/v1/auth/guardian/decide", json={"token": token, "decision": "withdraw"}).status_code == 400
    assert swimmer.post("/api/v1/auth/guardian/decide", json={"token": manage, "decision": "withdraw"}).json()["status"] == "withdrawn"
    with admin_engine.connect() as conn:
        extra = conn.execute(text("select extra from athletes where id = :a"), {"a": athlete}).scalar()
        hr_left = conn.execute(text("select count(*) from hr_sessions where athlete_id = :a"), {"a": athlete}).scalar()
    assert "wellness" not in extra and hr_left == 0
    assert swimmer.patch(f"/api/v1/athletes/{athlete}", json=wellness, headers=key()).status_code == 403
    assert swimmer.get("/api/v1/auth/me").json()["consent"] == "withdrawn"


def test_api_role_cannot_write_consents(world, api_engine):
    with api_engine.connect() as api:
        with pytest.raises(Exception) as err, api.begin():
            api.execute(text("update parental_consents set status = 'granted'"))
        assert "permission denied" in str(err.value)


def test_export_has_my_data_and_no_secrets(api_engine, client_for, team):
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    response = swimmer.get("/api/v1/auth/export")
    assert response.status_code == 200 and "attachment" in response.headers["content-disposition"]
    data = response.json()
    assert data["account"]["id"] == str(team.swimmers[0])
    assert "password_hash" not in data["account"] and "nonce" not in (data["parentalConsent"] or {})
    assert {a["id"] for a in data["athletes"]} == {str(team.athletes[0])}
    assert data["times"] and data["heartRate"]


@pytest.mark.parametrize("who", ["coach", "swimmer"])
def test_export_works_with_activity_log_metadata(world, api_engine, client_for, team, who):
    """Audit 2026-12 (A-01): AuditLog keeps its "metadata" column in `metadata_`; the export read the wrong attribute
    and answered 500 to anyone with an activity log, which is nearly every real account."""
    user = team.coach if who == "coach" else team.swimmers[0]
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("insert into audit_logs (user_id, action, resource_type, metadata) values (%s, 'test.export', 'user', %s)",
                     (user, Jsonb({"origem": "teste"})))
    response = client_for(api_engine, user, who, team).get("/api/v1/auth/export")
    assert response.status_code == 200, response.text
    logged = [row for row in response.json()["activityLog"] if row["action"] == "test.export"]
    assert logged and logged[0]["metadata"] == {"origem": "teste"}
    assert "metadata_" not in logged[0]


def test_export_includes_my_rede_rows_with_nan_as_null(world, api_engine, client_for, team):
    with psycopg.connect(world.admin_url) as conn:  # a missing feature, as the devices store it
        conn.execute("update ml_rede_rows set features[1] = 'NaN' where athlete_id = %s", (team.athletes[0],))
    response = client_for(api_engine, team.swimmers[0], "swimmer", team).get("/api/v1/auth/export")
    assert response.status_code == 200 and "NaN" not in response.text  # valid JSON
    rows = response.json()["redeRows"]
    assert len(rows) == 2  # the seed: two times of their own, none of their teammates'
    assert all(set(row) == {"rep_date", "feature_version", "base_version", "features", "health", "time_mid", "precision_cs",
                            "oos_correction", "oos_porque"} for row in rows)
    assert all(row["features"] == [None] + [0.5] * 30 and row["health"] == [1.0] * 3 for row in rows)


def test_retention_warns_then_deletes_after_30_days(world, anonymous, monkeypatch):
    from app.core.config import get_settings

    secret = "c" * 40
    monkeypatch.setattr(get_settings(), "cron_secret", secret)
    old, recent = uuid.uuid4(), uuid.uuid4()
    long_ago = datetime.now(timezone.utc) - timedelta(days=4 * 365)
    with psycopg.connect(world.admin_url) as conn:
        for uid, seen in ((old, long_ago), (recent, datetime.now(timezone.utc))):
            conn.execute("insert into users (id, email, role, is_active, is_verified, created_at, last_login_at) values (%s, %s, 'pending', true, true, %s, %s)", (uid, f"{uid.hex[:8]}@p.test", seen, seen))
            conn.execute("insert into profiles (user_id, full_name) values (%s, 'Sintético')", (uid,))
    client = anonymous
    assert client.post("/api/v1/auth/internal/retention").status_code == 404  # no key
    dry = client.post("/api/v1/auth/internal/retention?dry=1", headers={"x-cron-key": secret}).json()
    assert dry["dryRun"] and str(old) in dry["accounts"]["warn"] and str(recent) not in dry["accounts"]["warn"]
    with psycopg.connect(world.admin_url) as conn:  # dry run wrote nothing
        assert conn.execute("select inactivity_notice_at is null from users where id = %s", (old,)).fetchone()[0]
    run = lambda: client.post("/api/v1/auth/internal/retention", headers={"x-cron-key": secret}).json()  # noqa: E731
    assert run()["warned"] >= 1
    with psycopg.connect(world.admin_url) as conn:
        assert conn.execute("select inactivity_notice_at is not null from users where id = %s", (old,)).fetchone()[0]
        assert conn.execute("select inactivity_notice_at is null from users where id = %s", (recent,)).fetchone()[0]
        conn.execute("update users set inactivity_notice_at = now() - interval '31 days' where id = %s", (old,))
    assert run()["deleted"] >= 1
    with psycopg.connect(world.admin_url) as conn:
        assert conn.execute("select count(*) from users where id = %s", (old,)).fetchone()[0] == 0
        assert conn.execute("select count(*) from users where id = %s", (recent,)).fetchone()[0] == 1


def _adult(world, team) -> None:
    """Swimmer 0 of `team` becomes 20, with no guardian row and no health consent of their own."""
    birth = date(date.today().year - 20, 1, 1)
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("delete from parental_consents where user_id = %s", (team.swimmers[0],))
        conn.execute("update users set health_consent_version = null, health_consent_at = null where id = %s", (team.swimmers[0],))
        conn.execute("update profiles set date_of_birth = %s where user_id = %s", (birth, team.swimmers[0]))
        conn.execute("update athletes set date_of_birth = %s where id = %s", (birth, team.athletes[0]))


def test_adult_health_consent_is_explicit_and_revocable(world, api_engine, admin_engine, client_for, team):
    _adult(world, team)
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    athlete = str(team.athletes[0])
    wellness = {"wellness": [{"date": date.today().isoformat(), "sleepHours": 8, "rpe": 6}]}

    me = swimmer.get("/api/v1/auth/me").json()
    assert (me["consent"], me["healthConsent"]) == ("health_missing", False)
    blocked = swimmer.patch(f"/api/v1/athletes/{athlete}", json=wellness, headers=key())
    assert blocked.status_code == 403 and "autoriz" in blocked.json()["detail"]
    with admin_engine.connect() as conn:  # what was there before is kept until they withdraw
        assert conn.execute(text("select count(*) from hr_sessions where athlete_id = :a"), {"a": athlete}).scalar() == 1

    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": True}).status_code == 200
    assert swimmer.get("/api/v1/auth/me").json()["healthConsent"] is True
    assert swimmer.patch(f"/api/v1/athletes/{athlete}", json=wellness, headers=key()).status_code == 200

    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": False}).status_code == 200
    with admin_engine.connect() as conn:
        extra = conn.execute(text("select extra from athletes where id = :a"), {"a": athlete}).scalar()
        hr_left = conn.execute(text("select count(*) from hr_sessions where athlete_id = :a"), {"a": athlete}).scalar()
        actions = conn.execute(text("select action from audit_logs where user_id = :u"), {"u": team.swimmers[0]}).scalars().all()
    assert "wellness" not in extra and hr_left == 0
    assert {"consent.health.grant", "consent.health.withdraw"} <= set(actions)
    me = swimmer.get("/api/v1/auth/me").json()
    assert (me["consent"], me["healthConsent"]) == ("health_missing", False)


def test_withdrawing_health_consent_clears_rede_health_and_gym_and_keeps_other_features(world, api_engine, admin_engine, client_for, team):
    """The purge deletes the whole wellness block, gym included: the gym features of the training rows go too, as NaN
    (missing), never 0; the other features stay."""
    from app.domain.rede import GYM

    _adult(world, team)
    with psycopg.connect(world.admin_url) as conn:  # the nightly corrections, inferred partly from their sleep
        conn.execute("update ml_rede_rows set oos_correction = 0.012, oos_porque = %s, oos_at = now() where team_id = %s",
                     (Jsonb([["sleepDelta", 0.008]]), team.team))
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    query = text("select rep_id, health, features, oos_correction, oos_porque, oos_at, updated_at from ml_rede_rows where athlete_id = :a")
    with admin_engine.connect() as conn:
        stamped = {row.rep_id: row.updated_at for row in conn.execute(query, {"a": str(team.athletes[0])})}
    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": True}).status_code == 200
    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": False}).status_code == 200
    with admin_engine.connect() as conn:
        mine = conn.execute(query, {"a": str(team.athletes[0])}).all()
        teammate = conn.execute(query, {"a": str(team.athletes[1])}).all()
    assert mine and all(row.health is None for row in mine)
    assert all(math.isnan(value) if i in GYM else value == 0.5 for row in mine for i, value in enumerate(row.features))
    assert all((row.oos_correction, row.oos_porque, row.oos_at) == (None, None, None) for row in mine)
    # a nightly training that read these rows before the purge must not write a correction back (rede_train.run)
    assert all(row.updated_at > stamped[row.rep_id] for row in mine)
    # only the athlete who withdrew
    assert teammate and all(row.health == [1.0] * 3 and row.features == [0.5] * 31 and row.oos_correction is not None for row in teammate)


def test_under_13_cannot_withdraw_a_consent_that_is_the_guardians(world, api_engine, admin_engine, client_for, team):
    swimmer = client_for(api_engine, team.swimmers[1], "swimmer", team)
    with psycopg.connect(world.admin_url) as conn:  # 11, guardian granted, no consent of their own
        conn.execute("update users set health_consent_version = null, health_consent_at = null where id = %s", (team.swimmers[1],))
    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": False}).status_code == 409
    with admin_engine.connect() as conn:  # nothing purged: the guardian decides below 13
        assert conn.execute(text("select count(*) from hr_sessions where athlete_id = :a"), {"a": team.athletes[1]}).scalar() == 1


def test_retention_skips_a_failing_athlete_and_carries_on(world, anonymous, monkeypatch, team):
    from app.core.config import get_settings
    from app.domain import commands

    monkeypatch.setattr(get_settings(), "cron_secret", "c" * 40)
    idle = uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("set session_replication_role = replica")
        conn.execute(
            "insert into athletes (id, team_id, name, primary_stroke, is_placeholder, created_at, updated_at, retention_notice_at) "
            "values (%s, %s, 'Sintético falha', 'free', true, now() - interval '4 years', now() - interval '31 days', now() - interval '31 days')",
            (idle, team.team),
        )

    def boom(*_a, **_k):
        raise RuntimeError("x")

    monkeypatch.setattr(commands, "_purge_athlete", boom)
    result = _retention(anonymous)
    assert result["athletesDeleted"] == 0 and result["athletesSkipped"] >= 1 and "technical" in result
    with psycopg.connect(world.admin_url) as conn:  # stamped again: retried in 30 days, not every day
        assert conn.execute("select retention_notice_at > now() - interval '1 day' from athletes where id = %s", (idle,)).fetchone()[0]


def test_health_consent_reads_the_athlete_row_birth_date(world, api_engine, client_for, team):
    """A pre-017 member: only the coach set a birth date (athletes.date_of_birth), the profile has none."""
    _adult(world, team)
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("update profiles set date_of_birth = null where user_id = %s", (team.swimmers[0],))
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    assert swimmer.get("/api/v1/auth/me").json()["consent"] == "health_missing"
    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": True}).status_code == 200
    assert swimmer.get("/api/v1/auth/me").json()["consent"] == "granted"


def test_guardian_cannot_withdraw_once_the_athlete_is_13(world, anonymous, admin_engine, team):
    birth = date(date.today().year - 13, 1, 1) - timedelta(days=1)
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("update parental_consents set birth_date = %s where user_id = %s", (birth, team.swimmers[1]))
    token = _consent(world, team.swimmers[1], "granted")
    assert anonymous.post("/api/v1/auth/guardian/decide", json={"token": token, "decision": "withdraw"}).status_code == 409
    with admin_engine.connect() as conn:  # the athlete's own consent governs now: nothing purged
        assert conn.execute(text("select count(*) from hr_sessions where athlete_id = :a"), {"a": team.athletes[1]}).scalar() == 1


def test_guardian_token_travels_in_the_body(world, anonymous):
    token = _consent(world, world.a.swimmers[0], "granted")
    assert anonymous.get(f"/api/v1/auth/guardian/{token}").status_code in (404, 405)
    assert anonymous.post(f"/api/v1/auth/guardian/{token}", json={"decision": "withdraw"}).status_code in (404, 405)
    assert anonymous.post("/api/v1/auth/guardian/view", json={"token": token}).json()["status"] == "granted"


def _retention(client, dry: bool = False):
    return client.post("/api/v1/auth/internal/retention" + ("?dry=1" if dry else ""), headers={"x-cron-key": "c" * 40}).json()


def test_retention_deletes_club_athletes_3_years_after_last_activity(world, anonymous, monkeypatch, team):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "c" * 40)
    idle, busy = uuid.uuid4(), team.athletes[2]  # busy: an old row, but times recorded today
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("set session_replication_role = replica")  # keeps the old updated_at (no trigger)
        conn.execute(
            "insert into athletes (id, team_id, name, primary_stroke, is_placeholder, created_at, updated_at) "
            "values (%s, %s, 'Sintético antigo', 'free', true, now() - interval '4 years', now() - interval '4 years')",
            (idle, team.team),
        )
        conn.execute("update athletes set updated_at = now() - interval '4 years' where id = %s", (busy,))
    assert _retention(anonymous)["athletesWarned"] >= 1
    with psycopg.connect(world.admin_url) as conn:
        notices = dict(conn.execute("select id, retention_notice_at is not null from athletes where id in (%s, %s)", (idle, busy)).fetchall())
    assert notices == {idle: True, busy: False}
    assert _retention(anonymous)["athletesDeleted"] == 0  # 30 days first
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("set session_replication_role = replica")
        conn.execute("update athletes set retention_notice_at = now() - interval '31 days', updated_at = now() - interval '31 days' where id = %s", (idle,))
    assert _retention(anonymous)["athletesDeleted"] >= 1
    with psycopg.connect(world.admin_url) as conn:
        left = {row[0] for row in conn.execute("select id from athletes where id in (%s, %s)", (idle, busy)).fetchall()}
    assert left == {busy}


def test_retention_cleans_technical_data_after_30_days(world, anonymous, monkeypatch, team):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "c" * 40)
    uid = team.coach
    old = datetime.now(timezone.utc) - timedelta(days=40)
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("insert into refresh_tokens (user_id, token_hash, family_id, expires_at) values (%s, %s, %s, %s)", (uid, uuid.uuid4().hex, uuid.uuid4(), old))
        conn.execute("insert into password_reset_tokens (user_id, token_hash, expires_at) values (%s, %s, %s)", (uid, uuid.uuid4().hex, old))
        conn.execute("insert into email_verification_tokens (user_id, token_hash, expires_at) values (%s, %s, %s)", (uid, uuid.uuid4().hex, old))
        conn.execute("insert into idempotency_keys (key, operation, user_id, request_hash, status, expires_at) values (%s, 'test', %s, 'h', 'completed', %s)", (uuid.uuid4().hex, uid, old))
        # Answers kept for retries hold other people's data: gone once expired, not 30 days later (audit 2026-12, F3).
        just = datetime.now(timezone.utc) - timedelta(hours=1)
        conn.execute("insert into idempotency_keys (key, operation, user_id, request_hash, status, expires_at) values (%s, 'test', %s, 'h', 'completed', %s)", (uuid.uuid4().hex, uid, just))
        conn.execute("insert into refresh_tokens (user_id, token_hash, family_id, expires_at) values (%s, %s, %s, %s)", (uid, uuid.uuid4().hex, uuid.uuid4(), just))
        conn.execute("insert into audit_logs (organization_id, user_id, action, resource_type, ip_address, user_agent, created_at) values (%s, %s, 'test.old', 'team', '203.0.113.9', 'Navegador/1.0', %s)", (team.org, uid, old))
        conn.execute("insert into audit_logs (organization_id, user_id, action, resource_type, ip_address, user_agent) values (%s, %s, 'test.new', 'team', '203.0.113.10', 'Navegador/2.0')", (team.org, uid))
        # Only a browser left (an IP cleared before the browser was): it goes too.
        conn.execute("insert into audit_logs (organization_id, user_id, action, resource_type, user_agent, created_at) values (%s, %s, 'test.ua', 'team', 'Navegador/0.9', %s)", (team.org, uid, old))
    assert _retention(anonymous, dry=True)["technical"]["refreshTokens"] >= 1
    with psycopg.connect(world.admin_url) as conn:  # the dry run wrote nothing
        assert conn.execute("select count(*) from refresh_tokens where user_id = %s and expires_at < now() - interval '30 days'", (uid,)).fetchone()[0] == 1
    tech = _retention(anonymous)["technical"]
    assert min(tech["refreshTokens"], tech["resetTokens"], tech["emailTokens"], tech["idempotencyKeys"], tech["auditIpsCleared"]) >= 1
    with psycopg.connect(world.admin_url) as conn:
        for table in ("refresh_tokens", "password_reset_tokens", "email_verification_tokens", "idempotency_keys"):
            assert conn.execute(f"select count(*) from {table} where user_id = %s and expires_at < now() - interval '30 days'", (uid,)).fetchone()[0] == 0
            assert conn.execute(f"select count(*) from {table} where user_id = %s", (uid,)).fetchone()[0] >= 1  # live ones stay
        ips = dict(conn.execute("select action, host(ip_address) from audit_logs where user_id = %s and action like 'test.%%'", (uid,)).fetchall())
        browsers = dict(conn.execute("select action, user_agent from audit_logs where user_id = %s and action in ('test.old', 'test.ua', 'test.new')", (uid,)).fetchall())
        expired_keys = conn.execute("select count(*) from idempotency_keys where user_id = %s and expires_at < now()", (uid,)).fetchone()[0]
        recent_tokens = conn.execute("select count(*) from refresh_tokens where user_id = %s and expires_at between now() - interval '1 day' and now()", (uid,)).fetchone()[0]
    assert ips["test.old"] is None and ips["test.new"] == "203.0.113.10"
    assert browsers == {"test.old": None, "test.ua": None, "test.new": "Navegador/2.0"}  # audit 2026-12, A-17
    assert expired_keys == 0 and recent_tokens == 1  # tokens keep their 30 days


def test_api_role_cannot_delete_audit_logs(world, api_engine):
    with api_engine.connect() as api:
        with pytest.raises(Exception) as err, api.begin():
            api.execute(text("delete from audit_logs"))
        assert "permission denied" in str(err.value)


def test_export_includes_former_team_history_and_predictions(world, api_engine, client_for, team):
    former = uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:  # the athlete row left behind in a team they left
        conn.execute(
            "insert into athletes (id, team_id, name, primary_stroke, is_placeholder, extra, deleted_at) values (%s, %s, 'Antes', 'free', true, %s, now())",
            (former, team.team, Jsonb({"formerUserId": str(team.swimmers[0])})),
        )
    data = client_for(api_engine, team.swimmers[0], "swimmer", team).get("/api/v1/auth/export").json()
    assert {str(team.athletes[0]), str(former)} <= {a["id"] for a in data["athletes"]}
    assert data["predictions"] and all(p["athlete_id"] == str(team.athletes[0]) for p in data["predictions"])


def test_retention_retries_a_kept_coach_in_30_days_and_never_picks_an_account_without_email(world, anonymous, monkeypatch, team):
    """BE-10: a coach whose team still has athletes is kept, and comes back in 30 days, not on every run (filling
    the batch). An account without an email can't be warned, so it is never listed."""
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "cron_secret", "c" * 40)
    silent = uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:
        conn.execute(
            "update users set created_at = now() - interval '4 years', last_login_at = now() - interval '4 years', "
            "inactivity_notice_at = now() - interval '31 days' where id = %s", (team.coach,))
        conn.execute("update refresh_tokens set created_at = now() - interval '4 years' where user_id = %s", (team.coach,))
        conn.execute("insert into users (id, email, role, is_active, is_verified, created_at, last_login_at) "
                     "values (%s, null, 'pending', true, true, now() - interval '4 years', now() - interval '4 years')", (silent,))
    dry = _retention(anonymous, dry=True)
    assert str(team.coach) in dry["accounts"]["delete"] and str(silent) not in dry["accounts"]["warn"]
    assert _retention(anonymous)["skipped"] >= 1
    with psycopg.connect(world.admin_url) as conn:
        notice, users = conn.execute(
            "select inactivity_notice_at > now() - interval '1 day', (select count(*) from users where id = %s) from users where id = %s",
            (silent, team.coach)).fetchone()
    assert notice and users == 1  # kept, and its next try is 30 days away
    assert str(team.coach) not in _retention(anonymous, dry=True)["accounts"]["delete"]


def test_rows_left_behind_are_found_in_sql_by_former_user(world, admin_engine, team):
    """BE-5: one query for join, history transfer and account deletion; only deleted rows of that user."""
    from sqlalchemy.orm import Session

    from app.domain.athlete_transfer import left_behind_by
    from app.domain.models import Athlete

    user = str(team.swimmers[0])
    mine, other, live = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:
        for aid, owner, deleted in ((mine, user, "now()"), (other, str(uuid.uuid4()), "now()"), (live, user, "null")):
            conn.execute(
                f"insert into athletes (id, team_id, name, primary_stroke, is_placeholder, extra, deleted_at) values (%s, %s, 'Antes', 'free', true, %s, {deleted})",
                (aid, team.team, Jsonb({"formerUserId": owner})),
            )
    with Session(admin_engine) as session:
        found = {row.id for row in session.scalars(left_behind_by(team.swimmers[0]).where(Athlete.team_id == team.team))}
    assert found == {mine}


def test_joining_by_code_saves_the_role_terms_and_consent(world, api_engine, client_for, team):
    """Audit 2026-12 (A-02): join loaded the user on the API connection, which may not UPDATE users (migration 018).
    The answer said 200 while the role, terms and health consent were lost after it was sent: the new athlete stayed
    "pending" and got 403 everywhere. A Google-style account: no password, no terms, no birth date yet."""
    uid = uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("insert into users (id, email, role, is_active, is_verified) values (%s, %s, 'pending', true, true)",
                     (uid, f"google.{uid.hex[:8]}@p.test"))
        conn.execute("insert into profiles (user_id, full_name) values (%s, 'Atleta Google')", (uid,))
        code = conn.execute("select join_code from teams where id = %s", (team.team,)).fetchone()[0]
    client = client_for(api_engine, uid, "pending", team)
    body = {"acceptTerms": True, "birthDate": "1995-05-05", "healthConsent": True}
    joined = client.post(f"/api/v1/auth/join/{code}", json=body)
    assert joined.status_code == 200, joined.text
    with psycopg.connect(world.admin_url) as conn:
        role, terms, consent = conn.execute(
            "select role, terms_version, health_consent_version from users where id = %s", (uid,)).fetchone()
        status = conn.execute("select status from team_members where user_id = %s", (uid,)).fetchone()[0]
    assert (role, status) == ("swimmer", "swimmer")
    assert terms and consent
    assert client.get("/api/v1/snapshot").status_code == 200



def test_a_swimmer_without_a_team_keeps_their_own_profile_edits(world, api_engine, client_for, team):
    """Audit 2026-12 (A-10): the edit carried an audit row with no organisation, which row-level security refuses (the
    trail is a team's). It failed at commit, after the answer had said 200: every profile, wellness or best-times edit
    of a swimmer without a team was lost since RLS was turned on. Now saved, and the answer is the truth."""
    uid = uuid.uuid4()
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("insert into users (id, email, role, is_active, is_verified) values (%s, %s, 'swimmer', true, true)",
                     (uid, f"solo.{uid.hex[:8]}@p.test"))
        conn.execute("insert into profiles (user_id, full_name, date_of_birth) values (%s, 'Atleta Solo', '1995-05-05')", (uid,))
    client = client_for(api_engine, uid, "swimmer", team)  # the token names a team; membership comes from the DB: none
    saved = client.patch("/api/v1/swimmer/profile", json={"name": "Atleta Sozinha", "primaryStroke": "back"})
    assert saved.status_code == 200, saved.text
    with psycopg.connect(world.admin_url) as conn:
        name, stroke = conn.execute("select full_name, primary_stroke from profiles where user_id = %s", (uid,)).fetchone()
    assert (name, stroke) == ("Atleta Sozinha", "back")

def test_a_join_that_will_fail_never_reaches_the_guardian_email(world, api_engine, client_for, monkeypatch):
    """Fix round 1: the 4xx rolls the guardian request back, but an email already sent can't be; refuse first."""
    from app.routes import auth_routes

    reached = []
    monkeypatch.setattr(auth_routes, "_swimmer_basics", lambda *a, **k: reached.append(1))
    with psycopg.connect(world.admin_url) as conn:
        other_code = conn.execute("select join_code from teams where id = %s", (world.b.team,)).fetchone()[0]
    swimmer = client_for(api_engine, world.a.swimmers[0], "swimmer", world.a)
    body = {"acceptTerms": True, "birthDate": eleven(), "guardianEmail": "responsavel@p.test"}
    assert swimmer.post("/api/v1/auth/join/NAOEXISTE", json=body).status_code == 404
    assert swimmer.post(f"/api/v1/auth/join/{other_code}", json=body).status_code == 409  # already in team A
    assert reached == []
