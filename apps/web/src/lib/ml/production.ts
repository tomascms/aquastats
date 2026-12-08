import { habitualLevel } from "../habitual";
import { annotateTrainingReps, isPlausibleRep, type TrainingRep } from "../training-context";
import { groupKey } from "../training-prediction";
import { flattenInner, needsClockTime } from "../set";
import { hasClockTime } from "../swim-time";
import type { Athlete, Stroke, TimeLog, Workout } from "../types";
import { dayNumber, entryLoad, isPlanned, plannedSets, setIdOf, type AthleteInfo, type Prediction, type RaceResult, type TeamData } from "./backtest";
import type { TeamForecast } from "./forecaster";
import { runV1Pipeline } from "./pipeline";
import { precisionWeight } from "./precision";
import type { AthleteFilter } from "./state-model";
import { type Suspect } from "./quality";
import { DEFAULT_OPTIONS, type ForecastTerms } from "./state-model";
import { V1_OPTIONS } from "./v1";
import { plannedRest, V3_LAMBDA, V3_R } from "./v3";

/*
 * What the app runs around the one model (rede/predict.ts): the team as the model sees it, the fallbacks when the base
 * has nothing for a rep, v3's package 1 under the base (rede/base.ts), and which set to time.
 */

export { MODELS, type ModelId } from "./models";
import type { ModelId } from "./models";

export type Factor = { key: "new" | "form" | "return" | "day" | "set"; pct: number };

/** Where an estimate came from: the model, or a simpler fallback when the model has nothing finite for that rep. */
export type EstimateSource = "estado" | "mediana" | "último valor";

export type AppPrediction = Prediction & {
  model: ModelId;
  source?: EstimateSource;
  /** The 2–3 things that move this estimate most, largest first. */
  factors: Factor[];
  /** A kind of rep the athlete has never swum (timed): the estimate comes from teammates and physiology. */
  newKind: boolean;
};

const PLAN_PREFIX = "plan:";
export const planLogId = (workoutId: string, blockId: string, athleteId: string, repNumber: number) => `${PLAN_PREFIX}${workoutId}:${blockId}:${athleteId}:${repNumber}`;
export const isPlanLogId = (id: string) => id.startsWith(PLAN_PREFIX);

const STROKES: Stroke[] = ["free", "back", "breast", "fly", "im"];

/** Placeholder logs for the reps of `workout` that still have no time (only reps that take a time). */
function plannedLogs(workout: Workout, athleteId: string, timeLogs: TimeLog[]): TimeLog[] {
  const done = new Set(
    timeLogs
      .filter((log) => log.workoutId === workout.id && log.athleteId === athleteId && (log.skipped || hasClockTime(log.mm, log.ss, log.cc)))
      .map((log) => `${log.blockId}:${log.repNumber}`),
  );
  const out: TimeLog[] = [];
  for (const block of workout.blocks) {
    if (block.type !== "main") continue;
    const rounds = Math.max(1, block.rounds || 1);
    const innerN = flattenInner(block).length;
    for (let round = 1; round <= rounds; round += 1) {
      for (const inner of flattenInner(block, round)) {
        if (!needsClockTime(inner.intensity, block.type) || inner.stroke === "sub" || inner.stroke === "drill") continue;
        const repNumber = (round - 1) * innerN + inner.index + 1;
        if (done.has(`${block.id}:${repNumber}`)) continue;
        out.push({
          id: planLogId(workout.id, block.id, athleteId, repNumber),
          workoutId: workout.id,
          blockId: block.id,
          athleteId,
          repNumber,
          // Placeholder only so the rep is annotated; its time is replaced by NaN right after.
          mm: 1,
          ss: 0,
          cc: 0,
          splits: [],
          stroke: STROKES.includes(inner.stroke as Stroke) ? (inner.stroke as Stroke) : "free",
          pending: false,
          recordedAt: "",
        });
      }
    }
  }
  return out;
}

export type AppTeam = { team: TeamData; planned: TrainingRep[] };

/**
 * The team as the models see it: every athlete's annotated reps (the models learn from the whole
 * team) plus, for `plan`, the reps still to be swum, as planned rows (time NaN).
 */
