SET LOCAL lock_timeout = '5s';  -- first statement (runbook): UPDATE athletes must not queue behind a long transaction
-- Migration 019: delete the stored session RPE. Idempotent.
--
-- The owner decided on 2026-11-22 to stop collecting session RPE (CR-10): the training dashboards no longer use it,
-- and GDPR storage limitation (art. 5.º, n.º 1, al. e)) means data with no purpose is not kept. The API stopped
-- writing it in the same release (domain/commands.py › _parse_wellness). This removes the "rpe" key from every
-- entry of athletes.extra->'wellness' and of profiles.extra->'wellness' (a swimmer's own entries,
-- update_swimmer_profile), keeping the order of the entries and every other key; rows without any RPE are not
-- touched. Apply manually in production, with the owner's authorisation (docs/runbooks.md › Migrações).

UPDATE athletes AS a
SET extra = jsonb_set(a.extra, '{wellness}', (
  SELECT jsonb_agg(CASE WHEN jsonb_typeof(e.value) = 'object' THEN e.value - 'rpe' ELSE e.value END ORDER BY e.ord)
  FROM jsonb_array_elements(a.extra -> 'wellness') WITH ORDINALITY AS e(value, ord)
))
WHERE jsonb_typeof(a.extra -> 'wellness') = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(a.extra -> 'wellness') AS w(value)
    WHERE jsonb_typeof(w.value) = 'object' AND w.value ? 'rpe'
  );

UPDATE profiles AS p
SET extra = jsonb_set(p.extra, '{wellness}', (
  SELECT jsonb_agg(CASE WHEN jsonb_typeof(e.value) = 'object' THEN e.value - 'rpe' ELSE e.value END ORDER BY e.ord)
  FROM jsonb_array_elements(p.extra -> 'wellness') WITH ORDINALITY AS e(value, ord)
))
WHERE jsonb_typeof(p.extra -> 'wellness') = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p.extra -> 'wellness') AS w(value)
    WHERE jsonb_typeof(w.value) = 'object' AND w.value ? 'rpe'
  );
