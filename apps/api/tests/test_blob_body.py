"""Uploads over Vercel's 4.5 MB cap arrive as a private Vercel Blob URL (BlobBodyMiddleware)."""

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app.core import http_security
from app.core.config import get_settings
from app.core.http_security import BlobBodyMiddleware, BodySizeLimitMiddleware

BLOB = "https://abc123.private.blob.vercel-storage.com/uploads/x.json"


def _client(monkeypatch, download=b'{"data":"ok"}'):
    monkeypatch.setattr(get_settings(), "edge_auth_token", "edge-secret")
    monkeypatch.setattr(get_settings(), "blob_read_write_token", "vercel_blob_rw_store_secret")
    fetched: list[str] = []

    async def fake_download(url, token):
        fetched.append(url)
        return download

    monkeypatch.setattr(http_security, "_download_blob", fake_download)
    app = FastAPI()

    @app.post("/api/v1/meet-files/lenex")
    @app.post("/api/v1/teams")
    async def echo(request: Request):
        return {"body": (await request.body()).decode(), "length": request.headers.get("content-length")}

    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(BlobBodyMiddleware)
    return TestClient(app), fetched


def test_upload_body_is_read_from_the_blob(monkeypatch):
    client, fetched = _client(monkeypatch)
    response = client.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB})
    assert response.json() == {"body": '{"data":"ok"}', "length": "13"}
    assert fetched == [BLOB]


def test_requests_without_the_header_are_untouched(monkeypatch):
    client, fetched = _client(monkeypatch)
    assert client.post("/api/v1/meet-files/lenex", content=b"direct").json()["body"] == "direct"
    assert fetched == []


def test_refuses_without_edge_auth_off_upload_paths_or_foreign_hosts(monkeypatch):
    client, fetched = _client(monkeypatch)
    cases = [
        ("/api/v1/meet-files/lenex", {"x-edge-auth": "wrong"}, BLOB),
        ("/api/v1/teams", {"x-edge-auth": "edge-secret"}, BLOB),
        ("/api/v1/meet-files/lenex", {"x-edge-auth": "edge-secret"}, "https://evil.example/x"),
        ("/api/v1/meet-files/lenex", {"x-edge-auth": "edge-secret"}, "http://abc123.private.blob.vercel-storage.com/x"),
        ("/api/v1/meet-files/lenex", {"x-edge-auth": "edge-secret"}, "https://abc.public.blob.vercel-storage.com/x"),
        ("/api/v1/meet-files/lenex", {"x-edge-auth": "edge-secret"}, "https://abc123.private.blob.vercel-storage.com:8443/x"),
    ]
    for path, headers, url in cases:
        assert client.post(path, headers={**headers, "x-aquastats-body-blob": url}).status_code == 400, url
    assert fetched == []


def test_blob_bodies_keep_the_upload_size_limit(monkeypatch):
    client, _ = _client(monkeypatch, download=b"x" * (http_security.UPLOAD_BODY_BYTES + 1))
    response = client.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB})
    assert response.status_code == 413


def test_unreadable_blob_is_a_502(monkeypatch):
    client, _ = _client(monkeypatch, download=None)
    response = client.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB})
    assert response.status_code == 502