export function appTeam(athletes: Athlete[], workouts: Workout[], timeLogs: TimeLog[], plan: Workout[] = [], races: RaceResult[] = []): AppTeam {
  const rows = new Map<string, TrainingRep[]>();
  const infos = new Map<string, AthleteInfo>();
  const load = new Map<string, ReturnType<typeof entryLoad>>();
  const planned: TrainingRep[] = [];
  let first = Number.POSITIVE_INFINITY;
  for (const athlete of athletes) {
    if (athlete.active === false) continue;
    const stubs = plan.filter((workout) => workout.athleteIds.includes(athlete.id)).flatMap((workout) => plannedLogs(workout, athlete.id, timeLogs));
    const list = annotateTrainingReps(workouts, stubs.length ? [...timeLogs, ...stubs] : timeLogs, athlete.id, athlete.wellness ?? [], athlete.groupName ?? "").map((row) =>
      isPlanLogId(row.log.id) ? { ...row, timeS: Number.NaN } : row,
    );
    infos.set(athlete.id, { id: athlete.id, group: athlete.groupName ?? "", wellness: athlete.wellness ?? [], dateOfBirth: athlete.dateOfBirth, gender: athlete.gender ?? "", primaryStroke: athlete.primaryStroke });
    load.set(athlete.id, entryLoad(workouts, athlete.id));
    if (!list.length) continue;
    rows.set(athlete.id, list);
    planned.push(...list.filter(isPlanned));
    const firstObserved = list.find((row) => !isPlanned(row));
    if (firstObserved) first = Math.min(first, dayNumber(firstObserved.date));
  }
  // Races only from the athlete's first timed rep on: the model was validated with races inside the training data (E3);
  // older personal bests would start the athlete's state from a race long before any training (not validated).
  const byAthlete = new Map<string, RaceResult[]>();
  for (const race of [...races].sort((a, b) => a.date.localeCompare(b.date))) {
    const firstTimed = rows.get(race.athleteId)?.find((row) => !isPlanned(row));
    if (!firstTimed || race.date < firstTimed.date) continue;
    byAthlete.set(race.athleteId, [...(byAthlete.get(race.athleteId) ?? []), race]);
  }
  return { team: { rows, athletes: infos, load, anchorDay: Number.isFinite(first) ? first - 1 : 0, planned: plannedSets(workouts), races: byAthlete }, planned };
}

/* ---------- Fallbacks ---------- */

const finite = (prediction: Prediction | undefined) =>
  prediction != null && [prediction.mean, prediction.lo ?? prediction.mean, prediction.hi ?? prediction.mean].every((value) => Number.isFinite(value) && value > 0);

/**
 * Never NaN, never an exception reaching the screen: the model → the athlete's habitual (weighted median, no interval:
 * "vs previsto" shows "—") → the last time of the same kind of rep → no estimate. Each estimate says where it came from.
 */
export function withFallbacks(team: TeamData, primary: Map<string, AppPrediction>, only: (row: TrainingRep) => boolean = () => true): Map<string, AppPrediction> {
  const out = new Map<string, AppPrediction>();
  for (const rows of team.rows.values()) {
    const missing = rows.filter((row) => only(row) && (isPlausibleRep(row) || isPlanned(row)) && !finite(primary.get(row.log.id)));
    for (const row of rows) if (finite(primary.get(row.log.id))) out.set(row.log.id, { ...primary.get(row.log.id)!, source: "estado" });
    for (const row of missing) {
      const usual = habitualLevel(rows, row);
      if (usual) {
        out.set(row.log.id, { mean: usual.levelS, model: "rede", source: "mediana", factors: [], newKind: false, confidence: "baixa" });
        continue;
      }
      const last = rows.filter((other) => other.date < row.date && !isPlanned(other) && isPlausibleRep(other) && groupKey(other) === groupKey(row)).at(-1);
      if (last) out.set(row.log.id, { mean: last.timeS, model: "rede", source: "último valor", factors: [], newKind: false, confidence: "baixa" });
    }
  }
  return out;
}

type Sums = { sxx: number; sxz: number };
/** `w`: the rep's weight in β's sums, by the precision of its written time (1 when exact). */
type P1Item = { row: TrainingRep; p: Prediction; terms: ForecastTerms; D: number; w: number };
const meanOf = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Each day's sums over the days strictly before it (`before` in v3.ts). */
function sumsBefore(daily: Map<number, Sums>): Map<number, Sums> {
  const out = new Map<number, Sums>();
  let acc: Sums = { sxx: 0, sxz: 0 };
  for (const day of [...daily.keys()].sort((a, b) => a - b)) {
    out.set(day, acc);
    acc = { sxx: acc.sxx + daily.get(day)!.sxx, sxz: acc.sxz + daily.get(day)!.sxz };
  }
  return out;
}

