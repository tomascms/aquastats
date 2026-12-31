from __future__ import annotations

import json
import logging
import traceback

import truststore

truststore.inject_into_ssl()

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.utils import get_openapi
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm.exc import StaleDataError

from .core.config import get_settings
from .core.digest import compare
from .core.db import auth_engine, engine
from .core.migrations import run_migrations
from .core.observability import init_observability
from .core.schema_sync import ensure_analysis_schema, ensure_auth_schema
from .core.startup import validate_settings, verify_database_role
from .core.http_security import (
    BlobBodyMiddleware,
    BodySizeLimitMiddleware,
    CsrfOriginMiddleware,
    EdgeAuthMiddleware,
    ProbeBlockMiddleware,
    RateLimitMiddleware,
    RequestIdMiddleware,
    SecurityHeadersMiddleware,
)
from .routes.auth_routes import router as auth_router
from .routes.client_error_routes import router as client_error_router
from .routes.data_routes import router as data_router
from .routes.coach_request_routes import router as coach_request_router
from .routes.integration_routes import router as integration_router

init_observability()
settings = get_settings()
validate_settings(settings)
verify_database_role(engine, settings, auth_engine if auth_engine is not engine else None)
ensure_auth_schema()
ensure_analysis_schema()
run_migrations()
app = FastAPI(
    title="Aquastats API",
    version="0.2.0",
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/openapi.json",
)

app.add_middleware(CsrfOriginMiddleware)
app.add_middleware(EdgeAuthMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(BlobBodyMiddleware)  # outside the size limit: the swapped-in body is checked like any other
app.add_middleware(ProbeBlockMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestIdMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Idempotency-Key", "X-Request-Id"],
)
# Outermost: compresses what the Worker fetches (a team snapshot is mostly repetitive JSON).
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)

app.include_router(auth_router)
app.include_router(data_router)
app.include_router(coach_request_router)
app.include_router(integration_router)
app.include_router(client_error_router)


@app.exception_handler(RuntimeError)
async def runtime_errors(request: Request, exc: RuntimeError):
    message = str(exc)
    if "DATABASE_URL" in message or "SESSION_SECRET" in message:
        detail = message if not settings.is_production else "Serviço indisponível."
        return JSONResponse({"detail": detail, "requestId": getattr(request.state, "request_id", None)}, status_code=503)
    return JSONResponse({"detail": "Erro interno.", "requestId": getattr(request.state, "request_id", None)}, status_code=500)


