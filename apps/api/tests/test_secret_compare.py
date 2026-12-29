"""A forged secret with non-ASCII characters is refused like any other wrong secret, instead of answering 500.

hmac.compare_digest raises TypeError on str with non-ASCII characters. Fuzzing the API contract (audit 2026-12,
Schemathesis) found it on the coach-approval link; the same comparison guards the session cookie, the edge token,
OAuth states and guardian links, and the cron key."""

from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.core.client import client_ip
from app.core.google_oauth import read_oauth_state
from app.core.http_security import EdgeAuthMiddleware
from app.core.sessions import read_access
from app.domain import privacy
from app.routes.coach_request_routes import _read_token

EDGE = "edge-token-for-tests-only-0123456789"
FORGED = "eyJ1IjoieCJ9.assinatura-falsa-ção"


def test_compare_takes_any_text():
    from app.core.digest import compare

    assert compare("abc", "abc") and compare(b"abc", "abc")
    assert not compare("abç", "abc")
    assert not compare("ab\ud800", "abc")  # a lone surrogate, which JSON allows
    assert not compare("", "abc")


@patch("app.core.http_security.get_settings", return_value=SimpleNamespace(edge_auth_token=EDGE))
def test_a_non_ascii_edge_header_is_refused(_):
    app = FastAPI()
    app.add_middleware(EdgeAuthMiddleware)

    @app.get("/api/v1/health")
    def health():
        return {"ok": True}

    client = TestClient(app, raise_server_exceptions=False)
    assert client.get("/api/v1/health", headers={"x-edge-auth": "é".encode()}).status_code == 403
    assert client.get("/api/v1/health", headers={"x-edge-auth": EDGE}).status_code == 200


def test_a_forged_session_cookie_or_oauth_state_is_just_invalid():
    assert read_access(FORGED) is None
    assert read_oauth_state(FORGED) is None


def test_a_forged_approval_link_is_not_found():
    with pytest.raises(HTTPException) as refused:
        _read_token(None, FORGED)
    assert refused.value.status_code == 404


def test_a_non_ascii_cron_key_is_refused():
    with patch.object(privacy, "get_settings", return_value=SimpleNamespace(cron_secret="c" * 40)):
        assert privacy.cron_allowed("é" * 40) is False
        assert privacy.cron_allowed("c" * 40) is True


def test_the_client_address_ignores_a_non_ascii_edge_header():
    settings = SimpleNamespace(edge_auth_token=EDGE, trust_proxy=False)
    request = Request({"type": "http", "headers": [(b"x-edge-auth", "é".encode()), (b"x-aquastats-client-ip", b"203.0.113.9")],
                       "client": ("198.51.100.7", 1234)})
    with patch("app.core.client.get_settings", return_value=settings):
        assert client_ip(request) == "198.51.100.7"