/**
 * v3.0 for the reps `want` picks (planned ones, or swum ones too: a past rep's own time never feeds its own day, the sums
 * are `sumsBefore`): `package1` of v3.ts (frozen) with the same arithmetic in the same order, but
 * athlete by athlete, keeping only β's sums and the sets that hold a rep to predict. Running `package1` itself copies
 * the whole history (+365 MB of heap on a 32-athlete team). A rep still to be swum has no time (NaN): it gets a
 * plausible placeholder, never read for its own day (only earlier days teach β and the pace). production.test.ts
 * checks it against the confirmed V3.
 */
export function package1For(team: TeamData, raw: Map<string, TeamForecast>, calibrated: Map<string, Prediction>, want: (row: TrainingRep) => boolean): Map<string, Prediction> {
  const out = new Map<string, Prediction>();
  const athleteDaily = new Map<string, Map<number, Sums>>();
  const teamDaily = new Map<number, Sums>();
  const add = (daily: Map<number, Sums>, day: number, xx: number, xz: number) => {
    const s = daily.get(day) ?? { sxx: 0, sxz: 0 };
    daily.set(day, { sxx: s.sxx + xx, sxz: s.sxz + xz });
  };
  const toPredict: P1Item[][] = [];
  for (const list of team.rows.values()) {
    const rows = list.map((row) => (isPlanned(row) ? { ...row, timeS: row.distanceM } : row));
    const rest = plannedRest(rows);
    const sets = new Map<string, P1Item[]>();
    rows.forEach((row, i) => {
      const p = calibrated.get(row.log.id);
      if (p && want(list[i])) out.set(row.log.id, p);
      const forecast = raw.get(row.log.id);
      if (!p || !forecast || !isPlausibleRep(row)) return;
      const r = rest.get(row.log.id);
      // s² = the base's own predictive log-variance for this rep: no new constant.
      const item = { row, p, terms: forecast.terms, D: r == null ? NaN : (row.log.repNumber - 1) * Math.max(0, 1 - r / V3_R), w: precisionWeight(row, forecast.logSd ** 2) };
      const set = sets.get(setIdOf(row));
      if (set) set.push(item);
      else sets.set(setIdOf(row), [item]);
    });
    for (const set of sets.values()) {
      const { row } = set[0];
      const day = dayNumber(row.date);
      const own = athleteDaily.get(row.log.athleteId) ?? new Map<number, Sums>();
      athleteDaily.set(row.log.athleteId, own);
      add(own, day, 0, 0);
      add(teamDaily, day, 0, 0);
      if (set.some((item) => out.has(item.row.log.id))) toPredict.push(set);
      const fit = set.filter((item) => Number.isFinite(item.D));
      if (!fit.length) continue;
      const z = fit.map((item) => Math.log(item.row.timeS / item.p.mean) + item.terms.set);
      const dBar = meanOf(fit.map((item) => item.D));
      const zBar = meanOf(z);
      fit.forEach((item, i) => {
        const x = item.D - dBar;
        const y = z[i] - zBar;
        add(own, day, item.w * x * x, item.w * x * y);
        add(teamDaily, day, item.w * x * x, item.w * x * y);
      });
    }
  }
  const teamBefore = sumsBefore(teamDaily);
  const athleteBefore = new Map<string, Map<number, Sums>>();
  for (const set of toPredict) {
    const { row } = set[0];
    const day = dayNumber(row.date);
    const pool = teamBefore.get(day)!;
    const ok = set.filter((item) => Number.isFinite(item.D));
    if (!(pool.sxx > 0) || !ok.length) continue;
    if (!athleteBefore.has(row.log.athleteId)) athleteBefore.set(row.log.athleteId, sumsBefore(athleteDaily.get(row.log.athleteId)!));
    const own = athleteBefore.get(row.log.athleteId)!.get(day)!;
    const beta = (own.sxz + V3_LAMBDA * (pool.sxz / pool.sxx)) / (own.sxx + V3_LAMBDA);
    const dBar = meanOf(ok.map((item) => item.D));
    const setBar = meanOf(ok.map((item) => item.terms.set));
    for (const { row: rep, p, terms, D } of ok) {
      if (!out.has(rep.log.id)) continue;
      const corr = beta * (D - dBar) - (terms.set - setBar);
      const e = Math.exp(corr);
      const scale = (value: number | undefined) => (value == null ? value : value * e);
      out.set(rep.log.id, { ...p, mean: p.mean * e, sd: scale(p.sd), lo: scale(p.lo), hi: scale(p.hi), terms: { ...terms, set: terms.set + corr } });
    }
  }
  return out;
}

