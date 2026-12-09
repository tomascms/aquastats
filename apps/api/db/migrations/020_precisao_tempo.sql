SET LOCAL lock_timeout = '5s';  -- first statement (runbook): the ALTER must not queue behind a long transaction
-- Migration 020: how precisely each training time was written. Idempotent.
--
-- time_logs.precision_cs is the resolution the coach typed, in centiseconds: 100 whole seconds ("31"), 10 tenths
-- ("31.4"), 1 hundredths ("31.42"). The network model needs it because a time typed in whole seconds carries up to
-- 0.5 s of rounding noise. Existing rows are filled from cc, only where a time exists (not mm = ss = cc = 0):
-- cc = 0 -> 100, cc a multiple of 10 -> 10, otherwise 1. Rows without a time keep the default 1.
-- The ALTER is a no-op when the column exists; migrations run once (schema_migrations), so the UPDATE runs once.
-- Apply manually in production, with the owner's authorisation (docs/runbooks.md › Migrações).

ALTER TABLE time_logs
  ADD COLUMN IF NOT EXISTS precision_cs smallint NOT NULL DEFAULT 1 CHECK (precision_cs IN (1, 10, 100));

UPDATE time_logs
SET precision_cs = CASE WHEN cc = 0 THEN 100 WHEN cc % 10 = 0 THEN 10 ELSE 1 END
WHERE NOT (mm = 0 AND ss = 0 AND cc = 0)
  AND precision_cs = 1
  AND cc % 10 = 0;
