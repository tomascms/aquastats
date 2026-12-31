from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from urllib.parse import urlparse

from fastapi import HTTPException
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings
from .rls import set_system_context


class Base(DeclarativeBase):
    pass


def _normalize_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


def _connect_args(url: str) -> dict:
    parsed = urlparse(url.replace("postgresql+psycopg://", "postgresql://", 1))
    host = (parsed.hostname or "").lower()
    local = host in {"localhost", "127.0.0.1", "::1"}
    sslmode = get_settings().database_sslmode.strip().lower()
    if sslmode in {"", "auto"}:
        sslmode = "disable" if local else "require"
    args: dict = {"sslmode": sslmode}
    if parsed.port == 6543 or "pooler" in host:
        args["prepare_threshold"] = None
    return args


def _engine(raw_url: str | None = None, *, pool_size: int = 3, max_overflow: int = 7):
    settings = get_settings()
    raw_url = settings.database_url if raw_url is None else raw_url
    if not raw_url:
        return None
    url = _normalize_url(raw_url.strip())
    eng = create_engine(
        url,
        # Errors and logs name the statement, never its values (emails, password hashes, wellness): audit 2026-12, A-19.
        hide_parameters=True,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_recycle=300,
        pool_timeout=10,
        future=True,
        connect_args=_connect_args(url),
    )
    timeout_ms = get_settings().db_statement_timeout_ms
    if timeout_ms > 0:

        @event.listens_for(eng, "connect")
        def _set_timeouts(dbapi_conn, _connection_record):
            ms = max(1000, min(int(timeout_ms), 120_000))
            with dbapi_conn.cursor() as cur:
                cur.execute(f"SET statement_timeout = '{ms}ms'")
                cur.execute("SET idle_in_transaction_session_timeout = '60s'")

    return eng


engine = _engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False) if engine else None
# Auth flows (login, signup, tokens, account deletion) use their own role, aquastats_auth (migration 012): the
# only one the database lets skip row-level security. Without AUTH_DATABASE_URL (local runs) it is the same DB.
auth_engine = _engine(get_settings().auth_database_url, pool_size=2, max_overflow=4) if get_settings().auth_database_url.strip() else engine
AuthSessionLocal = sessionmaker(bind=auth_engine, autoflush=False, autocommit=False) if auth_engine else None
# The usage counters (core/usage.py), same role, own connections: a request holding one of the auth pool's while it
# sends an email must never wait for a second one from that same pool.
_usage_engine = _engine(get_settings().auth_database_url.strip() or None, pool_size=1, max_overflow=3)
UsageSessionLocal = sessionmaker(bind=_usage_engine, autoflush=False, autocommit=False) if _usage_engine else None


# Postgres cuts a transaction left idle for 60 s (idle_in_transaction_session_timeout, set on connect above).
KEEPALIVE_S = 20.0


@contextmanager
def held_while_waiting(session: Session, every: float | None = None) -> Iterator[None]:
    """For a request that waits on something slow inside its transaction (the AI readers: up to minutes on a big
    PDF or a busy day): a SELECT 1 on its connection now and then, so Postgres does not cut the connection under it
    and the import fail after the reading. The session itself is not touched from the other thread."""
    raw = session.connection().connection.dbapi_connection  # the request's connection, its transaction open
    stop = threading.Event()

    def tick() -> None:
        while not stop.wait(every or KEEPALIVE_S):
            try:
                with raw.cursor() as cursor:
                    cursor.execute("SELECT 1")
            except Exception:  # noqa: BLE001 — a broken connection surfaces on the request's next statement
                return

    ticker = threading.Thread(target=tick, name="db-keepalive", daemon=True)
    ticker.start()
    try:
        yield
    finally:
        stop.set()
        ticker.join()


def commit_on_error(session) -> None:
    """The 4xx this request is about to raise keeps its writes (a failed sign-in count, a revoked token family).
    Without this call an HTTPException rolls the request back, so nothing half-done is saved."""
    session.info["commit_on_error"] = True


def _session_lifecycle(session):
    try:
        yield session
        session.commit()
    except HTTPException:
        if session.info.get("commit_on_error"):
            try:
                session.commit()
            except Exception:
                session.rollback()
        else:
            session.rollback()
        raise
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


# Routes take these two as Depends(get_session, scope="function"): the commit then runs before the answer is sent.
# With FastAPI's default scope it ran after the answer had left, so a commit that failed (a dropped connection, a
# row-level security refusal on a write flushed at commit, a constraint) still answered 200 and the coach's phone
# marked the time as saved. tests/test_session_scope.py keeps every route on the function scope.
def get_session():
    if SessionLocal is None:
        raise HTTPException(
            status_code=503,
            detail="A base de dados ainda não está ligada. Cola a DATABASE_URL PostgreSQL no api/.env e reinicia a API.",
        )
    session = SessionLocal()
    yield from _session_lifecycle(session)


def get_auth_session():
    """Login/signup/account flows: the auth role, which may cross tenants (migration 012)."""
    if AuthSessionLocal is None:
        raise HTTPException(
            status_code=503,
            detail="A base de dados ainda não está ligada. Cola a DATABASE_URL PostgreSQL no api/.env e reinicia a API.",
        )
    session = AuthSessionLocal()
    set_system_context(session)
    yield from _session_lifecycle(session)


def can_change_schema() -> bool:
    """Startup DDL and migrations run only with a role allowed to create in the schema (local owner/superuser).
    The application roles (aquastats_api/aquastats_auth) cannot: there migrations are an operator step."""
    if engine is None:
        return False
    try:
        with engine.connect() as conn:
            from sqlalchemy import text as _text

            return bool(conn.execute(_text("select has_schema_privilege(current_user, 'public', 'CREATE')")).scalar())
    except Exception:
        return False
