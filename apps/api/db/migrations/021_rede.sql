SET LOCAL lock_timeout = '5s';  -- first statement (runbook): ALTER TABLE teams must not queue behind a long transaction
-- Migration 021: the network model ("rede", spec 2026-12-07 §6.3–6.5). Idempotent.
--
-- * teams.ml_rede: whose rows go into the nightly training. New teams are in (default true); every team that exists
--   when this runs stays out (the owner's test teams) until the owner sets it by SQL. The UPDATE runs only when the
--   column is created, so running the file again never undoes that.
-- * ml_rede_rows: one training row per rep and version, sent by a coach's device (POST /api/v1/ml/rede/rows): the day
--   base, 31 general features and 3 health ones (sleep, recovery) as float4, NaN = missing. Health has its own column
--   so withdrawing health consent clears it (privacy.purge_health_data). The row goes with its time (ON DELETE
--   CASCADE), with its athlete, workout and team, and when the athlete's history moves to another team
--   (athlete_transfer). oos_* are written by the nightly training: the rep's out-of-sample correction and its largest
--   contributions ([[column, log contribution], ...]).
-- * ml_rede_models: one row per nightly training; the newest is active. model = {"columns", "categorical", "dump"}
--   (booster.dump_model()), conformal = {"global": x, "teams": {"<team_id>": x}}. Written only in system context
--   (aquastats_auth with the bypass, the nightly job); team requests read it, and the API hands each club only its
--   own factor or the global one (domain/rede.py).
-- Apply manually in production, with the owner's authorisation (docs/runbooks.md › Migrações).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'teams' AND column_name = 'ml_rede') THEN
    ALTER TABLE teams ADD COLUMN ml_rede boolean NOT NULL DEFAULT true;
    UPDATE teams SET ml_rede = false;
  END IF;
END$$;

CREATE TABLE IF NOT EXISTS ml_rede_rows (
  rep_id uuid NOT NULL REFERENCES time_logs(id) ON DELETE CASCADE,
  feature_version text NOT NULL,
  base_version text NOT NULL,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  athlete_id uuid NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  workout_id uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  rep_date date NOT NULL,
  base_mean real NOT NULL,
  base_lo real NOT NULL,
  base_hi real NOT NULL,
  features real[] NOT NULL,
  health real[],
  time_mid real NOT NULL,
  precision_cs smallint NOT NULL CHECK (precision_cs IN (1, 10, 100)),
  updated_at timestamptz NOT NULL DEFAULT now(),
  oos_correction real,
  oos_porque jsonb,
  oos_at timestamptz,
  PRIMARY KEY (rep_id, feature_version, base_version)
);
-- Corrections by team and date; the athlete and workout keys for the purge and the cascades.
CREATE INDEX IF NOT EXISTS ml_rede_rows_team_date_idx ON ml_rede_rows (team_id, rep_date);
CREATE INDEX IF NOT EXISTS ml_rede_rows_athlete_idx ON ml_rede_rows (athlete_id);
CREATE INDEX IF NOT EXISTS ml_rede_rows_workout_idx ON ml_rede_rows (workout_id);

CREATE TABLE IF NOT EXISTS ml_rede_models (
  id bigserial PRIMARY KEY,
  trained_at timestamptz NOT NULL DEFAULT now(),
  feature_version text NOT NULL,
  base_version text NOT NULL,
  n_rows int NOT NULL,
  model jsonb NOT NULL,
  conformal jsonb NOT NULL
);

-- ── RLS ──────────────────────────────────────────────────────────────────────
ALTER TABLE ml_rede_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE ml_rede_rows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ml_rede_rows_team ON ml_rede_rows;
CREATE POLICY ml_rede_rows_team ON ml_rede_rows  -- as prediction_ledger_team (018)
  USING (app_bypass_rls() OR (team_id = app_team_id() AND app_sees_athlete(athlete_id)))
  WITH CHECK (app_bypass_rls() OR (team_id = app_team_id() AND app_role() = 'coach' AND app_sees_athlete(athlete_id)));

ALTER TABLE ml_rede_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE ml_rede_models FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ml_rede_models_read ON ml_rede_models;
DROP POLICY IF EXISTS ml_rede_models_system ON ml_rede_models;
-- Permissive policies are OR'ed: any team request reads, only the system context writes.
CREATE POLICY ml_rede_models_read ON ml_rede_models FOR SELECT
  USING (app_bypass_rls() OR app_team_id() IS NOT NULL);
CREATE POLICY ml_rede_models_system ON ml_rede_models
  USING (app_bypass_rls())
  WITH CHECK (app_bypass_rls());

-- ── Grants ───────────────────────────────────────────────────────────────────
-- API: the coach's upsert; rows leave only through the cascades. The model is read, never written.
GRANT SELECT, INSERT, UPDATE ON ml_rede_rows TO aquastats_api;
GRANT SELECT ON ml_rede_models TO aquastats_api;
-- Auth role (system context): the health purge and the nightly oos_* (UPDATE), a history moving to another team
-- (DELETE), the nightly model (INSERT; only the 7 newest are kept, DELETE).
GRANT SELECT, UPDATE, DELETE ON ml_rede_rows TO aquastats_auth;
GRANT SELECT, INSERT, DELETE ON ml_rede_models TO aquastats_auth;
GRANT USAGE ON SEQUENCE ml_rede_models_id_seq TO aquastats_auth;
