from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import HTTPException

from app.core.config import get_settings
from app.domain import polar


def test_token_is_encrypted_and_roundtrips():
    sealed = polar._seal("abc-token")
    assert "abc-token" not in sealed
    assert polar._open(sealed) == "abc-token"
    assert polar._seal("abc-token") != sealed  # random nonce


def test_only_swimmers_can_start(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "polar_client_id", "cid")
    monkeypatch.setattr(settings, "polar_client_secret", "sec")
    with pytest.raises(HTTPException) as error:
        polar.authorize_url({"role": "coach", "user_id": "u", "team_uuid": "t"}, "n")
    assert error.value.status_code == 403
    url = polar.authorize_url({"role": "swimmer", "athlete_uuid": "a", "user_id": "u", "team_uuid": "t"}, "n")
    assert url.startswith(polar.AUTH_URL) and "client_id=cid" in url and "state=" in url


def _state(monkeypatch, nonce: str) -> str:
    settings = get_settings()
    monkeypatch.setattr(settings, "polar_client_id", "cid")
    monkeypatch.setattr(settings, "polar_client_secret", "sec")
    url = polar.authorize_url({"role": "swimmer", "athlete_uuid": "a", "user_id": "u", "team_uuid": "t"}, nonce)
    return parse_qs(urlparse(url).query)["state"][0]


@pytest.mark.parametrize("cookie", [None, "", "someone-elses-nonce"])
def test_callback_rejected_in_another_browser(monkeypatch, cookie):
    """A consent link started by one person can't be finished in someone else's browser."""
    state = _state(monkeypatch, "mine")
    monkeypatch.setattr(polar, "_client", lambda: pytest.fail("must not reach Polar"))
    with pytest.raises(HTTPException) as error:
        polar.finish(None, "code", state, cookie)
    assert error.value.status_code == 400


def test_disabled_without_credentials(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "polar_client_id", "")
    assert polar.enabled() is False
    assert polar.sync_for(None, {"role": "coach"}) == {"imported": 0}


@pytest.mark.parametrize("sealed", ["", "not-base64!", "c2hvcnQ=", "sealed-under-the-old-secret"])
def test_a_token_that_cannot_be_opened_reads_as_revoked(monkeypatch, sealed):
    """Audit 2026-12 (A-11): the sealing key derives from SESSION_SECRET. After rotating it (or with an empty or damaged
    token) opening raised: disconnecting answered 500 and kept the link, and every sync of it failed."""
    if sealed == "sealed-under-the-old-secret":
        sealed = polar._seal("abc-token")
        monkeypatch.setattr(get_settings(), "session_secret", "a-new-session-secret-after-rotation-0123456789")
    assert polar._open(sealed) is None


class _Session:
    def __init__(self, link):
        self.link, self.deleted = link, []

    def get(self, _model, _key):
        return self.link

    def delete(self, row):
        self.deleted.append(row)

    def flush(self):
        pass


def test_disconnect_with_an_unreadable_token_still_drops_the_link(monkeypatch):
    from types import SimpleNamespace

    link = SimpleNamespace(token="", deleted_at=None, polar_user_id="p1")
    session = _Session(link)
    monkeypatch.setattr(polar, "_client", lambda: pytest.fail("no token: Polar is not called"))
    assert polar.disconnect(session, {"athlete_uuid": "a"}) == {"linked": False}
    assert session.deleted == [link]


def test_sync_with_an_unreadable_token_drops_the_link_instead_of_failing(monkeypatch):
    from types import SimpleNamespace

    link = SimpleNamespace(token="sealed-under-the-old-secret", deleted_at=None, last_sync_at=None, athlete_id="a")
    session = _Session(link)
    session.get = lambda _model, _key: SimpleNamespace(deleted_at=None, user_id="u", date_of_birth=None)
    monkeypatch.setattr(polar, "consent_state", lambda *_a: "not_required")
    monkeypatch.setattr(polar, "_client", lambda: pytest.fail("no token: Polar is not called"))
    assert polar.sync_link(session, link, force=True) == 0
    assert session.deleted == [link]
