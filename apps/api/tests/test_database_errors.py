"""How a database error is answered and logged (audit 2026-12, A-19 and the rest of A-03)."""

import json
import logging
from types import SimpleNamespace

import pytest
from sqlalchemy.exc import DBAPIError
from starlette.requests import Request

from app.main import _database_error

SECRET = "Segredo Rastreavel"


def _request() -> Request:
    request = Request({"type": "http", "method": "PUT", "path": "/api/v1/meet-results", "headers": [], "query_string": b""})
    request.state.request_id = "req-1"
    return request


def _error(sqlstate: str, message: str) -> DBAPIError:
    class Orig(Exception):
        pass

    orig = Orig(f"{message} {SECRET}")
    orig.sqlstate = sqlstate
    orig.diag = SimpleNamespace(message_primary=message, table_name="meet_results", column_name=None, constraint_name="c1")
    return DBAPIError("UPDATE meet_results SET note=%(note)s", {"note": SECRET}, orig)


@pytest.mark.parametrize(
    ("sqlstate", "message", "status"),
    [
        # A result saved while its meet is deleted: the policy refuses the write first (the foreign key's 23503 is
        # already a 409). Seen in 2 of 15 runs of the race test once the log said which error it was.
        ("42501", 'new row violates row-level security policy for table "meet_results"', 409),
        ("42501", "permission denied for table meet_results", 500),  # a missing GRANT: a deploy error
        ("23514", 'new row for relation "meet_results" violates check constraint "c1"', 500),
        ("57014", "canceling statement due to statement timeout", 500),
    ],
)
def test_database_errors_are_answered_and_logged_without_values(caplog, sqlstate, message, status):
    with caplog.at_level(logging.INFO):
        answer = _database_error(_request(), _error(sqlstate, message))
    assert answer.status_code == status
    assert json.loads(answer.body)["requestId"] == "req-1"
    logged = "\n".join(logging.Formatter().format(record) for record in caplog.records)
    assert sqlstate in logged and "/api/v1/meet-results" in logged
    assert SECRET not in logged and SECRET not in answer.body.decode()
