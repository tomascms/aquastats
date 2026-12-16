/**
 * "Fora do normal" for one athlete: each value against their own last 12 (mean ± 2 SD, with a floor on the SD so a
 * very regular athlete isn't flagged for noise). Only the side that is bad counts: less sleep, more cost.
 */
export type Band = { lo: number; hi: number; mid: number };

const LAST = 12;
const MIN_VALUES = 4;
const CHECKED = 3;

export function normalBand(previous: number[], minSd: number): Band | null {
  const values = previous.slice(-LAST);
  if (values.length < MIN_VALUES) return null;
  const mid = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sd = Math.max(Math.sqrt(values.reduce((sum, value) => sum + (value - mid) ** 2, 0) / values.length), minSd);
  return { lo: mid - 2 * sd, hi: mid + 2 * sd, mid };
}

export type MetricKey = "sleep" | "recovery" | "cost" | "slowReps";

export const METRICS: { key: MetricKey; bad: -1 | 1; minSd: number }[] = [
  { key: "sleep", bad: -1, minSd: 0.45 },
  { key: "recovery", bad: -1, minSd: 0.6 },
  { key: "cost", bad: 1, minSd: 250 },
  { key: "slowReps", bad: 1, minSd: 15 },
];

export type MetricPoint = { date: string; workoutId: string | null; value: number | null };
export type Flag = { metric: MetricKey; date: string; workoutId: string | null; value: number; band: Band };

/** Series oldest first. Checks the last 3 points with a value, each against the band of the values before it. */
export function outsideNormal(series: Record<MetricKey, MetricPoint[]>): Flag[] {
  const flags: Flag[] = [];
  for (const { key, bad, minSd } of METRICS) {
    const known = series[key].filter((point): point is MetricPoint & { value: number } => point.value != null);
    for (let i = Math.max(0, known.length - CHECKED); i < known.length; i += 1) {
      const band = normalBand(known.slice(0, i).map((point) => point.value), minSd);
      const { date, workoutId, value } = known[i];
      if (band && (bad < 0 ? value < band.lo : value > band.hi)) flags.push({ metric: key, date, workoutId, value, band });
    }
  }
  return flags;
}

/** Metrics whose last value, not older than `from`, has enough values before it to be read against a normal. */
export function judgedMetrics(series: Record<MetricKey, MetricPoint[]>, from: string): MetricKey[] {
  return METRICS.map(({ key }) => key).filter((key) => {
    const known = series[key].filter((point) => point.value != null);
    return known.length > MIN_VALUES && known[known.length - 1].date >= from;
  });
}