/* ---------- Data quality and honesty about what the model knows ---------- */

export function suspectTimes(team: TeamData): Map<string, Suspect> {
  return runV1Pipeline(team).suspects;
}

export type LearningStatus = {
  /** Weeks between the athlete's first and latest timed rep. */
  weeks: number;
  reps: number;
  /** Under ~8 weeks of timed reps the estimates are still settling (backtest error curve, docs/ml/README.md). */
  learning: boolean;
};

/** Backtest: error ~1.9 % in weeks 2–3, ~1.55 % in weeks 8–15, ~1.25 % after 4 months. */
export const WEEKS_TO_SETTLE = 8;

export function learningStatus(rows: TrainingRep[]): LearningStatus {
  const timed = rows.filter((row) => !isPlanned(row) && isPlausibleRep(row));
  if (!timed.length) return { weeks: 0, reps: 0, learning: true };
  const weeks = (dayNumber(timed[timed.length - 1].date) - dayNumber(timed[0].date)) / 7;
  return { weeks, reps: timed.length, learning: weeks < WEEKS_TO_SETTLE || timed.length < 60 };
}

/* ---------- Active learning: which set to time ---------- */

export type TimingSuggestion = {
  athleteId: string;
  workoutId: string;
  blockId: string;
  /** Planned reps of that set for that athlete. */
  reps: number;
  /** Typical relative uncertainty (±%, one SD) the model has for this set before timing it. */
  uncertaintyPct: number;
  /** A kind of set the athlete has never been timed in. */
  newKind: boolean;
  score: number;
};

/** Where timing helps the model most: what it does not know yet (state variance, not rep-to-rep noise), times how many reps. */
export function setScore(forecasts: { logSd: number; newFactors: number }[], noiseSd: number): number {
  return forecasts.reduce((sum, item) => sum + Math.max(0, item.logSd ** 2 - noiseSd ** 2) + (item.newFactors > 0 ? noiseSd ** 2 : 0), 0);
}

export const setOf = (row: TrainingRep) => `${row.log.athleteId}|${row.workoutId}|${row.blockId}|${row.segmentIndex}|${row.round}`;

/** Ranks the planned sets of a session by how much timing them would teach the model. */
export function timingSuggestions(team: TeamData, planned: TrainingRep[]): TimingSuggestion[] {
  const { raw } = runV1Pipeline(team);
  const sets = new Map<string, TrainingRep[]>();
  for (const row of planned) sets.set(setOf(row), [...(sets.get(setOf(row)) ?? []), row]);
  const noise = V1_OPTIONS.repSdRel;
  const out: TimingSuggestion[] = [];
  for (const rows of sets.values()) {
    const forecasts = rows.map((row) => raw.get(row.log.id)).filter((item): item is TeamForecast => Boolean(item));
    if (!forecasts.length) continue;
    out.push({
      athleteId: rows[0].log.athleteId,
      workoutId: rows[0].workoutId,
      blockId: rows[0].blockId,
      reps: rows.length,
      uncertaintyPct: (forecasts.reduce((sum, item) => sum + item.logSd, 0) / forecasts.length) * 100,
      newKind: forecasts.some((item) => item.newFactors > 0),
      score: setScore(forecasts, noise),
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Selection policy for the backtest: learn only from the set with the highest score per session. */
export function uncertaintyPolicy(filter: AthleteFilter, today: TrainingRep[], prior: (j: number) => [number, number]): Set<string> {
  const bySession = new Map<string, Map<string, TrainingRep[]>>();
  for (const row of today) {
    const session = bySession.get(row.workoutId) ?? new Map<string, TrainingRep[]>();
    session.set(setOf(row), [...(session.get(setOf(row)) ?? []), row]);
    bySession.set(row.workoutId, session);
  }
  const chosen = new Set<string>();
  for (const sets of bySession.values()) {
    let best: TrainingRep[] | null = null;
    let bestScore = -1;
    for (const rows of sets.values()) {
      const probe = filter.clone();
      const score = setScore(rows.map((row) => probe.forecast(row, prior)), DEFAULT_OPTIONS.repSdRel);
      if (score > bestScore) {
        bestScore = score;
        best = rows;
      }
    }
    for (const row of best ?? []) chosen.add(row.log.id);
  }
  return chosen;
}
