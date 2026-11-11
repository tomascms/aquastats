"""Snapshot revalidation (ETag/304) and heart-rate samples left out of the snapshot. No database."""
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.db import get_session
from app.core.tenant import require_member
from app.domain.heart_rate import hr_session_out
from app.routes import data_routes


@pytest.fixture
def body(monkeypatch):
    state = {"value": b'{"a":1}'}
    monkeypatch.setattr(data_routes, "_snapshot_body", lambda *_: state["value"])
    return state


@pytest.fixture
def client(body):
    app = FastAPI()
    app.include_router(data_routes.router)
    app.dependency_overrides[require_member] = lambda: {"role": "coach", "team_uuid": None}
    app.dependency_overrides[get_session] = lambda: None
    return TestClient(app)


def test_same_body_gives_304_without_body(client):
    first = client.get("/api/v1/snapshot")
    assert first.status_code == 200
    assert first.headers["etag"].startswith('W/"') and "no-cache" in first.headers["cache-control"]
    again = client.get("/api/v1/snapshot", headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304 and again.content == b""
    assert again.headers["etag"] == first.headers["etag"]


def test_304_also_for_gzip_clients(client):
    gz = {"Accept-Encoding": "gzip"}
    first = client.get("/api/v1/snapshot", headers=gz)
    again = client.get("/api/v1/snapshot", headers={**gz, "If-None-Match": first.headers["etag"]})
    assert again.status_code == 304 and again.content == b""


def test_changed_body_changes_etag(client, body):
    first = client.get("/api/v1/snapshot")
    body["value"] = b'{"a":2}'
    changed = client.get("/api/v1/snapshot", headers={"If-None-Match": first.headers["etag"]})
    assert changed.status_code == 200 and changed.content == b'{"a":2}'
    assert changed.headers["etag"] != first.headers["etag"]


def test_snapshot_hr_sessions_carry_no_samples():
    row = SimpleNamespace(
        id="i", athlete_id="a", workout_id=None, source="fit",
        started_at=datetime(2026, 1, 1, tzinfo=timezone.utc), ended_at=None, avg_hr=140, max_hr=170,
        samples=[[0, 120], [60, 150]], laps=[], summary={},
    )
    assert hr_session_out(row, samples=False)["samples"] == []
    assert hr_session_out(row)["samples"] == [[0, 120], [60, 150]]


def test_logout_clears_the_browser_cache():
    from app.core.db import get_auth_session
    from app.routes import auth_routes

    app = FastAPI()
    app.include_router(auth_routes.router)
    app.dependency_overrides[get_auth_session] = lambda: None
    response = TestClient(app).post("/api/v1/auth/logout")
    assert response.status_code == 200
    assert response.headers["clear-site-data"] == '"cache"'
