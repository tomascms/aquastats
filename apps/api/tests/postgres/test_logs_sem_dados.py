"""A database error writes no personal data to the logs (audit 2026-12, F3, A-19).

The 500 handler logged the whole exception. SQLAlchemy's message carries the statement's parameters (an email, a
password hash, a wellness list) and Postgres's DETAIL can carry the whole failing row ("Failing row contains (...)",
"Key (email)=(...)"). The logs go to Vercel, a third party. Now the log has the error's type, SQLSTATE, table, column
and constraint, and where in the code it happened, never the values.
"""
from __future__ import annotations

import logging
import uuid

import psycopg

SECRET = "Segredo Rastreavel"


def test_a_database_error_never_writes_personal_data_to_the_logs(world, api_engine, client_for, caplog):
    uid = uuid.uuid4()
    with psycopg.connect(world.admin_url, autocommit=True) as conn:
        conn.execute("insert into users (id, email, role, is_active, is_verified) values (%s, %s, 'swimmer', true, true)",
                     (uid, f"log.{uid.hex[:8]}@p.test"))
        conn.execute("insert into profiles (user_id, full_name, date_of_birth) values (%s, 'Atleta Log', '1995-05-05')", (uid,))
        # A rule the API does not know about: the profile is refused at commit, with the whole row in Postgres's DETAIL.
        conn.execute("alter table profiles add constraint audit_no_secret check (full_name not like 'Segredo%%')")
    try:
        client = client_for(api_engine, uid, "swimmer", world.a)  # a swimmer without a team edits their own profile
        with caplog.at_level(logging.INFO):
            answer = client.patch("/api/v1/swimmer/profile", json={"name": SECRET, "primaryStroke": "back"})
    finally:
        with psycopg.connect(world.admin_url, autocommit=True) as conn:
            conn.execute("alter table profiles drop constraint if exists audit_no_secret")

    assert answer.status_code == 500
    logged = "\n".join(logging.Formatter().format(record) for record in caplog.records)
    assert "23514" in logged and "audit_no_secret" in logged and "profiles" in logged  # enough to find it
    assert SECRET not in logged and str(uid) not in logged and "1995-05-05" not in logged
