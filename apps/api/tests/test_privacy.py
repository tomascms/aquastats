"""Parental consent (under 13), the health-data gate and the guardian's signed link — without a database."""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app.domain import privacy


def _session(row=None):
    session = MagicMock()
    session.get.side_effect = lambda model, key: row if model is privacy.ParentalConsent else None
    return session


def _years_ago(years: int, days: int = 0) -> date:
    today = date.today()
    return today.replace(year=today.year - years) - timedelta(days=days)


def test_thirteen_is_the_age_of_digital_consent():
    assert privacy.needs_guardian(_years_ago(12, 300))
    assert not privacy.needs_guardian(_years_ago(13))
    assert not privacy.needs_guardian(None)


def test_birth_dates_in_the_future_or_absurd_are_refused():
    for raw in ("", "x", (date.today() + timedelta(days=1)).isoformat(), "1900-01-01"):
        with pytest.raises(HTTPException):
            privacy.parse_birth_date(raw)
    assert privacy.parse_birth_date("2012-05-01") == date(2012, 5, 1)


def test_under_13_without_consent_stores_no_health_data():
    with pytest.raises(HTTPException) as ctx:
        privacy.require_health_consent(_session(), "u1", _years_ago(10))
    assert ctx.value.status_code == 403
    for status in ("pending", "withdrawn"):
        row = SimpleNamespace(birth_date=_years_ago(10), status=status)
        with pytest.raises(HTTPException):
            privacy.require_health_consent(_session(row), "u1", _years_ago(10))
    granted = SimpleNamespace(birth_date=_years_ago(10), status="granted")
    privacy.require_health_consent(_session(granted), "u1", _years_ago(10))
    privacy.require_health_consent(_session(), "u1", _years_ago(20), SimpleNamespace(health_consent_at=datetime.now(timezone.utc)))


def test_editing_the_profile_birth_date_does_not_lift_the_block():
    row = SimpleNamespace(birth_date=_years_ago(10), status="pending")
    assert privacy.consent_state(_session(row), "u1", _years_ago(30)) == "pending"


def test_turning_13_lifts_the_parental_block():
    row = SimpleNamespace(birth_date=_years_ago(13), status="pending")
    own = SimpleNamespace(health_consent_at=datetime.now(timezone.utc))
    assert privacy.consent_state(_session(row), "u1", None, own) == "granted"


def test_unknown_birth_date_blocks_health_data():
    assert privacy.consent_state(_session(), "u1", None) == "missing"
    with pytest.raises(HTTPException):
        privacy.require_health_consent(_session(), None, None)


def test_from_13_health_needs_its_own_consent():
    adult = SimpleNamespace(health_consent_at=None)
    assert privacy.consent_state(_session(), "u1", _years_ago(20), adult) == "health_missing"
    with pytest.raises(HTTPException):
        privacy.require_health_consent(_session(), "u1", _years_ago(20), adult)
    adult.health_consent_at = datetime.now(timezone.utc)
    privacy.require_health_consent(_session(), "u1", _years_ago(20), adult)


def test_club_athlete_without_account_over_13_is_not_blocked():
    assert privacy.consent_state(_session(), None, _years_ago(15)) == "not_required"


def test_grant_rotates_the_nonce():
    row = SimpleNamespace(user_id="11111111-1111-1111-1111-111111111111", nonce="n1", status="pending", birth_date=_years_ago(10))
    session = _session(row)
    token = privacy.guardian_token(row, datetime.now(timezone.utc) + timedelta(days=7))
    result = privacy.guardian_decide(session, token, "grant")
    assert result["status"] == "granted" and row.nonce != "n1"
    with pytest.raises(HTTPException):  # the request link stops working once used
        privacy._read_token(session, token)
    assert privacy._read_token(session, result["token"]) is row  # the page keeps a link to withdraw


def test_mail_failure_logs_only_the_domain(caplog, monkeypatch):
    import logging
    import smtplib

    from app.core import mail

    settings = SimpleNamespace(mail_from="a@aquastats.test", smtp_host="smtp.test", smtp_port=587, smtp_user="u", smtp_password="p", contact_email="", app_url="https://aquastats.test", coach_request_email="")
    monkeypatch.setattr(mail, "get_settings", lambda: settings)

    def refuse(*_a, **_k):
        raise smtplib.SMTPRecipientsRefused({"maria.silva@example.test": (550, b"no")})

    monkeypatch.setattr(mail.smtplib, "SMTP", refuse)
    with caplog.at_level(logging.WARNING, logger="aquastats.mail"):
        assert mail.send_mail("maria.silva@example.test", "s", "t") is False
    logged = caplog.text
    assert "example.test" in logged and "maria.silva" not in logged


