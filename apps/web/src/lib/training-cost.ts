import { median } from "./coach-verdict";
import { SCM_TO_LCM } from "./indicators";
import { betweenRoundsCount, flattenInner, type FlatInner } from "./set";
import { seriesKey, type TrainingRep } from "./training-context";
import type { GymType, Intensity, Workout, WorkoutBlock } from "./types";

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

export type CostSource = "times" | "plan";
export type WorkoutCost = { ml: number; byGroup: Record<ZoneGroup, number>; extraMl: number; gymMl: number; metres: number; source: CostSource };
/** What the athlete usually does in this kind of rep: level time (s) and how many earlier reps it comes from. */
export type Usual = { levelS: number; n: number };
export type CostInput = { workout: Workout; reps: TrainingRep[]; usual: Map<string, Usual>; vL: number | null; share: number; gym: GymType | null };

const NOISE = 0.01;
const FULL_USUAL = 30;
const DENSITY_MIN_IF = 0.9;

/** d × IF², plus 3 × d × (1 − 1/IF) above threshold. */
const baseMl = (d: number, IF: number) => d * IF ** 2 + (IF > 1 ? 3 * d * (1 - 1 / IF) : 0);

/** Level C always: what is never read from times (warm-up, recovery, easy swims). */
const levelC = (blockType: WorkoutBlock["type"], intensity: Intensity) => blockType !== "main" || ZONE_GROUP[intensity] === "leve";

/** Relative intensity of one timed rep and the extra for swimming slower than usual (spec 6.5.2). */
function timedIF(row: TrainingRep, usual: Usual | undefined, vL: number | null): { IF: number; extra: number } {
  const d = row.distanceM;
  const t = row.timeS;
  const zone = ZONE_IF[row.intensity];
  const c = lcm(row);
  const levelA = vL != null && row.stroke === "free" && row.gear.length === 0;
  if (!usual) return { IF: levelA ? Math.max(d / (t * c) / vL, zone) : zone, extra: 0 };
  const w = Math.min(1, usual.n / FULL_USUAL);
  const IFu = levelA ? (w * (d / (usual.levelS * c))) / vL + (1 - w) * zone : zone;
  const dv = t / usual.levelS - 1;
  return {
    IF: dv < -NOISE ? (IFu * usual.levelS) / t : IFu,
    extra: dv > NOISE ? d * IFu ** 2 * ((t / usual.levelS) ** 2 - 1) : 0,
  };
}

/** Rest-to-swim density of a set: less rest costs more, 0.85–1.2. 1 when the rest isn't known. */
function densityFactor(block: WorkoutBlock | undefined, rows: TrainingRep[], IFs: number[]): number {
  if (rows.length < 2 || block?.noSendOff || rows.some((row) => row.restSeconds == null)) return 1;
  if (IFs.reduce((sum, IF) => sum + IF, 0) / IFs.length < DENSITY_MIN_IF) return 1;
  const swum = rows.reduce((sum, row) => sum + row.timeS, 0);
  const total = rows.reduce((sum, row) => sum + Math.max(row.restSeconds!, row.timeS), 0);
  return Math.min(1.2, Math.max(0.85, 1 + 0.5 * (swum / total - 0.6)));
}

/**
 * Cost of one workout in m-L (spec 6.5). Timed main-set reps are read from their times (level A with vL, else B);
 * the rest of the written plan from its zones (level C). What has no time is multiplied by `share` (the part of the workout the athlete swam).
 */
export function workoutCost(input: CostInput): WorkoutCost {
  const { workout, usual, vL, share } = input;
  const timed = input.reps.filter((row) => row.workoutId === workout.id && row.timeS > 0);
  const byGroup: Record<ZoneGroup, number> = { leve: 0, A2: 0, A3: 0, alta: 0 };
  let extraMl = 0;
  let metres = 0;
  const add = (intensity: Intensity, ml: number) => (byGroup[ZONE_GROUP[intensity]] += ml);
  // `share` only divides what has no time: a timed rep was swum.
  const planned = (item: FlatInner, part = share) => {
    if (item.parts?.length) for (const piece of item.parts) add(piece.intensity, baseMl(piece.distanceM, ZONE_IF[piece.intensity]) * part);
    else add(item.intensity, baseMl(item.distanceM, ZONE_IF[item.intensity]) * part);
  };

  const byItem = new Map<string, TrainingRep>();
  for (const row of timed) byItem.set(`${row.blockId}|${row.round}|${row.innerRep}`, row);
  const used = new Set<TrainingRep>();
  // A measured set (block, segment, round): its timed reps and the plan items nobody timed.
  const sets = new Map<string, { block: WorkoutBlock | undefined; rows: TrainingRep[]; untimed: FlatInner[] }>();
  const setOf = (block: WorkoutBlock | undefined, key: string) => {
    if (!sets.has(key)) sets.set(key, { block, rows: [], untimed: [] });
    return sets.get(key)!;
  };

  for (const block of workout.blocks) {
    for (let round = 1; round <= Math.max(1, block.rounds); round += 1) {
      const items = flattenInner(block, round);
      const timeOf = (item: FlatInner) => byItem.get(`${block.id}|${round}|${item.index + 1}`);
      const measured = new Set(items.filter((item) => !levelC(block.type, item.intensity) && timeOf(item)).map((item) => item.segmentIndex));
      for (const item of items) {
        metres += item.distanceM * share;
        const row = timeOf(item);
        if (row) used.add(row);
        if (levelC(block.type, item.intensity) || !measured.has(item.segmentIndex)) planned(item, row ? 1 : share);
        else if (row) setOf(block, `${block.id}|${item.segmentIndex}|${round}`).rows.push(row);
        else setOf(block, `${block.id}|${item.segmentIndex}|${round}`).untimed.push(item);
      }
    }
    const count = betweenRoundsCount(block.rounds, block.betweenRounds);
    if (block.betweenRounds && count) {
      metres += block.betweenRounds.distanceM * count * share;
      add("SUAVE", baseMl(block.betweenRounds.distanceM * count, ZONE_IF.SUAVE) * share);
    }
  }
  // Timed reps the plan no longer has (edited after, or swum extra) still count.
  for (const row of timed) {
    if (used.has(row)) continue;
    if (levelC(row.blockType, row.intensity)) add(row.intensity, baseMl(row.distanceM, ZONE_IF[row.intensity]));
    else setOf(workout.blocks.find((b) => b.id === row.blockId), `${row.blockId}|${row.segmentIndex}|${row.round}`).rows.push(row);
  }

  for (const { block, rows, untimed } of sets.values()) {
    const reads = rows.map((row) => timedIF(row, usual.get(row.log.id), vL));
    const IFs = reads.map((read) => read.IF);
    const factor = densityFactor(block, rows, IFs);
    rows.forEach((row, i) => {
      add(row.intensity, baseMl(row.distanceM, IFs[i]) * factor);
      extraMl += reads[i].extra * factor;
    });
    const fill = median(IFs);
    for (const item of untimed) add(item.intensity, baseMl(item.distanceM, fill) * factor);
  }

  const gymMl = input.gym ? GYM_ML[input.gym] : 0;
  const swimMl = Object.values(byGroup).reduce((sum, ml) => sum + ml, 0);
  // "times" only when a main-set rep was read from its time; timed warm-ups are still costed by zone.
  return { ml: swimMl + extraMl + gymMl, byGroup, extraMl, gymMl, metres, source: sets.size ? "times" : "plan" };
}
