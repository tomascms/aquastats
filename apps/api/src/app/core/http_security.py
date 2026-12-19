from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
import time
from urllib.parse import urlparse

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from .config import get_settings
from .rate_limit import check_rate_limit

_REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{1,64}")
_request_log = logging.getLogger("aquastats.request")
_JOIN_CODE = re.compile(r"/auth/join/[^/]+")  # a team's join code is a credential: never in the logs

# Re-export for existing imports
from .client import client_ip  # noqa: F401


class RequestIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # A caller's id is kept only if it is a plain token (it ends up in logs and audit rows).
        incoming = request.headers.get("x-request-id") or ""
        request_id = incoming if _REQUEST_ID.fullmatch(incoming) else secrets.token_hex(16)
        request.state.request_id = request_id
        started = time.perf_counter()
        status = 500
        try:
            response = await call_next(request)
            status = response.status_code
            response.headers["X-Request-Id"] = request_id
            return response
        finally:
            # One line per request (no query string: it can carry tokens) -> latency/error metrics and alerts.
            _request_log.info(
                "request",
                extra={"fields": {"method": request.method, "path": _JOIN_CODE.sub("/auth/join/:code", request.url.path), "status": status,
                                  "ms": round((time.perf_counter() - started) * 1000, 1), "requestId": request_id}},
            )


class EdgeAuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        token = get_settings().edge_auth_token.strip()
        if token and not hmac.compare_digest(request.headers.get("x-edge-auth", ""), token):
            return JSONResponse({"detail": "Origem não autorizada."}, status_code=403)
        return await call_next(request)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)

        # Prevent MIME type sniffing
        response.headers["X-Content-Type-Options"] = "nosniff"

        # Prevent clickjacking
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Frame-Options"] = "DENY"

        # Control referrer information
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

        # Restrict feature permissions
        response.headers["Permissions-Policy"] = (
            "camera=(), microphone=(), geolocation=(), "
            "payment=(), usb=(), magnetometer=(), gyroscope=(), "
            "accelerometer=(), vr=(), xr-spatial-tracking=()"
        )

        # Cross-origin policies
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"

        # Additional security
        response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
        response.headers["X-Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data: https:; "
            "connect-src 'self' https://api.aquastats.net; "
            "frame-ancestors 'none'; "
            "base-uri 'self'; "
            "form-action 'self'; "
            "upgrade-insecure-requests; "
            "block-all-mixed-content;"
        )

        # Cache control
        response.headers.setdefault("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")  # a route may opt into revalidation (snapshot ETag)
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"

        # HTTPS only in production
        if get_settings().is_production:
            response.headers["Strict-Transport-Security"] = (
                "max-age=63072000; includeSubDomains; preload"
            )

        return response


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        blocked = check_rate_limit(request)
        if blocked is not None:
            return blocked
        return await call_next(request)


# Official meet files (Lenex/PDF, base64) are bigger than normal JSON; bounded separately.
_UPLOAD_PREFIXES = ("/api/v1/meet-files/", "/api/v1/hr/")
UPLOAD_BODY_BYTES = 21 * 1024 * 1024  # 15 MB files, base64-encoded


class _BodyTooLarge(Exception):
    pass


# Vercel refuses request bodies over 4.5 MB, so the Worker stores a bigger upload as a private Vercel Blob and sends
# its URL here instead; the body is read back before any other check sees the request.
_BLOB_HEADER = b"x-aquastats-body-blob"
_BLOB_HOST = re.compile(r"[a-z0-9]+\.private\.blob\.vercel-storage\.com")


async def _download_blob(url: str, token: str) -> bytes | None:
    import httpx

    body = bytearray()
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
            async with client.stream("GET", url, headers={"authorization": f"Bearer {token}"}) as response:
                if response.status_code != 200:
                    return None
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > UPLOAD_BODY_BYTES:
                        return None
    except httpx.HTTPError:
        return None
    return bytes(body)


async def _drop_blob(url: str, token: str, transport=None) -> bool:
    """Deletes the parked upload once its body is read, as apps/web/src/lib/upload-blob.ts does. The Worker deletes it
    too, but only when the answer comes back: a phone that leaves while the AI reads the file (up to 2 minutes) gets
    the Worker cancelled first, and the file (minors' names in a results PDF, heart rate in a FIT) stayed in the store."""
    import httpx

    parts = token.split("_")  # vercel_blob_rw_<storeId>_<secret>
    store = re.sub(r"^store_", "", parts[3] if len(parts) > 3 else "")
    headers = {"authorization": f"Bearer {token}", "x-api-version": "13", "x-vercel-blob-store-id": store}
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False, transport=transport) as client:
            response = await client.post("https://vercel.com/api/blob/delete", json={"urls": [url]}, headers=headers)
    except httpx.HTTPError:
        return False
    return 200 <= response.status_code < 300


