"""RLS context in one round trip per helper (audit I-05).

Each request used to pay 11 round trips only to set the context the policies read (clear 5 keys, set 1, then 5 more):
26 % of the SQL time under local load. Each helper now sets every key in one statement, so a request pays 2 (account,
then team), and a key the helper does not name is cleared, as before.
"""
from __future__ import annotations

from sqlalchemy import event, text
from sqlalchemy.orm import Session

_READ = text(
    "select current_setting('app.team_id', true), current_setting('app.user_id', true), current_setting('app.role', true), "
    "current_setting('app.athlete_id', true), current_setting('app.bypass_rls', true)"
)


def test_a_request_sets_its_context_in_two_round_trips(world, api_engine):
    from app.core.rls import set_tenant_context, set_user_context

    sent: list[str] = []

    def count(conn, cursor, statement, *args):
        sent.append(statement)

    event.listen(api_engine, "before_cursor_execute", count)
    try:
        with Session(api_engine) as session:
            set_user_context(session, world.a.coach)
            set_tenant_context(session, team_id=world.a.team, user_id=world.a.coach, role="coach")
            event.remove(api_engine, "before_cursor_execute", count)
            assert len(sent) == 2, sent
            assert session.execute(_READ).one() == (str(world.a.team), str(world.a.coach), "coach", "", "")
            session.rollback()
    finally:
        if event.contains(api_engine, "before_cursor_execute", count):
            event.remove(api_engine, "before_cursor_execute", count)


def test_each_helper_replaces_the_whole_context(world, auth_engine):
    from app.core.rls import clear_rls_context, set_system_context, set_tenant_context, set_user_context

    swimmer, athlete = world.a.swimmers[0], world.a.athletes[0]
    with Session(auth_engine) as session:
        set_tenant_context(session, team_id=world.a.team, user_id=swimmer, role="swimmer", athlete_id=athlete)
        assert session.execute(_READ).one() == (str(world.a.team), str(swimmer), "swimmer", str(athlete), "")

        # The system context must not keep the swimmer's team, user or athlete around.
        set_system_context(session)
        assert session.execute(_READ).one() == ("", "", "", "", "true")

        # A tenant context right after the system one must not keep the bypass.
        set_tenant_context(session, team_id=world.b.team, user_id=world.b.coach, role="coach")
        assert session.execute(_READ).one() == (str(world.b.team), str(world.b.coach), "coach", "", "")

        set_user_context(session, world.a.coach)
        assert session.execute(_READ).one() == ("", str(world.a.coach), "", "", "")

        clear_rls_context(session)
        assert session.execute(_READ).one() == ("", "", "", "", "")
        session.rollback()

    # Transaction-local, as before: a new transaction starts with nothing set (a key never set in the session is NULL).
    with Session(auth_engine) as session:
        set_system_context(session)
        session.commit()
        assert all(value in ("", None) for value in session.execute(_READ).one())
        session.rollback()


def test_the_isolation_still_holds_with_the_batched_context(world, api_engine):
    """The policies see the batched values: a coach of team A reads A's athletes and none of B's."""
    from app.core.rls import set_tenant_context, set_user_context

    with Session(api_engine) as session:
        set_user_context(session, world.a.coach)
        set_tenant_context(session, team_id=world.a.team, user_id=world.a.coach, role="coach")
        teams = set(session.scalars(text("select distinct team_id from athletes")).all())
        assert teams == {world.a.team}
        session.rollback()
