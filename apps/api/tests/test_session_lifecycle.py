"""BE-12: an HTTPException rolls the request back unless the route asked to keep its writes."""
import pytest
from fastapi import HTTPException

from app.core.db import _session_lifecycle, commit_on_error


class FakeSession:
    def __init__(self):
        self.info, self.calls = {}, []

    def commit(self):
        self.calls.append("commit")

    def rollback(self):
        self.calls.append("rollback")

    def close(self):
        self.calls.append("close")


def _raise_inside(session, keep: bool):
    lifecycle = _session_lifecycle(session)
    next(lifecycle)
    if keep:
        commit_on_error(session)
    with pytest.raises(HTTPException):
        lifecycle.throw(HTTPException(status_code=409))


def test_a_4xx_rolls_back_by_default():
    session = FakeSession()
    _raise_inside(session, keep=False)
    assert session.calls == ["rollback", "close"]


def test_a_4xx_commits_when_the_route_asks():
    session = FakeSession()
    _raise_inside(session, keep=True)
    assert session.calls == ["commit", "close"]
