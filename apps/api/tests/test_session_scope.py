"""Every route commits before it answers (audit 2026-12, A-09).

FastAPI closes a yield dependency after the response has been sent unless it is declared with scope="function".
The session's commit lives in that closing step, so a commit that failed there (a dropped connection, a write
refused at commit) had already answered 200: the coach's phone marked the time as saved and never retried.
"""
from fastapi.routing import APIRoute

from app.core.db import get_auth_session, get_session
from app.main import app


def _routes(routes):
    for route in routes:
        inner = getattr(route, "original_router", None)
        if inner is not None:
            yield from _routes(inner.routes)
        elif isinstance(route, APIRoute):
            yield route


def _sessions(dependant):
    for dep in dependant.dependencies:
        if dep.call in (get_session, get_auth_session):
            yield dep
        yield from _sessions(dep)


def test_every_route_commits_before_it_answers():
    found, late = 0, []
    for route in _routes(app.routes):
        for dep in _sessions(route.dependant):
            found += 1
            if dep.scope != "function":
                late.append(f"{sorted(route.methods)} {route.path} ({dep.name})")
    assert found > 50, "the route walk found almost no session: the test no longer sees the routes"
    # Depends(get_session) without scope="function" commits after the answer, and is a second session besides.
    assert not late, late
