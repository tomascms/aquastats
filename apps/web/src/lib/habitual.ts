import { isPlausibleRep, type TrainingRep } from "./training-context";
import type { Usual } from "./training-cost";
import { groupKey } from "./training-prediction";

// The athlete's usual level (training-prediction levelFor, frozen there and not exported), computed the same way:
// weighted median of every earlier rep of the same kind, half-life 28 days, at least 2 reps.
const LEVEL_HALF_LIFE_DAYS = 28;
const MIN_LEVEL_REFS = 2;
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T12:00:00Z`) / 86_400_000);

/** `byTime`: the reps of one kind sorted by time. */
export function levelAt(byTime: TrainingRep[], date: string): Usual | null {
  const earlier = byTime.filter((row) => row.date < date);
  if (earlier.length < MIN_LEVEL_REFS) return null;
  const today = dayNumber(date);
  const weights = earlier.map((row) => Math.pow(0.5, (today - dayNumber(row.date)) / LEVEL_HALF_LIFE_DAYS));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let acc = 0;
  const i = weights.findIndex((w) => (acc += w) >= total / 2);
  return { levelS: earlier[i < 0 ? earlier.length - 1 : i].timeS, n: earlier.length };
}

/** The usual level of `row` among the athlete's `rows`: their earlier plausible reps of the same kind. */
export function habitualLevel(rows: TrainingRep[], row: TrainingRep): Usual | null {
  const kind = groupKey(row);
  const same = rows.filter((other) => isPlausibleRep(other) && groupKey(other) === kind);
  return levelAt(same.sort((a, b) => a.timeS - b.timeS), row.date);
}
