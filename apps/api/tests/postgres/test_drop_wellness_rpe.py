"""Migration 019 removes the stored session RPE and nothing else (owner, 2026-11-22)."""
from __future__ import annotations

import json
import uuid
from pathlib import Path

from sqlalchemy import text

MIGRATION = (Path(__file__).resolve().parents[2] / "db" / "migrations" / "019_drop_wellness_rpe.sql").read_text(encoding="utf-8")


def test_drop_wellness_rpe_strips_only_rpe_and_is_idempotent(admin_engine, world):
    athlete = uuid.uuid4()
    extra = {
        "wellness": [
            {"date": "2026-11-01", "rpe": 6, "sleepHours": 8, "gym": "strength"},
            {"date": "2026-11-02", "recovery": 4},
        ],
        "outra": 1,
    }
    with admin_engine.begin() as conn:
        conn.execute(
            text("insert into athletes (id, team_id, name, primary_stroke, is_placeholder, extra) "
                 "values (:id, :team, 'Sintético RPE', 'free', true, cast(:extra as jsonb))"),
            {"id": athlete, "team": world.a.team, "extra": json.dumps(extra)},
        )
    for _ in range(2):
        with admin_engine.begin() as conn:
            conn.exec_driver_sql(MIGRATION)
    with admin_engine.connect() as conn:
        stored = conn.execute(text("select extra from athletes where id = :id"), {"id": athlete}).scalar_one()
    assert stored == {
        "wellness": [
            {"date": "2026-11-01", "sleepHours": 8, "gym": "strength"},
            {"date": "2026-11-02", "recovery": 4},
        ],
        "outra": 1,
    }
