"""Budgets for what the free plans ration (core/usage.py, migration 025; audit 2026-12, A-06)."""

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import psycopg
import pytest
from sqlalchemy.orm import Session, sessionmaker

from app.core import db, mail, usage


@pytest.fixture
def counters(world, auth_engine, monkeypatch):
    """The counters on the auth role, as in production, empty at the start of the test."""
    monkeypatch.setattr(db, "UsageSessionLocal", sessionmaker(bind=auth_engine))
    with psycopg.connect(world.admin_url) as conn:
        conn.execute("delete from usage_counters")

    def spent(kind: str) -> int:
        with psycopg.connect(world.admin_url) as conn:
            return conn.execute("select coalesce(sum(n), 0) from usage_counters where kind = %s", (kind,)).fetchone()[0]

    return spent


def test_requests_at_the_same_time_never_pass_the_limit_together(counters):
    scope = str(uuid.uuid4())
    with ThreadPoolExecutor(max_workers=5) as pool:
        answers = list(pool.map(lambda _: usage.take("t_day", scope, 7), range(40)))
    assert sum(answers) == 7
    assert counters("t_day") == 7


def test_an_amount_that_does_not_fit_spends_nothing(counters):
    assert usage.take("t_day", "x", 10, amount=8)
    assert not usage.take("t_day", "x", 10, amount=3)
    assert usage.take("t_day", "x", 10, amount=2)
    assert not usage.take("t_day", "x", 10, amount=11)
    assert counters("t_day") == 10


def test_an_unavailable_counter_lets_the_request_through(world, api_engine, monkeypatch, caplog):
    """The API role has no access to the table: as with any error of the counter, the budget is not what stops the app."""
    monkeypatch.setattr(db, "UsageSessionLocal", sessionmaker(bind=api_engine))
    assert usage.take("t_day", "x", 1) and usage.take("t_day", "x", 1)
    assert "usage counter unavailable" in caplog.text


@pytest.fixture
def outbox(counters, monkeypatch):
    sent: list[str] = []

    class Smtp:
        def __init__(self, *args, **kwargs): ...
        def __enter__(self): return self
        def __exit__(self, *args): ...
        def ehlo(self): ...
        def starttls(self): ...
        def login(self, *args): ...
        def send_message(self, message): sent.append(message["To"])

    settings = SimpleNamespace(app_url="https://aquastats.test", mail_from="", contact_email="", security_email="", smtp_host="smtp.test",
                               smtp_port=587, smtp_user="u", smtp_password="p", coach_request_email="dono@example.test")
    monkeypatch.setattr(mail, "get_settings", lambda: settings)
    monkeypatch.setattr(mail.smtplib, "SMTP", Smtp)
    return sent


def test_one_address_gets_at_most_five_emails_a_day(outbox):
    answers = [mail.send_password_reset("Ana@example.test" if i % 2 else "ana@example.test", "https://x.test/repor/t") for i in range(7)]
    assert answers == [True] * 5 + [False] * 2 and len(outbox) == 5
    assert mail.send_password_reset("rui@example.test", "https://x.test/repor/t")
    # The owner's own inbox, where the coach requests arrive, is not capped by address.
    assert all(mail.send_mail("dono@example.test", "pedido", "texto") for _ in range(7))


def test_the_last_emails_of_the_day_are_kept_for_getting_in(outbox):
    others = sum(mail.send_inactivity_notice(f"a{i}@example.test", "01/02/2030") for i in range(usage.OTHER_EMAILS_A_DAY + 5))
    assert others == usage.OTHER_EMAILS_A_DAY
    essential = [mail.send_signup_confirmation, mail.send_password_reset]
    got = sum(essential[i % 2](f"b{i}@example.test", "https://x.test/t") for i in range(usage.EMAILS_A_DAY))
    assert got == usage.EMAILS_A_DAY - usage.OTHER_EMAILS_A_DAY and len(outbox) == usage.EMAILS_A_DAY
    assert not mail.send_guardian_request("mae@example.test", "Ana", "https://x.test/t")


def test_the_31st_file_in_a_minute_waits_and_only_for_that_person(world, api_engine, client_for, counters, monkeypatch):
    """Whatever the file, and also when it is refused: the count is not undone with the request."""
    team = world.a
    coach, swimmer = client_for(api_engine, team.coach, "coach", team), client_for(api_engine, team.swimmers[0], "swimmer", team)
    # The two kinds of window, without depending on the minute the test runs in.
    monkeypatch.setattr(usage, "HEAVY_A_MINUTE", 3)
    bad = {"filename": "x.pdf", "data": "bmFkYQ=="}
    for _ in range(3):
        assert coach.post("/api/v1/meet-files/lenex", json={**bad, "dryRun": True}).status_code == 400
    refused = coach.post("/api/v1/meet-files/lenex", json={**bad, "dryRun": True})
    if refused.status_code == 400:  # the clock passed to another minute in between
        refused = [coach.post("/api/v1/meet-files/lenex", json={**bad, "dryRun": True}) for _ in range(3)][-1]
    assert refused.status_code == 429 and refused.headers["retry-after"] == "60" and "Espera um minuto" in refused.json()["detail"]
    assert swimmer.post("/api/v1/hr/upload", json={"filename": "a.fit", "data": "bmFkYQ==", "athleteId": str(team.athletes[0])},
                        headers={"Idempotency-Key": str(uuid.uuid4())}).status_code != 429

    monkeypatch.setattr(usage, "HEAVY_A_MINUTE", 1000)
    monkeypatch.setattr(usage, "HEAVY_A_DAY", counters("heavy_day") - 1)
    done = coach.post("/api/v1/meet-files/lenex", json={**bad, "dryRun": True})
    assert done.status_code == 429 and "hoje" in done.json()["detail"]


