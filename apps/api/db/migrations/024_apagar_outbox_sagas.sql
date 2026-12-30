SET LOCAL lock_timeout = '5s';  -- first statement (runbook)
-- Migration 024 (audit 2026-12, F3): drops outbox_events, saga_instances and saga_logs. Idempotent.
--
-- Nothing writes or reads them since the API of PR #99, and migration 022 emptied them after that deploy. Dropping a
-- table also drops its RLS policies, indexes and grants. No CASCADE: if anything still depended on them, this fails
-- and changes nothing.
--
-- Apply AFTER migration 022, with the API of PR #99 or later live: an older API still inserts into them at every
-- sign-up, new workout and choice of role, and would fail without them. Going back to such an API means recreating
-- the three tables first (apps/api/db/schema.sql, then the grants and policies of migrations 002 and 011).
DROP TABLE IF EXISTS saga_logs;
DROP TABLE IF EXISTS saga_instances;
DROP TABLE IF EXISTS outbox_events;
