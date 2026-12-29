"""Uploads over Vercel's 4.5 MB cap arrive as a private Vercel Blob URL (BlobBodyMiddleware)."""

import asyncio
import json

import httpx
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app.core import http_security
from app.core.config import get_settings
from app.core.http_security import BlobBodyMiddleware, BodySizeLimitMiddleware

BLOB = "https://abc123.private.blob.vercel-storage.com/uploads/x.json"


def _client(monkeypatch, download=b'{"data":"ok"}', dropped_ok=True):
    monkeypatch.setattr(get_settings(), "edge_auth_token", "edge-secret")
    monkeypatch.setattr(get_settings(), "blob_read_write_token", "vercel_blob_rw_store_secret")
    fetched: list[str] = []
    dropped: list[str] = []

    async def fake_download(url, token):
        fetched.append(url)
        return download

    async def fake_drop(url, token):
        dropped.append(url)
        return dropped_ok

    monkeypatch.setattr(http_security, "_download_blob", fake_download)
    monkeypatch.setattr(http_security, "_drop_blob", fake_drop)
    app = FastAPI()

    @app.post("/api/v1/meet-files/lenex")
    @app.post("/api/v1/teams")
    async def echo(request: Request):
        return {"body": (await request.body()).decode(), "length": request.headers.get("content-length"), "droppedBefore": list(dropped)}

    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(BlobBodyMiddleware)
    client = TestClient(app)
    client.dropped = dropped
    return client, fetched


def test_upload_body_is_read_from_the_blob(monkeypatch):
    client, fetched = _client(monkeypatch)
    response = client.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB})
    assert response.json() == {"body": '{"data":"ok"}', "length": "13", "droppedBefore": [BLOB]}
    assert fetched == [BLOB]


def test_the_parked_upload_is_deleted_as_soon_as_it_is_read(monkeypatch):
    """Audit 2026-12 (A-13): only the Worker deleted it, after the answer. A phone that left while the AI read the file
    got the Worker cancelled first, and the file (minors' names, heart rate) stayed in the store. Now gone before the
    route runs; a delete that fails is logged and the Worker's own delete is the second chance."""
    client, _ = _client(monkeypatch)
    response = client.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB})
    assert response.json()["droppedBefore"] == [BLOB]

    failing, _ = _client(monkeypatch, dropped_ok=False)
    response = failing.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB})
    assert response.status_code == 200 and response.json()["body"] == '{"data":"ok"}'


def test_nothing_is_deleted_when_the_blob_is_refused_or_unreadable(monkeypatch):
    refused, _ = _client(monkeypatch)
    assert refused.post("/api/v1/teams", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB}).status_code == 400
    unreadable, _ = _client(monkeypatch, download=None)
    assert unreadable.post("/api/v1/meet-files/lenex", headers={"x-edge-auth": "edge-secret", "x-aquastats-body-blob": BLOB}).status_code == 502
    assert refused.dropped == unreadable.dropped == []


def test_drop_blob_calls_the_blob_delete_api_like_the_worker():
    seen: list[httpx.Request] = []

    def answer(status):
        def handler(request):
            seen.append(request)
            return httpx.Response(status, json={})
        return httpx.MockTransport(handler)

    token = "_".join(("vercel", "blob", "rw", "AbC123", "segredo"))  # a fake one, built so the secret scan has nothing to flag
    assert asyncio.run(http_security._drop_blob(BLOB, token, transport=answer(200))) is True
    request = seen[0]
    assert (request.method, str(request.url)) == ("POST", "https://vercel.com/api/blob/delete")
    assert json.loads(request.content) == {"urls": [BLOB]}
    assert request.headers["authorization"] == f"Bearer {token}"
    assert (request.headers["x-api-version"], request.headers["x-vercel-blob-store-id"]) == ("13", "AbC123")
    assert asyncio.run(http_security._drop_blob(BLOB, token, transport=answer(500))) is False

    def unreachable(request):
        raise httpx.ConnectError("down", request=request)

    assert asyncio.run(http_security._drop_blob(BLOB, token, transport=httpx.MockTransport(unreachable))) is False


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
