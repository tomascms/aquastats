import { SCM_TO_LCM } from "./indicators";
import { seriesKey, type TrainingRep } from "./training-context";
import type { GymType, Intensity } from "./types";

/**
 * Training cost (spec 6.5). Internal unit: threshold metres (m-L) — one metre at the athlete's own threshold speed
 * (vL) is 1 m-L. Never shown: the screen shows points, 1 point = 500 m-L. Bump COST_VERSION with every change to
 * the formula, since a new formula changes the past.
 */
export const COST_VERSION = 1;
export const POINT_ML = 500;

export type ZoneGroup = "leve" | "A2" | "A3" | "alta";

/** Relative intensity (speed / vL) of a zone, for what has no time (level C). */
export const ZONE_IF: Record<Intensity, number> = {
  SUAVE: 0.8,
  A1: 0.87,
  A2: 0.935,
  A3: 0.975,
  PROG: 0.975,
  PA: 1.04,
  MAX: 1.08,
  P50: 1.08,
  P100: 1.08,
  P200: 1.04,
  P400: 1.0,
};

export const ZONE_GROUP: Record<Intensity, ZoneGroup> = {
  SUAVE: "leve",
  A1: "leve",
  A2: "A2",
  A3: "A3",
  PROG: "A3",
  PA: "alta",
  MAX: "alta",
  P50: "alta",
  P100: "alta",
  P200: "alta",
  P400: "alta",
};

export const GYM_ML: Record<GymType, number> = { strength: 150, explosive: 100, mobility: 50 };

export const COST_LEVELS = ["leve", "moderado", "exigente", "muito exigente", "máximo"] as const;

export const costPoints = (ml: number) => ml / POINT_ML;

/** 0–2 leve … 8–10 máximo; a workout above 10 stays "máximo". */
export function costLevel(points: number): 0 | 1 | 2 | 3 | 4 {
  return Math.min(4, Math.max(0, Math.floor(points / 2))) as 0 | 1 | 2 | 3 | 4;
}

/** Hidden until the 0–10 scale is calibrated with the coach (spec 6.5.5). Build-time, off by default. */
export const COST_VISIBLE = process.env.NEXT_PUBLIC_TRAINING_COST === "1";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 42;
const HALF_LIFE_DAYS = 28;
const MIN_REPS = 12;
const MIN_WORKOUTS = 3;
const LONG_SET_S = 600;
const LONG_SET_REST = 0.1;

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;
const lcm = (row: TrainingRep) => (row.course === "scm" ? SCM_TO_LCM : 1);
const plainFree = (row: TrainingRep) => row.blockType === "main" && row.stroke === "free" && row.gear.length === 0;

function weightedMedian(items: { value: number; weight: number }[]): number {
  const sorted = [...items].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((sum, item) => sum + item.weight, 0) / 2;
  let seen = 0;
  for (const item of sorted) {
    seen += item.weight;
    if (seen >= half) return item.value;
  }
  return sorted[sorted.length - 1].value;
}

/**
 * Threshold speed in m/s (long-course equivalent), from training only and only before `date`: the weighted median
 * (half-life 28 days) of A3 reps of free without gear, d ≥ 100 m, in the last 6 weeks (≥ 12 reps in ≥ 3 workouts),
 * divided by 0.975. A long set (≥ 10 min swum, rest ≤ 10 %) can only raise it. Not enough data → null (level C).
 */
export function thresholdSpeed(history: TrainingRep[], date: string): number | null {
  const window = history.filter((row) => row.date < date && days(row.date, date) <= WINDOW_DAYS && plainFree(row) && row.timeS > 0);
  const a3 = window.filter((row) => row.intensity === "A3" && row.distanceM >= 100);
  if (a3.length < MIN_REPS || new Set(a3.map((row) => row.workoutId)).size < MIN_WORKOUTS) return null;
  const median = weightedMedian(a3.map((row) => ({ value: row.distanceM / (row.timeS * lcm(row)), weight: 0.5 ** (days(row.date, date) / HALF_LIFE_DAYS) })));
  let vL = median / ZONE_IF.A3;

  const sets = new Map<string, TrainingRep[]>();
  for (const row of window) {
    const key = seriesKey(row.workoutId, row.blockId, row.segmentIndex);
    sets.set(key, [...(sets.get(key) ?? []), row]);
  }
  for (const rows of sets.values()) {
    const swum = rows.reduce((sum, row) => sum + row.timeS, 0);
    if (swum < LONG_SET_S) continue;
    // One long swim has no rest; several reps need the send-off on every one of them to know the rest.
    if (rows.length > 1 && rows.some((row) => row.restSeconds == null)) continue;
    const rest = rows.length > 1 ? rows.reduce((sum, row) => sum + Math.max(row.restSeconds!, row.timeS) - row.timeS, 0) : 0;
    if (rest > LONG_SET_REST * swum) continue;
    const metres = rows.reduce((sum, row) => sum + row.distanceM, 0);
    vL = Math.max(vL, metres / (swum * lcm(rows[0])));
  }
  return vL;
}
