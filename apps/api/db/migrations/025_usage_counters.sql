SET LOCAL lock_timeout = '5s';  -- first statement (runbook)
-- Migration 025 (audit 2026-12, A-06): shared counters for what the free plans ration. Idempotent.
--
-- One row per window (a day or a minute, UTC), kind and scope: emails sent today, AI readings of a team today, file
-- imports of one person this minute (core/usage.py). The API runs on many Vercel instances, so a count in memory
-- would be one count per instance. Scopes hold ids or a hash of an address, never the address; the daily retention
-- deletes rows after 2 days (privacy._technical_cleanup).
-- System context only (aquastats_auth): a team's request can neither read the counters nor reset its own.
-- Apply BEFORE the deploy of the API that counts (the usual order). An API without it is unaffected; the new API
-- without the table lets everything through and logs a warning, but its daily retention would fail.
CREATE TABLE IF NOT EXISTS usage_counters (
  window_start timestamp NOT NULL,
  kind text NOT NULL,
  scope text NOT NULL,
  n int NOT NULL,
  PRIMARY KEY (window_start, kind, scope)
);

ALTER TABLE usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_counters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS usage_counters_system ON usage_counters;
CREATE POLICY usage_counters_system ON usage_counters
  USING (app_bypass_rls())
  WITH CHECK (app_bypass_rls());

GRANT SELECT, INSERT, UPDATE, DELETE ON usage_counters TO aquastats_auth;
