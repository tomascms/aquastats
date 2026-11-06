"""/health/ready wakes Neon: only the edge Worker (x-edge-auth) may call it; /health stays public."""
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app

TOKEN = "edge-token-for-tests-only"
SETTINGS = SimpleNamespace(edge_auth_token=TOKEN, is_production=True)


def test_health_ready_requires_edge_auth():
    with patch("app.main.get_settings", return_value=SETTINGS):
        client = TestClient(app)
        assert client.get("/api/v1/health/ready").status_code == 403
        assert client.get("/api/v1/health/ready", headers={"X-Edge-Auth": "wrong"}).status_code == 403
        assert client.get("/api/v1/health/ready", headers={"X-Edge-Auth": TOKEN}).status_code != 403
        assert client.get("/api/v1/health").status_code == 200