@app.exception_handler(RequestValidationError)
async def validation_errors(request: Request, exc: RequestValidationError):
    # The same answer as parse_body: FastAPI's default lists each error with the input it got, repeating the request.
    return JSONResponse({"detail": "Dados inválidos.", "requestId": getattr(request.state, "request_id", None)}, status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_errors(request: Request, exc: StarletteHTTPException):
    # 503s are raised on purpose with a message for the user (e.g. mail provider down); other 5xx stay opaque.
    detail = exc.detail if exc.status_code < 500 or exc.status_code == 503 else "Erro interno."
    if exc.status_code == 404:
        detail = "Não encontrado."
    # With the exception's own headers: Retry-After on a 429 says how long to wait.
    return JSONResponse({"detail": detail, "requestId": getattr(request.state, "request_id", None)}, status_code=exc.status_code, headers=exc.headers)


_CONFLICT = "Este pedido cruzou-se com outro ao mesmo tempo. Atualiza e tenta de novo."
# 23505: two requests raced for the same unique row; 23503: the winner removed the row this one points at.
_RACE_CODES = {"23505", "23503"}


def _database_error(request: Request, exc: DBAPIError) -> JSONResponse:
    """Logged without values (audit 2026-12, A-19): SQLAlchemy's message carried the statement's parameters (an email,
    a password hash, a wellness list) into the logs, a third party's. The type, SQLSTATE, table, column, constraint and
    the code path are enough to find it. Handled here, not by the last-resort handler, which Starlette re-raises for
    the server to log whole."""
    orig = exc.orig
    diag = getattr(orig, "diag", None)
    code = getattr(orig, "sqlstate", None)
    if code == "42501" and "row-level security" in (getattr(diag, "message_primary", None) or ""):
        # A write refused by row-level security: its parent was deleted between the route's check and the write (a
        # result saved while the meet is deleted). The same race as a foreign key's 23503, caught first by the policy.
        # A missing GRANT is 42501 too, "permission denied": a deploy error, and stays a 500.
        logging.getLogger("aquastats.api").warning("conflict %s %s sqlstate=42501 %s", request.method, request.url.path, diag.message_primary)
        return JSONResponse({"detail": _CONFLICT, "requestId": getattr(request.state, "request_id", None)}, status_code=409)
    logging.getLogger("aquastats.api").error(
        "API database error %s %s: %s sqlstate=%s table=%s column=%s constraint=%s\n%s",
        request.method,
        request.url.path,
        type(orig).__name__,
        code,
        getattr(diag, "table_name", None),
        getattr(diag, "column_name", None),
        getattr(diag, "constraint_name", None),
        "".join(traceback.format_tb(exc.__traceback__)[-10:]),
    )
    detail = "Erro interno." if settings.is_production else f"{type(orig).__name__} (sqlstate {code})"
    return JSONResponse({"detail": detail, "requestId": getattr(request.state, "request_id", None)}, status_code=500)


@app.exception_handler(DBAPIError)
async def database_errors(request: Request, exc: DBAPIError):
    return _database_error(request, exc)


@app.exception_handler(IntegrityError)
async def integrity_errors(request: Request, exc: IntegrityError):
    code = getattr(exc.orig, "sqlstate", None)
    if code not in _RACE_CODES:
        return _database_error(request, exc)
    logging.getLogger("aquastats.api").warning("conflict %s %s sqlstate=%s", request.method, request.url.path, code)
    return JSONResponse({"detail": _CONFLICT, "requestId": getattr(request.state, "request_id", None)}, status_code=409)


@app.exception_handler(StaleDataError)
async def stale_rows(request: Request, exc: StaleDataError):
    # An update or delete found its row already gone: another request deleted it first.
    logging.getLogger("aquastats.api").warning("conflict %s %s stale row", request.method, request.url.path)
    return JSONResponse({"detail": _CONFLICT, "requestId": getattr(request.state, "request_id", None)}, status_code=409)


@app.exception_handler(Exception)
async def hidden_errors(request: Request, exc: Exception):
    if isinstance(exc, (HTTPException, StarletteHTTPException)):
        return await http_errors(request, exc)  # type: ignore[arg-type]
    logging.exception("API error %s %s", request.method, request.url.path)
    detail = str(exc) if not settings.is_production else "Erro interno."
    return JSONResponse({"detail": detail, "requestId": getattr(request.state, "request_id", None)}, status_code=500)


# Every error answers {"detail": text, "requestId"}. The contract says so, not FastAPI's default 422 with a list
# (audit I-04: the contract fuzzing found the 422 of 10 operations outside the schema).
ERROR_SCHEMA = {
    "title": "Erro",
    "type": "object",
    "required": ["detail"],
    "properties": {"detail": {"type": "string"}, "requestId": {"anyOf": [{"type": "string"}, {"type": "null"}]}},
}


def _openapi() -> dict:
    if app.openapi_schema is None:
        schema = get_openapi(title=app.title, version=app.version, routes=app.routes)
        schema = json.loads(json.dumps(schema).replace('"#/components/schemas/HTTPValidationError"', '"#/components/schemas/Erro"'))
        schemas = schema.setdefault("components", {}).setdefault("schemas", {})
        schemas.pop("HTTPValidationError", None)
        schemas.pop("ValidationError", None)
        schemas["Erro"] = ERROR_SCHEMA
        app.openapi_schema = schema
    return app.openapi_schema


app.openapi = _openapi  # type: ignore[method-assign]


@app.get("/api/v1/health")
def health():
    return {"ok": True, "service": "aquastats-api"}


@app.get("/api/v1/health/ready")
def ready(request: Request):
    # Touches the DB (wakes Neon): refuse callers that did not come through the Worker. /health stays public.
    current = get_settings()
    token = current.edge_auth_token.strip()
    sent = request.headers.get("x-edge-auth", "")
    if not (compare(sent, token) if token else not current.is_production):
        return JSONResponse({"detail": "Origem não autorizada."}, status_code=403)
    if engine is None:
        return JSONResponse({"ok": False, "detail": "DATABASE_URL em falta"}, status_code=503)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse({"ok": False, "detail": "Base de dados indisponível"}, status_code=503)
    return {"ok": True}


@app.get("/api/v1/sync")
@app.put("/api/v1/sync")
def sync_removed():
    return JSONResponse({"detail": "Sincronização anónima removida. Entra com Google ou email."}, status_code=410)