class BlobBodyMiddleware:
    """Swaps an empty upload request for the body the Worker parked in Vercel Blob (header x-aquastats-body-blob).

    Only edge-authenticated requests on upload paths may use it, and only blob URLs of a private store: the API
    never fetches an arbitrary URL on a caller's behalf."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = scope.get("headers") or []
        url = dict(headers).get(_BLOB_HEADER, b"").decode("latin-1")
        if not url:
            return await self.app(scope, receive, send)
        settings = get_settings()
        edge, token = settings.edge_auth_token.strip(), settings.blob_read_write_token.strip()
        parsed = urlparse(url)
        allowed = (
            bool(edge and token)
            and hmac.compare_digest(dict(headers).get(b"x-edge-auth", b"").decode("latin-1"), edge)
            and scope.get("path", "").startswith(_UPLOAD_PREFIXES)
            and parsed.scheme == "https"
            and parsed.port is None
            and _BLOB_HOST.fullmatch(parsed.hostname or "") is not None
        )
        if not allowed:
            return await JSONResponse({"detail": "Pedido inválido."}, status_code=400)(scope, receive, send)
        body = await _download_blob(url, token)
        if body is None:
            return await JSONResponse({"detail": "Não foi possível ler o ficheiro. Tenta outra vez."}, status_code=502)(scope, receive, send)
        if not await _drop_blob(url, token):  # the Worker's own delete, after the answer, is the second chance
            logging.getLogger("aquastats.api").warning("parked upload not deleted: %s", urlparse(url).path)
        kept = [(name, value) for name, value in headers if name not in (_BLOB_HEADER, b"content-length")]
        scope = {**scope, "headers": [*kept, (b"content-length", str(len(body)).encode())]}
        delivered = False

        async def blob_receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        return await self.app(scope, blob_receive, send)


class BodySizeLimitMiddleware:
    """Caps the body by Content-Length and, for chunked bodies, by the bytes actually received."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope.get("path", "")
        limit = UPLOAD_BODY_BYTES if path.startswith(_UPLOAD_PREFIXES) else get_settings().max_request_body_bytes
        too_large = JSONResponse({"detail": "Pedido demasiado grande."}, status_code=413)
        length = dict(scope.get("headers") or []).get(b"content-length", b"")
        if length.isdigit() and int(length) > limit:
            return await too_large(scope, receive, send)
        received = 0
        started = False

        async def capped_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge
            return message

        async def tracked_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, capped_receive, tracked_send)
        except _BodyTooLarge:
            if not started:
                await too_large(scope, receive, send)


_PROBE = (
    "/.env",
    "/.git",
    "/.htaccess",
    "/wp-admin",
    "/wp-login.php",
    "/xmlrpc.php",
    "/phpmyadmin",
    "/administrator",
    "/backup.sql",
    "/config.php",
)


class ProbeBlockMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path.lower()
        if any(path == item or path.startswith(f"{item}/") or path.startswith(f"{item}.") for item in _PROBE):
            return JSONResponse({"detail": "Não encontrado."}, status_code=404)
        if path.endswith(".env") or "/.git/" in path or path.endswith(".sql.gz"):
            return JSONResponse({"detail": "Não encontrado."}, status_code=404)
        return await call_next(request)


class CsrfOriginMiddleware(BaseHTTPMiddleware):
    """Mutations must come from the app origin. Complements SameSite cookies."""

    async def dispatch(self, request: Request, call_next):
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            return await call_next(request)
        allowed = set(get_settings().cors_origins)
        origin = request.headers.get("origin") or ""
        if origin:
            if origin not in allowed:
                return JSONResponse({"detail": "Origem recusada."}, status_code=403)
            return await call_next(request)
        referer = request.headers.get("referer") or ""
        # Exact origin, not a prefix: "https://aquastats.net.evil.com/" starts with "https://aquastats.net".
        if any(referer == item or referer.startswith(f"{item}/") for item in allowed):
            return await call_next(request)
        return JSONResponse({"detail": "Origem recusada."}, status_code=403)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def compare(a: str, b: str) -> bool:
    return hmac.compare_digest(a, b)
