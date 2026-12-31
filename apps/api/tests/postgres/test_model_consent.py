"""What each person decides about the model every team shares (migration 026; owner, 2026-12-31): sleep, gym and
recovery train it only with a separate permission, and anyone can take their times out of it."""

import math
import uuid
from datetime import date, datetime, timedelta, timezone

import psycopg
import pytest
from psycopg.types.json import Jsonb
from sqlalchemy.orm import Session

from app.domain.rede_train import WELLNESS, load


@pytest.fixture
def team(team_factory):
    return team_factory("K" + uuid.uuid4().hex[:8].upper())


def _sql(world, query: str, *params):
    with psycopg.connect(world.admin_url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else None


def _born(world, team, i: int, years: int) -> None:
    """Swimmer i is `years` old, with no answer given by anyone yet."""
    user, birth = team.swimmers[i], date(date.today().year - years, 1, 1)
    _sql(world, "delete from parental_consents where user_id = %s", user)
    _sql(world, "update users set health_consent_version = null, health_consent_at = null where id = %s", user)
    _sql(world, "update profiles set date_of_birth = %s where user_id = %s", birth, user)
    _sql(world, "update athletes set date_of_birth = %s where id = %s", birth, team.athletes[i])


def _choices(client) -> tuple[bool, bool]:
    me = client.get("/api/v1/auth/me").json()
    return me["modelUse"], me["modelHealth"]


def test_from_13_the_permission_is_separate_and_needs_the_first_one(world, api_engine, client_for, team):
    _born(world, team, 0, 20)
    swimmer = client_for(api_engine, team.swimmers[0], "swimmer", team)
    assert _choices(swimmer) == (True, False)
    refused = swimmer.put("/api/v1/auth/model-choices", json={"health": True})
    assert refused.status_code == 409 and _choices(swimmer) == (True, False)

    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": True}).status_code == 200
    assert _choices(swimmer) == (True, False)  # keeping the data is not sharing it
    assert swimmer.put("/api/v1/auth/model-choices", json={"health": True}).json() == {"ok": True, "modelUse": True, "modelHealth": True}
    assert swimmer.put("/api/v1/auth/model-choices", json={"use": False}).json()["modelUse"] is False
    assert _choices(swimmer) == (False, True)
    assert "modelHealth" not in str(swimmer.get("/api/v1/snapshot").json())  # nobody else's business

    assert swimmer.put("/api/v1/auth/health-consent", json={"grant": False}).status_code == 200
    assert _choices(swimmer) == (False, False)
    actions = [a for (a,) in _sql(world, "select action from audit_logs where user_id = %s", team.swimmers[0])]
    assert {"consent.model_health.grant", "model.object", "consent.health.withdraw"} <= set(actions)
    assert swimmer.put("/api/v1/auth/model-choices", json={}).status_code == 422


def test_the_boxes_at_sign_up(world, api_engine, client_for):
    client = client_for(api_engine, world.a.coach, "coach", world.a)
    client.cookies.clear()

    def sign_up(years: int, **boxes) -> tuple:
        email = f"{uuid.uuid4().hex}@k.test"
        birth = date(date.today().year - years, 1, 1).isoformat()
        body = {"email": email, "password": "sintetico-registo-2026", "name": "Novo Atleta", "acceptTerms": True, "birthDate": birth, **boxes}
        response = client.post("/api/v1/auth/register", json=body)
        assert response.status_code == 200, response.text
        return _sql(world, "select health_consent_at is not null, model_health_at is not null, model_health_version from users where email = %s", email)[0]

    assert sign_up(15) == (False, False, None)
    assert sign_up(15, healthConsent=True) == (True, False, None)
    assert sign_up(15, healthConsent=True, modelHealth=True) == (True, True, "2027-01-01")
    assert sign_up(15, modelHealth=True) == (False, False, None)
    assert sign_up(11, healthConsent=True, modelHealth=True, guardianEmail="mae@k.test") == (False, False, None)


def test_under_13_the_guardian_answers_both(world, api_engine, client_for, team):
    from app.domain import privacy

    child = client_for(api_engine, team.swimmers[1], "swimmer", team)
    _sql(world, "update users set health_consent_version = null, health_consent_at = null where id = %s", team.swimmers[1])
    assert child.put("/api/v1/auth/model-choices", json={"health": True}).status_code == 409
    assert child.put("/api/v1/auth/model-choices", json={"use": False}).status_code == 200  # objecting is for anyone

    guardian = client_for(api_engine, team.coach, "coach", team)
    guardian.cookies.clear()
    [(nonce, birth)] = _sql(world, "update parental_consents set status = 'pending' where user_id = %s returning nonce, birth_date", team.swimmers[1])
    row = privacy.ParentalConsent(user_id=team.swimmers[1], nonce=nonce, birth_date=birth)
    token = privacy.guardian_token(row, datetime.now(timezone.utc) + timedelta(days=1))
    stored = lambda: _sql(world, "select status, model_health from parental_consents where user_id = %s", team.swimmers[1])[0]  # noqa: E731

    def decide(token: str, **body):
        return guardian.post("/api/v1/auth/guardian/decide", json={"token": token, **body})

    assert guardian.post("/api/v1/auth/guardian/view", json={"token": token}).json()["modelHealth"] is False
    assert decide(token, decision="model", modelHealth=True).status_code == 409  # not before the first answer
    granted = decide(token, decision="grant", modelHealth=True).json()
    assert granted["modelHealth"] is True and stored() == ("granted", True)
    assert decide(granted["token"], decision="model", modelHealth=False).json()["modelHealth"] is False and stored() == ("granted", False)
    assert decide(granted["token"], decision="model", modelHealth=True).status_code == 200 and stored() == ("granted", True)
    assert decide(granted["token"], decision="withdraw").json()["modelHealth"] is False and stored() == ("withdrawn", False)


def _loaded(auth_engine, team) -> dict[str, tuple[bool, bool]]:
    """Athlete → (their wellness is in, their times teach the model), from what the nightly training reads."""
    from app.core.rls import set_system_context

    with Session(auth_engine) as session:
        set_system_context(session)
        data, _ = load(session)
    out = {}
    for athlete, team_id, x, time_mid in zip(data.athlete_id, data.team_id, data.X, data.time_mid):
        if team_id == str(team.team):
            wellness = {math.isfinite(x[i]) for i in WELLNESS}
            assert len(wellness) == 1 and all(math.isfinite(v) for i, v in enumerate(x) if i not in WELLNESS)
            out[athlete] = (wellness.pop(), math.isfinite(time_mid))
    return out


def test_the_training_reads_each_ones_choice(world, auth_engine, team):
    adult, child, no_account = (str(a) for a in (team.athletes[0], team.athletes[1], team.athletes[-1]))
    _born(world, team, 0, 20)
    seen = _loaded(auth_engine, team)
    assert seen[adult] == (False, True) and seen[child] == (False, True)  # the club's times yes, the wellness no

    _sql(world, "update users set health_consent_at = now(), model_health_at = now() where id = %s", team.swimmers[0])
    _sql(world, "update parental_consents set status = 'granted', model_health = true where user_id = %s", team.swimmers[1])
    seen = _loaded(auth_engine, team)
    assert seen[adult] == (True, True) and seen[child] == (True, True)

    # At 13 the guardian's answer ends with the rest of it: the athlete's own is what counts.
    _sql(world, "update parental_consents set birth_date = current_date - interval '13 years' where user_id = %s", team.swimmers[1])
    _sql(world, "update users set model_out_at = now() where id = %s", team.swimmers[0])
    seen = _loaded(auth_engine, team)
    assert seen[adult] == (True, False) and seen[child] == (False, True)

    # An athlete the club created: they ask by email, and it is set by hand (docs/runbooks.md).
    assert seen[no_account] == (False, True)
    _sql(world, "update athletes set extra = coalesce(extra, '{}'::jsonb) || %s where id = %s", Jsonb({"modelOut": True}), no_account)
    assert _loaded(auth_engine, team)[no_account] == (False, False)


def test_who_objects_teaches_nothing_and_keeps_their_corrections():
    import numpy as np

    from app.domain.rede_train import COLUMNS, RedeData, train_rede

    rng = np.random.default_rng(2)
    n, base = 900, rng.uniform(30, 120, 900)
    objects = np.arange(n) % 3 == 0
    X = rng.normal(size=(n, len(COLUMNS))).astype(np.float32)
    data = RedeData(rep_id=[f"r{i}" for i in range(n)], team_id=["A"] * n, athlete_id=[f"{i % 12}" for i in range(n)], day=739_000 + np.sort(rng.integers(0, 84, n)),
                    X=X, time_mid=np.where(objects, np.nan, base * np.exp(rng.normal(0, 0.01, n))), base_mean=base, base_lo=base * 0.97, base_hi=base * 1.03,
                    precision_cs=np.ones(n, dtype=int))
    result = train_rede(data, 739_090)
    assert result.n == 600
    corrected = {rep for rep, _, _ in result.corrections}
    assert any(f"r{i}" in corrected for i in np.flatnonzero(objects))