def test_join_code_is_masked_in_the_request_log(caplog):
    import logging

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.core.http_security import RequestIdMiddleware

    app = FastAPI()
    app.add_middleware(RequestIdMiddleware)

    @app.get("/api/v1/auth/join/{code}/details")
    def details(code: str):
        return {"ok": True}

    with caplog.at_level(logging.INFO, logger="aquastats.request"):
        TestClient(app).get("/api/v1/auth/join/SECRETCODE/details")
    record = next(r for r in caplog.records if r.name == "aquastats.request")
    assert record.fields["path"] == "/api/v1/auth/join/:code/details"


def test_guardian_link_is_signed_and_bound_to_the_latest_request():
    row = SimpleNamespace(user_id="11111111-1111-1111-1111-111111111111", nonce="n1", status="pending", birth_date=_years_ago(10))
    session = _session(row)
    token = privacy.guardian_token(row, datetime.now(timezone.utc) + timedelta(days=7))
    assert privacy._read_token(session, token) is row
    for bad in (token[:-2] + "xx", privacy.guardian_token(row, datetime.now(timezone.utc) - timedelta(seconds=5))):
        with pytest.raises(HTTPException):
            privacy._read_token(session, bad)
    row.nonce = "n2"  # a newer request was sent: older links stop working
    with pytest.raises(HTTPException):
        privacy._read_token(session, token)


def test_guardian_email_must_be_someone_else():
    user = SimpleNamespace(id="u1", email="atleta@example.test")
    for email in ("", "not-an-email", "Atleta@example.test"):
        with pytest.raises(HTTPException):
            privacy.request_consent(_session(), user, _years_ago(10), email)


def test_request_returns_a_link_outside_production():
    user = SimpleNamespace(id="u1", email="atleta@example.test")
    session = _session()
    link = privacy.request_consent(session, user, _years_ago(10), "mae@example.test")
    assert link and link.startswith("/responsavel/")
    row = session.add.call_args[0][0]
    assert (row.status, row.guardian_email) == ("pending", "mae@example.test")


def test_cron_needs_a_long_secret(monkeypatch):
    monkeypatch.setattr(privacy, "get_settings", lambda: SimpleNamespace(cron_secret="short"))
    assert not privacy.cron_allowed("short")
    secret = "k" * 40
    monkeypatch.setattr(privacy, "get_settings", lambda: SimpleNamespace(cron_secret=secret))
    assert privacy.cron_allowed(secret) and not privacy.cron_allowed("k" * 39) and not privacy.cron_allowed(None)


def test_privacy_texts_do_not_mention_rpe():
    for text in (privacy.HEALTH_BLOCKED, privacy.HEALTH_NO_BIRTH, privacy.HEALTH_NOT_AUTHORISED):
        assert "RPE" not in text
    assert privacy.TERMS_VERSION == "2027-01-01"
    assert privacy.HEALTH_CONSENT_VERSION == "2026-11-22"


def test_rede_rows_export_the_agreed_fields_with_nan_as_null():
    """The export is written with json.dumps: a NaN would come out as bare NaN, which is not JSON. Missing = null."""
    nan = float("nan")
    row = SimpleNamespace(
        rep_id="r", team_id="t", athlete_id="a", workout_id="w", base_mean=70.0, updated_at=None,
        rep_date=date(2026, 12, 1), feature_version="1", base_version="1.0.1+p1", features=[nan, 0.5], health=[1.5, nan, -0.5],
        time_mid=70.5, precision_cs=100, oos_correction=nan, oos_porque=[["sleepDelta", -0.008]],
    )
    assert privacy._rede_row(row) == {
        "rep_date": date(2026, 12, 1), "feature_version": "1", "base_version": "1.0.1+p1", "features": [None, 0.5],
        "health": [1.5, None, -0.5], "time_mid": 70.5, "precision_cs": 100, "oos_correction": None,
        "oos_porque": [["sleepDelta", -0.008]],
    }
    assert privacy._rede_row(SimpleNamespace(**{**vars(row), "health": None}))["health"] is None
