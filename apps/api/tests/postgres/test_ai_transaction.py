"""A request that waits on an AI reader keeps its database connection (audit 2026-12, F4/F5).

The imports read the team first (the transaction opens), then wait on the AI readers: up to minutes for a big PDF
or on a busy day (6 calls in parallel, 60 s each; the regulations: our reader, then Gemini). Postgres cuts a
transaction idle for 60 s (idle_in_transaction_session_timeout), so the import then failed after the reading. Here
the limit is 1 s and the wait 1.6 s.
"""

from __future__ import annotations

import base64
import time
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import InternalError, OperationalError
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.core import db
from app.domain import lenex_import, meet_files_ai, splash_pdf
from app.domain.lenex import LenexError

WAIT_S = 1.6


@pytest.fixture
def strict_session(world):
    """A session on its own connection whose idle-in-transaction limit is 1 s (never back in a shared pool)."""
    engine = create_engine(world.admin_url.replace("postgresql://", "postgresql+psycopg://", 1), connect_args={"sslmode": "disable"}, poolclass=NullPool)
    session = Session(engine)
    session.execute(text("SET idle_in_transaction_session_timeout = '1s'"))
    yield session
    try:
        session.close()
    finally:
        engine.dispose()


def test_without_a_keepalive_postgres_cuts_the_waiting_transaction(strict_session):
    strict_session.execute(text("SELECT 1"))
    time.sleep(WAIT_S)
    # Postgres 16 just closes the connection (OperationalError); 18 first says why, 25P03 idle-in-transaction
    # session timeout, which psycopg raises as InternalError. Either way the transaction is gone.
    with pytest.raises((OperationalError, InternalError)):
        strict_session.execute(text("SELECT 1"))


def test_the_keepalive_holds_the_transaction_while_waiting(strict_session, monkeypatch):
    monkeypatch.setattr(db, "KEEPALIVE_S", 0.3)
    strict_session.execute(text("SELECT 1"))
    with db.held_while_waiting(strict_session):
        time.sleep(WAIT_S)
    assert strict_session.execute(text("SELECT 1")).scalar() == 1


def test_a_slow_ai_reading_of_a_meet_file_still_imports(strict_session, monkeypatch):
    monkeypatch.setattr(db, "KEEPALIVE_S", 0.3)

    def not_splash(_data):
        raise LenexError("Não é um PDF da Splash.")

    def slow_reader(*_args, **_kwargs):
        time.sleep(WAIT_S)
        return SimpleNamespace(clubs=[])

    monkeypatch.setattr(lenex_import, "parse_splash_pdf", not_splash)
    monkeypatch.setattr(splash_pdf, "extract_pages", lambda _data: ["Resultados\n1. SILVA, Ana 2008 CN 1:05.32"])
    monkeypatch.setattr(splash_pdf, "_meet_header", lambda _pages: ("Torneio", "Lisboa", "2027-01-16", "2027-01-16"))
    monkeypatch.setattr(meet_files_ai, "looks_like_meet_file", lambda _pages: True)
    monkeypatch.setattr(meet_files_ai, "read_meet", slow_reader)
    # What follows the reading writes to the database: here, a statement on the same transaction.
    monkeypatch.setattr(lenex_import, "process_lenex", lambda session, *_a, **_k: {"after": session.execute(text("SELECT 1")).scalar()})
    body = {"data": base64.b64encode(b"%PDF-1.4 fake").decode()}
    assert lenex_import.process_file(strict_session, {"team_uuid": uuid.uuid4()}, body, None) == {"after": 1}


def test_a_slow_ai_reading_of_a_regulation_still_answers(strict_session, monkeypatch):
    from app.domain import meet_rules

    monkeypatch.setattr(db, "KEEPALIVE_S", 0.3)

    def slow_reader(*_args, **_kwargs):
        time.sleep(WAIT_S)  # our reader, then Gemini: up to ~100 s in production

    page = "Regulamento do Torneio de Inverno de Natação 2027. Local: Piscina Municipal de Lisboa. Datas: 16 de janeiro de 2027."
    monkeypatch.setattr(meet_rules, "extract_pages", lambda _data: [page])
    monkeypatch.setattr(meet_rules, "read_regulations", slow_reader)
    payload = {"team_uuid": uuid.uuid4(), "user_id": uuid.uuid4()}
    answer = meet_rules.process_rules(strict_session, payload, b"%PDF-1.4 fake", {"dryRun": True}, None)
    assert answer["status"] == "ready"
