SET LOCAL lock_timeout = '5s';  -- first statement (runbook): the index build must not queue behind a long transaction
-- Migration 022: time logs by athlete. Idempotent.
--
-- A swimmer's snapshot (queries.py: the workouts they logged a time in) and the retention job (privacy.py: each
-- athlete's last logged time) filter time_logs by athlete_id. The only index on the table leads with workout_id, so
-- both read the whole table, which grows with every rep a club logs. A plain CREATE INDEX, not CONCURRENTLY (that
-- cannot run inside a transaction): the table is still small and the write lock lasts seconds.
-- Apply manually in production, with the owner's authorisation (docs/runbooks.md › Migrações).

CREATE INDEX IF NOT EXISTS time_logs_athlete_idx ON time_logs (athlete_id, recorded_at);
