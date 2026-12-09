"""Migration 022: a swimmer's snapshot and the retention job find time logs by athlete, not by a full table scan."""
from __future__ import annotations

from pathlib import Path

from sqlalchemy import text

MIGRATION = (Path(__file__).resolve().parents[2] / "db" / "migrations" / "022_time_logs_athlete_idx.sql").read_text(encoding="utf-8")


def test_time_logs_athlete_index_exists_and_migration_is_idempotent(admin_engine):
    for _ in range(2):
        with admin_engine.begin() as conn:
            conn.exec_driver_sql(MIGRATION)
    with admin_engine.connect() as conn:
        indexdef = conn.execute(
            text("select indexdef from pg_indexes where tablename = 'time_logs' and indexname = 'time_logs_athlete_idx'")
        ).scalar_one()
    assert indexdef.endswith("(athlete_id, recorded_at)")
