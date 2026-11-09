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
-- * oauth_states: expired rows are cleaned by the retention job.

ALTER TABLE users ADD COLUMN IF NOT EXISTS health_consent_version text,
  ADD COLUMN IF NOT EXISTS health_consent_at timestamptz;
ALTER TABLE athletes ADD COLUMN IF NOT EXISTS retention_notice_at timestamptz;

REVOKE DELETE ON audit_logs FROM aquastats_api;
GRANT UPDATE (ip_address) ON audit_logs TO aquastats_auth;
GRANT SELECT, DELETE ON oauth_states TO aquastats_auth;

-- ── Section 2 — RLS (T21) ────────────────────────────────────────────────────
