SET LOCAL lock_timeout = '5s';  -- first statement (runbook)
-- Migration 022 (audit 2026-12, F3): empties outbox_events, saga_instances and saga_logs. Idempotent.
--
-- Every sign-up wrote the account's id and email to outbox_events, and new athletes, workouts and meets wrote their
-- ids; choosing a role wrote a saga with the account's id. Nothing ever read them (no code drained the outbox), and
-- nothing deleted them: the email of every account that ever chose a role stayed, deleted accounts included.
-- The API no longer writes them (same PR). The tables stay for now: the API deployed before that PR still inserts
-- into them, so dropping them first would break sign-ups and new workouts. A later migration drops them.
--
-- Apply AFTER the deploy of the API that stops writing them: then nothing written in between is left behind.
-- Running it again is harmless.
DELETE FROM saga_logs;
DELETE FROM saga_instances;
DELETE FROM outbox_events;
