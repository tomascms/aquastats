"""The export holds everything (audit 2026-12, F3; GDPR art. 15 and 20).

The privacy policy says "exportar tudo". Every table with a row that names the swimmer (their account id, athlete id
or email, anywhere in the row, JSON included) is either in the export or below with the reason it is not, so a table
added later fails here until someone decides. The audit found two outside: attendance marks (`attendance_sessions`, a
JSON list per sheet) and signed-in sessions with their IP and browser (`refresh_tokens`).
"""
from __future__ import annotations

import uuid

import psycopg

EXPORTED = {
    "users": "account",
    "profiles": "profile",
    "oauth_accounts": "signInMethods",
    "team_members": "teams",
    "parental_consents": "parentalConsent",
    "athletes": "athletes",
    "time_logs": "times",
    "meet_entries": "meetEntries",
    "personal_records": "personalRecords",
    "race_sessions": "raceSessions",
    "goals": "goals",
    "hr_sessions": "heartRate",
    "polar_links": "polar",
    "prediction_ledger": "predictions",
    "ml_rede_rows": "redeRows",
    "attendance_sessions": "attendance",
    "refresh_tokens": "sessions",
    "audit_logs": "activityLog",
}
NOT_EXPORTED = {
    "password_reset_tokens": "a single-use link's hash, gone 30 minutes after it was asked for",
    "email_verification_tokens": "a single-use link's hash, gone 24 hours after it was asked for",
    "idempotency_keys": "copies of answers already in the export, kept 24 hours for retries",
    "workouts": "the club's training plan; the swimmer's times and attendance in it are exported",
    "competitions": "the club's meet; the swimmer's entries and results in it are exported",
}


def _tables_naming(world, needles: list[str]) -> set[str]:
    with psycopg.connect(world.admin_url) as conn:
        tables = [row[0] for row in conn.execute(
            "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")]
        return {
            table for table in tables for needle in needles
            if conn.execute(f'select exists (select 1 from "{table}" t where strpos(lower(to_jsonb(t)::text), lower(%s)) > 0)', (needle,)).fetchone()[0]
        }


def test_every_table_with_a_swimmers_data_is_exported_or_explained(world, api_engine, client_for, team_factory):
    team = team_factory("X" + uuid.uuid4().hex[:7].upper())
    user, athlete = team.swimmers[0], team.athletes[0]
    with psycopg.connect(world.admin_url) as conn:
        email = conn.execute("select email from users where id = %s", (user,)).fetchone()[0]
    touched = _tables_naming(world, [str(user), str(athlete), email])
    assert len(touched) >= 15, touched  # the seed puts the swimmer nearly everywhere: the search works

    unclassified = touched - set(EXPORTED) - set(NOT_EXPORTED)
    assert unclassified == set(), f"tables with a swimmer's data in neither list: {sorted(unclassified)}"
    response = client_for(api_engine, user, "swimmer", team).get("/api/v1/auth/export")
    assert response.status_code == 200, response.text
    data = response.json()
    empty = sorted(f"{table} → {EXPORTED[table]}" for table in touched & set(EXPORTED) if not data.get(EXPORTED[table]))
    assert empty == [], f"tables with their data, exported empty: {empty}"

    # The seed's sheet marks every athlete present: theirs is exported, a teammate's is not.
    assert [(mark["athleteId"], mark["status"]) for mark in data["attendance"]] == [(str(athlete), "present")]
    assert data["sessions"] and not {"token_hash", "family_id"} & set(data["sessions"][0])
