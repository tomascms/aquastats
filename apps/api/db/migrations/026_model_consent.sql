SET LOCAL lock_timeout = '5s';  -- first statement (runbook)
-- Migration 026 (owner, 2026-12-31): the prediction model learns from every team. Idempotent.
--
-- One model is trained on the data of all teams, so each person decides about theirs:
-- * users.model_health_at / model_health_version: from 13, the athlete's own permission for their sleep, gym and
--   recovery to train it (GDPR art. 9(2)(a)). Separate from the consent to keep that data (health_consent_at), which it
--   needs; NULL = not given.
-- * parental_consents.model_health: the guardian's answer to the same question, under 13.
-- * users.model_out_at: the athlete objected (art. 21) to their times and training in the model; NULL = they are in.
-- Read every night by the training (domain/rede_train.load), so a change counts from the next one.
-- Apply BEFORE the deploy of the API that reads them (the usual order): its account queries name these columns.
ALTER TABLE users ADD COLUMN IF NOT EXISTS model_health_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS model_health_version text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS model_out_at timestamptz;
ALTER TABLE parental_consents ADD COLUMN IF NOT EXISTS model_health boolean NOT NULL DEFAULT false;
