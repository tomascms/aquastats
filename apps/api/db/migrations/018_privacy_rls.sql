-- Migration 018: privacy (T20) and RLS hardening (T21). Idempotent. Apply BEFORE the API deploy that reads the
-- new columns (docs/runbooks.md › Migrações).

-- ── Section 1 — GDPR (T20) ───────────────────────────────────────────────────
-- * users.health_consent_version / health_consent_at: from 13, an athlete with an account authorises their own
--   health data (sleep, RPE, recovery, heart rate) separately from the terms. Withdrawing clears both and
--   deletes that data (domain/privacy.py › set_health_consent).
-- * athletes.retention_notice_at: an athlete without an account inactive for 3 years is deleted 30 days after
--   the team owner is warned (privacy.run_retention).
-- * audit_logs: the API role no longer deletes audit rows (only account deletion, on aquastats_auth, does). The
--   retention job clears IP addresses older than 30 days, hence UPDATE on that one column for aquastats_auth.

ALTER TABLE users ADD COLUMN IF NOT EXISTS health_consent_version text,
  ADD COLUMN IF NOT EXISTS health_consent_at timestamptz;
ALTER TABLE athletes ADD COLUMN IF NOT EXISTS retention_notice_at timestamptz;

REVOKE DELETE ON audit_logs FROM aquastats_api;
GRANT UPDATE (ip_address) ON audit_logs TO aquastats_auth;

-- ── Section 2 — RLS (T21) ────────────────────────────────────────────────────
-- Defence in depth for the API role (aquastats_api). The auth role writes memberships and accounts through the
-- bypass (migration 012), so none of this touches signup, join or account deletion.
-- * team_members: a swimmer could set their own status to 'coach'. Writes now stay in the request's team, and only
--   a coach may write a status other than 'swimmer'.
-- * prediction_ledger: only a coach records predictions (POST /predictions is require_coach).
-- * users: every account write goes through aquastats_auth (auth_routes, coach_request_routes); the API role only
--   reads users, so it loses UPDATE (a swimmer could otherwise set their own role).

DROP POLICY IF EXISTS team_members_team ON team_members;
CREATE POLICY team_members_team ON team_members
  USING (app_bypass_rls() OR team_id = app_team_id() OR user_id = app_user_id())
  WITH CHECK (app_bypass_rls() OR (team_id = app_team_id() AND (app_role() = 'coach' OR status = 'swimmer')));

DROP POLICY IF EXISTS prediction_ledger_team ON prediction_ledger;
CREATE POLICY prediction_ledger_team ON prediction_ledger
  USING (app_bypass_rls() OR (team_id = app_team_id() AND app_sees_athlete(athlete_id)))  -- as in 011
  WITH CHECK (app_bypass_rls() OR (team_id = app_team_id() AND app_role() = 'coach' AND app_sees_athlete(athlete_id)));

REVOKE UPDATE ON users FROM aquastats_api;

-- ── Section 3 — Indexes (T21) ────────────────────────────────────────────────
-- Foreign keys looked up on every account deletion, export and athlete page. Plain CREATE INDEX (not
-- CONCURRENTLY): migrations run in one transaction and these tables are small. time_logs_workout_idx duplicates
-- the prefix of the unique (workout_id, block_id, athlete_id, rep_number) index.
CREATE INDEX IF NOT EXISTS athletes_user_idx ON athletes (user_id);
CREATE INDEX IF NOT EXISTS audit_logs_user_idx ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS meet_entries_athlete_idx ON meet_entries (athlete_id);
CREATE INDEX IF NOT EXISTS goals_athlete_idx ON goals (athlete_id);
DROP INDEX IF EXISTS time_logs_workout_idx;
