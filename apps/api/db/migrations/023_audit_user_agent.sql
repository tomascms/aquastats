SET LOCAL lock_timeout = '5s';  -- first statement (runbook)
-- Migration 023 (audit 2026-12, A-17): the browser (user agent) in the audit log is kept 30 days, like the IP address.
-- Idempotent.
--
-- The daily retention (privacy._technical_cleanup, as aquastats_auth) clears the IP address of audit rows older than
-- 30 days; the browser stayed for as long as the account. It now clears both, which needs this column grant.
-- Apply BEFORE the deploy of the API that clears it (the usual order): without the grant the daily job fails.
GRANT UPDATE (user_agent) ON audit_logs TO aquastats_auth;
-- What is already older than 30 days.
UPDATE audit_logs SET user_agent = NULL WHERE created_at < now() - interval '30 days' AND user_agent IS NOT NULL;
