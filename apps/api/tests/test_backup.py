import json
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from app.domain import backup
from app.main import app

ORIGIN = {"Origin": "http://127.0.0.1:3000"}
CRON = "c" * 40
CFG = SimpleNamespace(neon_api_key="test-key", neon_project_id="proj-test", neon_backup_parent="br-parent", cron_secret=CRON)


def test_daily_branch_expires_in_7_days_and_has_no_compute():
    seen = {}

    def handler(request):
        seen.update(json.loads(request.content))
        seen["auth"] = request.headers["authorization"]
        seen["url"] = str(request.url)
        return httpx.Response(201, json={"branch": {"id": "br-x", "name": "backup-20261109"}})

    with patch.object(backup, "get_settings", return_value=CFG):
        backup.create_backup_branch(datetime(2026, 11, 9, 3, tzinfo=timezone.utc), httpx.Client(transport=httpx.MockTransport(handler)))
    assert seen["branch"]["name"] == "backup-20261109" and seen["branch"]["parent_id"] == "br-parent"
    assert seen["branch"]["expires_at"].startswith("2026-11-16T03:00:00")
    assert "endpoints" not in seen and seen["auth"] == "Bearer test-key" and "/projects/proj-test/branches" in seen["url"]


def test_neon_failure_raises_without_echoing_body():
    h = lambda r: httpx.Response(401, text="secret-detail")
    with patch.object(backup, "get_settings", return_value=CFG):
        try:
            backup.create_backup_branch(datetime(2026, 11, 9, tzinfo=timezone.utc), httpx.Client(transport=httpx.MockTransport(h)))
        except backup.BackupError as exc:
            assert str(exc) == "neon 401"
        else:
            raise AssertionError


def test_route_hides_without_cron_key_or_config():
    url = "/api/v1/auth/internal/backup-branch"
    client = TestClient(app)
    with patch("app.domain.privacy.get_settings", return_value=CFG), patch.object(backup, "get_settings", return_value=CFG):
        assert client.post(url, headers=ORIGIN).status_code == 404
        assert client.post(url, headers={"Origin": "http://127.0.0.1:3000", "x-cron-key": "wrong"}).status_code == 404
    off = SimpleNamespace(neon_api_key="", neon_project_id="", neon_backup_parent="", cron_secret=CRON)
    with patch("app.domain.privacy.get_settings", return_value=off), patch.object(backup, "get_settings", return_value=off):
        assert client.post(url, headers={"Origin": "http://127.0.0.1:3000", "x-cron-key": CRON}).status_code == 404


def test_route_returns_branch_name():
    url = "/api/v1/auth/internal/backup-branch"
    with patch("app.domain.privacy.get_settings", return_value=CFG), patch.object(backup, "get_settings", return_value=CFG), \
         patch.object(backup, "create_backup_branch", return_value={"branch": {"name": "backup-20261109"}}):
        r = TestClient(app).post(url, headers={"Origin": "http://127.0.0.1:3000", "x-cron-key": CRON})
    assert r.status_code == 200 and r.json() == {"branch": "backup-20261109"}


def test_non_json_answer_is_a_backup_error():
    h = lambda r: httpx.Response(201, text="<html>")
    with patch.object(backup, "get_settings", return_value=CFG):
        try:
            backup.create_backup_branch(datetime(2026, 11, 9, tzinfo=timezone.utc), httpx.Client(transport=httpx.MockTransport(h)))
        except backup.BackupError as exc:
            assert str(exc) == "neon bad response"
        else:
            raise AssertionError