ROWS = {"data": {"rows": [{"lineIndex": 0, "fullName": "SILVA, Ana", "birthYear": 2008, "distance": 100, "stroke": "free", "time": "1:05.32"}]}}
PAGE = "Resultados\nProva 5 - 100 m Livres Femininos\n16/01/2027\n1. SILVA, Ana 2008 Clube Natação 1:05.32\n"


@pytest.fixture
def reader(counters, monkeypatch):
    from app.domain import meet_files_ai

    calls: list[int] = []

    def post(*args, **kwargs):
        calls.append(1)
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: ROWS)

    meet_files_ai._READINGS.clear()
    monkeypatch.setattr(meet_files_ai, "get_settings", lambda: SimpleNamespace(ai_worker_url="https://ai.test", ai_worker_key="k"))
    monkeypatch.setattr(meet_files_ai.httpx, "post", post)

    def read(team_id, page=PAGE):
        from app.domain.models import Athlete

        athlete = Athlete(id=uuid.uuid4(), team_id=team_id, name="Ana Silva", extra={})
        return meet_files_ai.read_meet([page], [athlete], ("T", "L", "2027-01-16", "2027-01-16"), "lcm", kind="results")

    return SimpleNamespace(read=read, calls=calls)


def test_the_confirmation_reuses_the_reading_of_the_preview(reader, counters):
    team = uuid.uuid4()
    first, second = reader.read(team), reader.read(team)
    assert first is not None and second is not None and len(reader.calls) == 1
    assert counters("ai") == 1


def test_a_team_that_spent_its_readings_does_not_stop_the_others(reader, counters, monkeypatch):
    monkeypatch.setattr(usage, "AI_TEAM_A_DAY", 2)
    one, other = uuid.uuid4(), uuid.uuid4()
    pages = [PAGE.replace("1:05.32", f"1:05.3{n}") for n in range(4)]
    reader.read(one, pages[0])
    reader.read(one, pages[1])
    with pytest.raises(usage.AiBudgetSpent):
        reader.read(one, pages[2])
    assert len(reader.calls) == 2  # nothing was asked past the budget
    reader.read(other, pages[3])
    assert len(reader.calls) == 3


def test_an_unreadable_file_says_the_readings_are_spent(world, api_engine, client_for, counters, monkeypatch):
    from app.domain import lenex_import, meet_files_ai, splash_pdf
    from app.domain.lenex import LenexError

    def unknown_layout(data):
        raise LenexError("Não é um PDF Splash.")

    def spent(*args, **kwargs):
        raise usage.AiBudgetSpent

    monkeypatch.setattr(lenex_import, "parse_splash_pdf", unknown_layout)
    monkeypatch.setattr(splash_pdf, "extract_pages", lambda data: ["Resultados"])
    monkeypatch.setattr(meet_files_ai, "looks_like_meet_file", lambda pages: True)
    monkeypatch.setattr(meet_files_ai, "read_meet", spent)
    coach = client_for(api_engine, world.a.coach, "coach", world.a)
    response = coach.post("/api/v1/meet-files/lenex", json={"filename": "r.pdf", "data": "JVBERi0xLjQK", "dryRun": True})
    assert response.status_code == 429 and response.json()["detail"] == usage.AI_SPENT


def test_a_regulation_costs_four_and_is_paid_once(counters, monkeypatch):
    from app.domain import meet_rules_ai

    monkeypatch.setattr(meet_rules_ai, "get_settings", lambda: SimpleNamespace(ai_worker_url="https://ai.test", ai_worker_key="k", gemini_api_key=""))
    monkeypatch.setattr(meet_rules_ai, "_ask_own", lambda text, settings, pdf: {"name": "Regulamento", "facts": []})
    pdf, team = uuid.uuid4().bytes, uuid.uuid4()
    for _ in range(2):
        assert meet_rules_ai.read_regulations("texto", pdf, team)["name"] == "Regulamento"
    assert counters("ai") == usage.AI_REGULATION


def test_counters_of_past_days_go_with_the_daily_cleanup(world, auth_engine, counters):
    from app.core.rls import set_system_context
    from app.domain.privacy import _technical_cleanup

    now = datetime.now(timezone.utc)
    with psycopg.connect(world.admin_url) as conn:
        for days in (0, 1, 3, 40):
            conn.execute("insert into usage_counters values (%s, 'email', 'all', 1)", ((now - timedelta(days=days)).replace(tzinfo=None),))
    with Session(auth_engine) as session:
        set_system_context(session)
        assert _technical_cleanup(session, now)["usageCounters"] == 2
        session.commit()
    assert counters("email") == 2
