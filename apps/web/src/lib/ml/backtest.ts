import { workoutBands } from "../season";
import { annotateTrainingReps, isPlausibleRep, type TrainingRep } from "../training-context";
import { groupKey } from "../training-prediction";
import type { Stroke, TimeLog, WellnessEntry, Workout } from "../types";
import { createRng } from "./rng";
import type { ForecastTerms } from "./state-model";

/*
 * Chronological backtest ("predict each rep using only the past"), harness v2.
 *
 * Horizons (docs/ml/protocolo.md §3):
 *   rep  — everything before the rep: earlier days, plus earlier reps of the same athlete that day;
 *   day  — dates before the rep's date (the main horizon);
 *   lead — forecasts from a fixed grid of origins every 7 days, for reps 1–7 (semana), 22–28 (mês)
 *          or 358–364 (ano) days ahead. When the plan is not known yet (≥ 22 days), the rep's
 *          plan-derived load fields and the entered load after the origin may not be used.
 * Every predictor promises this; `checkCausality` verifies it by perturbing the future.
 *
 * Real and synthetic data are never mixed: a Dataset is one or the other (`kind`).
 */

export type AthleteInfo = {
  id: string;
  group: string;
  wellness: WellnessEntry[];
  dateOfBirth?: string;
  gender?: string;
  /** Declared main stroke (site field). */
  primaryStroke?: Stroke | "";
};

export type TruthRecord = {
  expectedS: number;
  dayAheadS: number;
  swumS: number;
  error: string | null;
  /** Generator v3: "should do" (current form, reference conditions) and "will do" without shocks. */
  capacityS?: number;
  systematicS?: number;
  cliff?: boolean;
};

export type Dataset = {
  kind: "synthetic" | "real";
  label: string;
  athletes: AthleteInfo[];
  workouts: Workout[];
  timeLogs: TimeLog[];
  /** Synthetic only: what actually generated each logged time. */
  truth?: Map<string, TruthRecord>;
  /** Synthetic only: which athletes depart from the group on purpose. */
  athleteTypes?: Map<string, "típico" | "atípico">;
  /** Race results (site: competition results and personal bests). */
  races?: RaceResult[];
};

/** A race swum by an athlete: what the site keeps from competitions (final time). */
export type RaceResult = { athleteId: string; date: string; distanceM: number; stroke: Stroke; course: "scm" | "lcm"; timeS: number; expectedS?: number };

/** "Should do": what current form allows for this kind of rep in reference conditions. */
export type CapacityPrediction = { mean: number; lo?: number; hi?: number; sd?: number };

export type Prediction = {
  /** "Will do": the time expected in the real, planned conditions. */
  mean: number;
  capacity?: CapacityPrediction;
  /** Probability that the set has broken (a rep fell off the curve) by this rep, inclusive. */
  pBreakBy?: number;
  /** Heavy tails (E6): the predictive distribution is a Student-t with these degrees of freedom and scale `sd`. */
  df?: number;
  /** Central predictive interval and its nominal coverage (e.g. 0.8). Omitted = point forecast only. */
  lo?: number;
  hi?: number;
  nominal?: number;
  /** Predictive standard deviation in seconds (for CRPS and intervals at a common level). */
  sd?: number;
  confidence?: string;
  /** State model only: log-time contributions that add up to the forecast (explanation, offline SHAP). */
  terms?: ForecastTerms;
};

/** Training the coach entered for an athlete on one date (sessions never entered are simply absent). */
export type DayLoad = { meters: number; load: number; sessions: number };

export type TeamData = {
  /** Every annotated rep per athlete, plausible or not, in the order they were swum. */
  rows: Map<string, TrainingRep[]>;
  athletes: Map<string, AthleteInfo>;
  load: Map<string, Map<string, DayLoad>>;
  /** Day number of the day before the first rep: anchors the grid of forecast origins. */
  anchorDay: number;
  /** Reps planned per set, by `${workoutId}|${blockId}|${segmentIndex}` (a missing tail can then be told apart). */
  planned?: Map<string, number>;
  /** Race results per athlete, by date. */
  races?: Map<string, RaceResult[]>;
};

export const plannedKey = (workoutId: string, blockId: string, segmentIndex: number) => `${workoutId}|${blockId}|${segmentIndex}`;

/** Planned reps of every set of these workouts (the site's own set structure). */
export function plannedSets(workouts: Workout[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const workout of workouts) {
    for (const block of workout.blocks) {
      block.segments
        .filter((segment) => segment.reps >= 1 && segment.distanceM > 0)
        .forEach((segment, index) => out.set(plannedKey(workout.id, block.id, index), segment.reps));
    }
  }
  return out;
}

export type LeadHorizon = { kind: "lead"; name: string; minLead: number; maxLead: number; planKnown: boolean };
export type Horizon = { kind: "rep"; name: string } | { kind: "day"; name: string } | LeadHorizon;

export const HORIZONS = {
  rep: { kind: "rep", name: "próxima rep" },
  day: { kind: "day", name: "dia" },
  semana: { kind: "lead", name: "semana", minLead: 1, maxLead: 7, planKnown: true },
  mes: { kind: "lead", name: "mês", minLead: 22, maxLead: 28, planKnown: false },
  ano: { kind: "lead", name: "ano", minLead: 358, maxLead: 364, planKnown: false },
} satisfies Record<string, Horizon>;

export type Predictor = {
  name: string;
  description: string;
  predict(team: TeamData, horizon: Horizon): Map<string, Prediction>;
};

const DAY_MS = 86_400_000;
export const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The forecast origin (a day number) of a rep swum on `date` for a lead horizon. */
export function originOf(date: string, horizon: LeadHorizon, anchorDay: number): number {
  const target = dayNumber(date);
  const span = horizon.maxLead - horizon.minLead + 1;
  const offset = (((target - horizon.minLead - anchorDay) % span) + span) % span;
  return target - horizon.minLead - offset;
}

/** Last day whose data may be used for this rep under this horizon (rep/day: the day before). */
export function lastUsableDay(row: TrainingRep, horizon: Horizon, anchorDay: number): number {
  return horizon.kind === "lead" ? originOf(row.date, horizon, anchorDay) : dayNumber(row.date) - 1;
}

/** A rep that is planned but has no time yet (its time is NaN): forecast it, never learn from it. */
export const isPlanned = (row: TrainingRep) => Number.isNaN(row.timeS);

/** Training entered per date for one athlete: metres and intensity-weighted load of the workouts they were in. */
export function entryLoad(workouts: Workout[], athleteId: string): Map<string, DayLoad> {
  const days = new Map<string, DayLoad>();
  for (const workout of workouts) {
    if (!workout.athleteIds.includes(athleteId)) continue;
    const split = workoutBands(workout);
    const meters = Object.values(split.bands).reduce((sum, value) => sum + value, 0);
    const day = days.get(workout.date) ?? { meters: 0, load: 0, sessions: 0 };
    day.meters += meters;
    day.load += split.load;
    day.sessions += 1;
    days.set(workout.date, day);
  }
  return days;
}

export function teamData(dataset: Dataset): TeamData {
  const rows = new Map<string, TrainingRep[]>();
  const athletes = new Map<string, AthleteInfo>();
  const load = new Map<string, Map<string, DayLoad>>();
  let first = Number.POSITIVE_INFINITY;
  for (const athlete of dataset.athletes) {
    athletes.set(athlete.id, athlete);
    const list = annotateTrainingReps(dataset.workouts, dataset.timeLogs, athlete.id, athlete.wellness, athlete.group);
    if (list.length) {
      rows.set(athlete.id, list);
      first = Math.min(first, dayNumber(list[0].date));
    }
    load.set(athlete.id, entryLoad(dataset.workouts, athlete.id));
  }
  const races = new Map<string, RaceResult[]>();
  for (const race of [...(dataset.races ?? [])].sort((a, b) => a.date.localeCompare(b.date))) races.set(race.athleteId, [...(races.get(race.athleteId) ?? []), race]);
  return { rows, athletes, load, anchorDay: Number.isFinite(first) ? first - 1 : 0, planned: plannedSets(dataset.workouts), races };
}

/** The team as it was at the end of `day`: nothing entered later exists yet. */
export function teamUpTo(team: TeamData, day: number): TeamData {
  const keep = (date: string) => dayNumber(date) <= day;
  return {
    ...team,
    rows: new Map([...team.rows].map(([id, rows]) => [id, rows.filter((row) => keep(row.date))])),
    load: new Map([...team.load].map(([id, days]) => [id, new Map([...days].filter(([date]) => keep(date)))])),
    races: team.races && new Map([...team.races].map(([id, list]) => [id, list.filter((race) => keep(race.date))])),
  };
}

/* ---------- Metrics ---------- */

export type Metrics = {
  eligible: number;
  n: number;
  predictedShare: number;
  maeS: number;
  mapePct: number;
  medianApePct: number;
  rmsePct: number;
  /** Mean signed error in % (positive = predicted slower than swum). */
  biasPct: number;
  intervalN: number;
  nominal: number | null;
  coverage: number | null;
  widthPct: number | null;
  /** Winkler interval score at the model's own nominal level, % of the time (lower is better). */
  intervalScorePct: number | null;
  /** Coverage of mean ± 1.2816·sd: every model's interval re-expressed at 80 %. */
  coverage80: number | null;
  /** Gaussian CRPS in % of the time (lower is better). */
  crpsPct: number | null;
};

export type Pair = { row: TrainingRep; prediction: Prediction | undefined; actual: number };

export const Z80 = 1.2815515655446004;

/** CRPS of a normal N(mu, sd) at y (Gneiting & Raftery 2007). */
export function gaussianCrps(mu: number, sd: number, y: number): number {
  if (!(sd > 0)) return Math.abs(y - mu);
  const z = (y - mu) / sd;
  const pdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + erf(z / Math.SQRT2));
  return sd * (z * (2 * cdf - 1) + 2 * pdf - 1 / Math.sqrt(Math.PI));
}

/* ---------- Student-t predictive distribution (E6) ---------- */

function logGamma(x: number): number {
  // Lanczos approximation (g = 7, n = 9).
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i += 1) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularised incomplete beta I_x(a, b) (continued fraction, Numerical Recipes). */
function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const fraction = (xx: number, aa: number, bb: number) => {
    let c = 1;
    let d = 1 - ((aa + bb) * xx) / (aa + 1);
    d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
    let h = d;
    for (let m = 1; m <= 200; m += 1) {
      const m2 = 2 * m;
      let num = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
      d = 1 + num * d;
      c = 1 + num / c;
      d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
      h *= d * c;
      num = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
      d = 1 + num * d;
      c = 1 + num / c;
      d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
      const delta = d * c;
      h *= delta;
      if (Math.abs(delta - 1) < 1e-12) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? (front * fraction(x, a, b)) / a : 1 - (front * fraction(1 - x, b, a)) / b;
}

export function studentTCdf(z: number, df: number): number {
  const tail = 0.5 * incompleteBeta(df / (df + z * z), df / 2, 0.5);
  return z >= 0 ? 1 - tail : tail;
}

export function studentTPdf(z: number, df: number): number {
  return Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - ((df + 1) / 2) * Math.log(1 + (z * z) / df));
}

const quantileCache = new Map<string, number>();
/** Quantile of the standard Student-t (bisection; cached). */
export function studentTQuantile(p: number, df: number): number {
  const key = `${p}|${df}`;
  const cached = quantileCache.get(key);
  if (cached != null) return cached;
  let lo = -50;
  let hi = 50;
  for (let i = 0; i < 100; i += 1) {
    const mid = (lo + hi) / 2;
    if (studentTCdf(mid, df) < p) lo = mid;
    else hi = mid;
  }
  quantileCache.set(key, (lo + hi) / 2);
  return (lo + hi) / 2;
}

/** CRPS of a location-scale Student-t (df > 1) at y (Thorarinsdottir & Gneiting). */
export function studentTCrps(mu: number, scale: number, df: number, y: number): number {
  if (!(scale > 0)) return Math.abs(y - mu);
  const z = (y - mu) / scale;
  const constant = (2 * Math.sqrt(df) * Math.exp(logGamma(0.5) + logGamma(df - 0.5) - logGamma(df) - 2 * (logGamma(0.5) + logGamma(df / 2) - logGamma((df + 1) / 2)))) / (df - 1);
  return scale * (z * (2 * studentTCdf(z, df) - 1) + (2 * studentTPdf(z, df) * (df + z * z)) / (df - 1) - constant);
}

/** Abramowitz–Stegun 7.1.26 (|error| < 1.5e-7). */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

const avg = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : NaN);
const medianOf = (values: number[]) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function metricsOf(pairs: Pair[]): Metrics {
  const hit = pairs.filter((pair): pair is Pair & { prediction: Prediction } => Boolean(pair.prediction));
  const ape = hit.map((pair) => Math.abs(pair.prediction.mean - pair.actual) / pair.actual);
  const withInterval = hit.filter((pair) => pair.prediction.lo != null && pair.prediction.hi != null && pair.prediction.nominal != null);
  const withSd = hit.filter((pair) => pair.prediction.sd != null && pair.prediction.sd > 0);
  const nominals = [...new Set(withInterval.map((pair) => pair.prediction.nominal!))];
  return {
    eligible: pairs.length,
    n: hit.length,
    predictedShare: pairs.length ? hit.length / pairs.length : NaN,
    maeS: avg(hit.map((pair) => Math.abs(pair.prediction.mean - pair.actual))),
    mapePct: avg(ape) * 100,
    medianApePct: medianOf(ape) * 100,
    rmsePct: Math.sqrt(avg(hit.map((pair) => ((pair.prediction.mean - pair.actual) / pair.actual) ** 2))) * 100,
    biasPct: avg(hit.map((pair) => (pair.prediction.mean - pair.actual) / pair.actual)) * 100,
    intervalN: withInterval.length,
    nominal: nominals.length === 1 ? nominals[0] : withInterval.length ? avg(withInterval.map((pair) => pair.prediction.nominal!)) : null,
    coverage: withInterval.length
      ? withInterval.filter((pair) => pair.actual >= pair.prediction.lo! && pair.actual <= pair.prediction.hi!).length / withInterval.length
      : null,
    widthPct: withInterval.length ? avg(withInterval.map((pair) => (pair.prediction.hi! - pair.prediction.lo!) / pair.actual)) * 100 : null,
    intervalScorePct: withInterval.length
      ? avg(
          withInterval.map(({ prediction: p, actual: y }) => {
            const alpha = 1 - p.nominal!;
            const score = p.hi! - p.lo! + (2 / alpha) * Math.max(0, p.lo! - y) + (2 / alpha) * Math.max(0, y - p.hi!);
            return score / y;
          }),
        ) * 100
      : null,
    coverage80: withSd.length
      ? withSd.filter((pair) => Math.abs(pair.actual - pair.prediction.mean) <= (pair.prediction.df ? studentTQuantile(0.9, pair.prediction.df) : Z80) * pair.prediction.sd!).length / withSd.length
      : null,
    crpsPct: withSd.length
      ? avg(
          withSd.map(
            (pair) =>
              (pair.prediction.df
                ? studentTCrps(pair.prediction.mean, pair.prediction.sd!, pair.prediction.df, pair.actual)
                : gaussianCrps(pair.prediction.mean, pair.prediction.sd!, pair.actual)) / pair.actual,
          ),
        ) * 100
      : null,
  };
}

/* ---------- Evaluation rows and slices ---------- */

export const HISTORY_BUCKETS = ["0", "1", "2–3", "4–7", "8–15", "16–31", "32+"] as const;
export const WEEK_BUCKETS = ["sem 0–1", "sem 2–3", "sem 4–7", "sem 8–15", "sem 16–51", "ano 2", "ano 3+"] as const;

export function historyBucket(n: number): (typeof HISTORY_BUCKETS)[number] {
  if (n === 0) return "0";
  if (n === 1) return "1";
  if (n <= 3) return "2–3";
  if (n <= 7) return "4–7";
  if (n <= 15) return "8–15";
  if (n <= 31) return "16–31";
  return "32+";
}

export function weekBucket(weeks: number): (typeof WEEK_BUCKETS)[number] {
  if (weeks < 2) return "sem 0–1";
  if (weeks < 4) return "sem 2–3";
  if (weeks < 8) return "sem 4–7";
  if (weeks < 16) return "sem 8–15";
  if (weeks < 52) return "sem 16–51";
  if (weeks < 104) return "ano 2";
  return "ano 3+";
}

export type EvalRow = {
  row: TrainingRep;
  athleteId: string;
  /** Earlier reps (dates before) of the same athlete and group: pool, distance, stroke, intensity, gear. */
  groupHistory: number;
  weeksOfHistory: number;
  clean: boolean;
};

/** Every plausible rep (what the coach sees in the app), with the history it had when it was swum. */
export function evaluationRows(team: TeamData, dataset: Dataset): EvalRow[] {
  const out: EvalRow[] = [];
  for (const [athleteId, rows] of team.rows) {
    const valid = rows.filter(isPlausibleRep);
    if (!valid.length) continue;
    const first = dayNumber(valid[0].date);
    const counts = new Map<string, number>();
    let pending: TrainingRep[] = [];
    let currentDate = "";
    const flush = () => {
      for (const row of pending) counts.set(groupKey(row), (counts.get(groupKey(row)) ?? 0) + 1);
      pending = [];
    };
    for (const row of valid) {
      if (row.date !== currentDate) {
        flush();
        currentDate = row.date;
      }
      out.push({
        row,
        athleteId,
        groupHistory: counts.get(groupKey(row)) ?? 0,
        weeksOfHistory: (dayNumber(row.date) - first) / 7,
        clean: dataset.truth ? dataset.truth.get(row.log.id)?.error == null : true,
      });
      pending.push(row);
    }
  }
  return out;
}

export type BacktestReport = {
  predictor: string;
  dataset: string;
  kind: Dataset["kind"];
  horizon: string;
  /** On clean reps (synthetic: without a typing error; real: all plausible reps). */
  overall: Metrics;
  /** On every plausible rep, typing errors included. */
  overallAll: Metrics;
  byHistory: Record<string, Metrics>;
  byWeeks: Record<string, Metrics>;
  byAthlete: Record<string, Metrics>;
  byIntensity: Record<string, Metrics>;
  byConfidence: Record<string, Metrics>;
  byType: Record<string, Metrics>;
  capacity: CapacityMetrics | null;
  breaks: BreakMetrics | null;
  runtimeMs: number;
};

function sliceBy<T extends { pair: Pair }>(items: T[], keyOf: (item: T) => string, order?: readonly string[]): Record<string, Metrics> {
  const groups = new Map<string, Pair[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key) ?? [];
    list.push(item.pair);
    groups.set(key, list);
  }
  const keys = order ? order.filter((key) => groups.has(key)) : [...groups.keys()].sort();
  return Object.fromEntries(keys.map((key) => [key, metricsOf(groups.get(key)!)]));
}

export type Scored = { item: EvalRow; pair: Pair };

/** Every evaluation rep with its prediction (missing when the model abstained). */
export function scorePredictions(predictions: Map<string, Prediction>, evalRows: EvalRow[]): Scored[] {
  return evalRows.map((item) => ({ item, pair: { row: item.row, prediction: predictions.get(item.row.log.id), actual: item.row.timeS } }));
}

export function reportOf(name: string, dataset: Dataset, horizon: Horizon, scored: Scored[], runtimeMs: number, extras: { breaks?: BreakMetrics | null } = {}): BacktestReport {
  const clean = scored.filter(({ item }) => item.clean);
  return {
    predictor: name,
    dataset: dataset.label,
    kind: dataset.kind,
    horizon: horizon.name,
    overall: metricsOf(clean.map(({ pair }) => pair)),
    overallAll: metricsOf(scored.map(({ pair }) => pair)),
    byHistory: sliceBy(clean, ({ item }) => historyBucket(item.groupHistory), HISTORY_BUCKETS),
    byWeeks: sliceBy(clean, ({ item }) => weekBucket(item.weeksOfHistory), WEEK_BUCKETS),
    byAthlete: sliceBy(clean, ({ item }) => item.athleteId),
    byIntensity: sliceBy(clean, ({ pair }) => pair.row.intensity),
    byConfidence: sliceBy(
      clean.filter(({ pair }) => pair.prediction?.confidence),
      ({ pair }) => pair.prediction!.confidence!,
    ),
    byType: dataset.athleteTypes ? sliceBy(clean, ({ item }) => dataset.athleteTypes!.get(item.athleteId) ?? "típico") : {},
    capacity: capacityMetrics(scored, dataset),
    breaks: extras.breaks ?? null,
    runtimeMs,
  };
}

export function runBacktest(predictor: Predictor, dataset: Dataset, horizon: Horizon = HORIZONS.day, team = teamData(dataset), evalRows = evaluationRows(team, dataset)): { report: BacktestReport; scored: Scored[] } {
  const started = performance.now();
  const predictions = predictor.predict(team, horizon);
  const runtimeMs = performance.now() - started;
  const scored = scorePredictions(predictions, evalRows);
  // Breaks are scored on clean sets only (a typing error is not a break).
  const typos = new Set(dataset.truth ? [...dataset.truth.entries()].filter(([, truth]) => truth.error).map(([id]) => id) : []);
  const breaks = breakMetrics(predictions, observedSets(team, typos));
  return { report: reportOf(predictor.name, dataset, horizon, scored, runtimeMs, { breaks }), scored };
}

/** Synthetic only: error of the best possible day-ahead estimate and of the within-day truth, on clean reps. */
export function oracleFloor(dataset: Dataset, team: TeamData, evalRows = evaluationRows(team, dataset)): { dayAhead: Metrics; withinDay: Metrics } | null {
  if (!dataset.truth) return null;
  const rows = evalRows.filter((item) => item.clean);
  const pairs = (field: "dayAheadS" | "expectedS") =>
    rows.map((item) => {
      const truth = dataset.truth!.get(item.row.log.id);
      return { row: item.row, actual: item.row.timeS, prediction: truth ? { mean: truth[field] } : undefined };
    });
  return { dayAhead: metricsOf(pairs("dayAheadS")), withinDay: metricsOf(pairs("expectedS")) };
}

/* ---------- "Should do", cost of conditions and set breaks (protocol v3) ---------- */

/** Operational "reference conditions": 1st or 2nd rep of the set, rest ≥ 2× the rep, < 1.5 km swum before. */
export function isReferenceRep(row: TrainingRep): boolean {
  if (row.repInSegment > 2 || row.restSeconds == null || !(row.loadBeforeM < 1500)) return false;
  return row.restSeconds - row.timeS >= 2 * row.timeS;
}

export const setIdOf = (row: TrainingRep) => `${row.workoutId}|${row.log.athleteId}|${row.blockId}|${row.segmentIndex}|${row.round}`;

export type ObservedSet = { id: string; date: string; athleteId: string; rows: TrainingRep[]; brokeAt: number | null };

/**
 * Operational break: the first rep (from the 3rd on) at least 4 % slower than the median of the
 * earlier reps of the same set. Only sets with ≥ 3 logged plausible reps; positions are logged order.
 */
export function observedSets(team: TeamData, exclude: Set<string> = new Set()): ObservedSet[] {
  const sets = new Map<string, TrainingRep[]>();
  for (const rows of team.rows.values()) {
    for (const row of rows) {
      if (!isPlausibleRep(row) || exclude.has(row.log.id)) continue;
      const id = setIdOf(row);
      sets.set(id, [...(sets.get(id) ?? []), row]);
    }
  }
  const out: ObservedSet[] = [];
  for (const [id, list] of sets) {
    if (list.length < 3) continue;
    const ordered = [...list].sort((a, b) => a.log.repNumber - b.log.repNumber);
    let brokeAt: number | null = null;
    for (let i = 2; i < ordered.length && brokeAt == null; i += 1) {
      const earlier = ordered.slice(0, i).map((row) => row.timeS).sort((a, b) => a - b);
      const median = earlier.length % 2 ? earlier[(earlier.length - 1) / 2] : (earlier[earlier.length / 2 - 1] + earlier[earlier.length / 2]) / 2;
      if (ordered[i].timeS >= median * 1.04) brokeAt = i + 1;
    }
    out.push({ id, date: ordered[0].date, athleteId: ordered[0].log.athleteId, rows: ordered, brokeAt });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type CapacityMetrics = {
  /** Against the synthetic truth. */
  n: number;
  mapePct: number;
  biasPct: number;
  coverage80: number | null;
  intervalScorePct: number | null;
  /** Against observed reps in reference conditions (the proxy that exists for real data). */
  nRef: number;
  mapeRefPct: number;
  coverage80Ref: number | null;
  /** Cost of conditions ("will do" over "should do"): mean absolute error in percentage points. */
  costMaePp: number;
};

export function capacityMetrics(scored: Scored[], dataset: Dataset): CapacityMetrics | null {
  const withCap = scored.filter((item) => item.item.clean && item.pair.prediction?.capacity);
  if (!withCap.length) return null;
  const truthOf = (item: Scored) => dataset.truth?.get(item.item.row.log.id);
  const vsTruth = withCap.filter((item) => truthOf(item)?.capacityS != null);
  const cover = (list: Scored[], target: (item: Scored) => number) => {
    const intervals = list.filter((item) => item.pair.prediction!.capacity!.lo != null && item.pair.prediction!.capacity!.hi != null);
    return intervals.length ? intervals.filter((item) => target(item) >= item.pair.prediction!.capacity!.lo! && target(item) <= item.pair.prediction!.capacity!.hi!).length / intervals.length : null;
  };
  const truthCap = (item: Scored) => truthOf(item)!.capacityS!;
  const iscore = vsTruth.filter((item) => item.pair.prediction!.capacity!.lo != null);
  const ref = withCap.filter((item) => isReferenceRep(item.item.row));
  const costs = vsTruth.filter((item) => truthOf(item)?.systematicS != null);
  return {
    n: vsTruth.length,
    mapePct: avg(vsTruth.map((item) => Math.abs(item.pair.prediction!.capacity!.mean / truthCap(item) - 1))) * 100,
    biasPct: avg(vsTruth.map((item) => item.pair.prediction!.capacity!.mean / truthCap(item) - 1)) * 100,
    coverage80: cover(vsTruth, truthCap),
    intervalScorePct: iscore.length
      ? avg(
          iscore.map((item) => {
            const c = item.pair.prediction!.capacity!;
            const y = truthCap(item);
            return (c.hi! - c.lo! + 10 * Math.max(0, c.lo! - y) + 10 * Math.max(0, y - c.hi!)) / y;
          }),
        ) * 100
      : null,
    nRef: ref.length,
    mapeRefPct: avg(ref.map((item) => Math.abs(item.pair.prediction!.capacity!.mean / item.pair.actual - 1))) * 100,
    coverage80Ref: cover(ref, (item) => item.pair.actual),
    costMaePp: avg(
      costs.map((item) => {
        const predicted = item.pair.prediction!.mean / item.pair.prediction!.capacity!.mean - 1;
        const real = truthOf(item)!.systematicS! / truthCap(item) - 1;
        return Math.abs(predicted - real) * 100;
      }),
    ),
  };
}

export type BreakMetrics = {
  sets: number;
  breakRate: number;
  brier: number;
  logLoss: number;
  /** Reference: the team's break rate up to the day before. */
  brierBase: number;
  logLossBase: number;
  /** Sets that broke: |predicted break rep − observed| (predicted = first rep with P ≥ 0.5, else one past the logged reps). */
  repMae: number;
};

export function breakMetrics(predictions: Map<string, Prediction>, sets: ObservedSet[]): BreakMetrics | null {
  const scoredSets = sets.filter((set) => set.rows.every((row) => predictions.get(row.log.id)?.pBreakBy != null));
  if (!scoredSets.length) return null;
  const clip = (p: number) => Math.min(1 - 1e-4, Math.max(1e-4, p));
  let brier = 0;
  let logLoss = 0;
  let brierBase = 0;
  let logLossBase = 0;
  let seenSets = 0;
  let seenBroken = 0;
  const repErrors: number[] = [];
  let currentDate = "";
  let pendingSets = 0;
  let pendingBroken = 0;
  for (const set of scoredSets) {
    if (set.date !== currentDate) {
      seenSets += pendingSets;
      seenBroken += pendingBroken;
      pendingSets = 0;
      pendingBroken = 0;
      currentDate = set.date;
    }
    const y = set.brokeAt != null ? 1 : 0;
    const p = clip(predictions.get(set.rows[set.rows.length - 1].log.id)!.pBreakBy!);
    const base = clip((seenBroken + 1) / (seenSets + 2));
    brier += (p - y) ** 2;
    logLoss += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
    brierBase += (base - y) ** 2;
    logLossBase += -(y * Math.log(base) + (1 - y) * Math.log(1 - base));
    if (y) {
      const predictedAt = set.rows.findIndex((row) => predictions.get(row.log.id)!.pBreakBy! >= 0.5);
      repErrors.push(Math.abs((predictedAt < 0 ? set.rows.length + 1 : predictedAt + 1) - set.brokeAt!));
    }
    pendingSets += 1;
    pendingBroken += y;
  }
  const n = scoredSets.length;
  return {
    sets: n,
    breakRate: scoredSets.filter((set) => set.brokeAt != null).length / n,
    brier: brier / n,
    logLoss: logLoss / n,
    brierBase: brierBase / n,
    logLossBase: logLossBase / n,
    repMae: repErrors.length ? avg(repErrors) : Number.NaN,
  };
}

/* ---------- Paired comparison ---------- */

export type PairedSample = {
  n: number;
  mapeA: number;
  mapeB: number;
  crpsA: number | null;
  crpsB: number | null;
  calA: number | null;
  calB: number | null;
};

/** Champion (A) vs challenger (B) on the reps both predicted (clean reps only). */
export function pairedSample(a: Scored[], b: Scored[]): PairedSample {
  const byId = new Map(b.map((item) => [item.item.row.log.id, item]));
  const common: { a: Pair & { prediction: Prediction }; b: Pair & { prediction: Prediction } }[] = [];
  for (const item of a) {
    if (!item.item.clean || !item.pair.prediction) continue;
    const other = byId.get(item.item.row.log.id);
    if (!other?.pair.prediction) continue;
    common.push({ a: item.pair as Pair & { prediction: Prediction }, b: other.pair as Pair & { prediction: Prediction } });
  }
  const ma = metricsOf(common.map((pair) => pair.a));
  const mb = metricsOf(common.map((pair) => pair.b));
  return {
    n: common.length,
    mapeA: ma.mapePct,
    mapeB: mb.mapePct,
    crpsA: ma.crpsPct,
    crpsB: mb.crpsPct,
    calA: ma.coverage80 == null ? null : Math.abs(ma.coverage80 - 0.8) * 100,
    calB: mb.coverage80 == null ? null : Math.abs(mb.coverage80 - 0.8) * 100,
  };
}

/** Mean and percentile 95 % CI of the mean by bootstrap (resampling the replicates). */
export function bootstrapMean(values: number[], iterations = 10_000, seed = 12345): { mean: number; lo: number; hi: number } {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { mean: NaN, lo: NaN, hi: NaN };
  const mean = avg(finite);
  if (finite.length === 1) return { mean, lo: mean, hi: mean };
  const rng = createRng(seed);
  const means = new Float64Array(iterations);
  for (let i = 0; i < iterations; i += 1) {
    let sum = 0;
    for (let j = 0; j < finite.length; j += 1) sum += finite[Math.floor(rng.next() * finite.length)];
    means[i] = sum / finite.length;
  }
  means.sort();
  return { mean, lo: means[Math.floor(0.025 * iterations)], hi: means[Math.floor(0.975 * iterations) - 1] };
}

/* ---------- Leakage check ---------- */

export type CausalityViolation = { logId: string; date: string; cutoff: string; before: number; after: number };

const samePrediction = (a: Prediction | undefined, b: Prediction | undefined) =>
  (!a && !b) || Boolean(a && b && Math.abs(a.mean - b.mean) < 1e-9 && Math.abs((a.sd ?? 0) - (b.sd ?? 0)) < 1e-9);

/**
 * Perturbs everything a prediction may not see and checks that no earlier prediction moves.
 * - day: times on or after the cutoff date change (and some later reps disappear); reps up to the
 *   cutoff date keep their predictions — so a model that peeks at the rep it predicts, or at the
 *   same day, fails;
 * - rep: as day, but the cutoff falls in the middle of each athlete's day, and only reps before
 *   the cutoff rep (inclusive) are checked;
 * - lead: times after a cutoff origin change; if the plan is not known, so do the plan-derived
 *   fields of those reps and the entered load. Forecasts from origins up to the cutoff must not move.
 * In every horizon, races after the cutoff date change time and some disappear (for rep and day,
 * races on the cutoff date too).
 */
export function checkCausality(predictor: Predictor, team: TeamData, horizon: Horizon = HORIZONS.day, cutoffs = 3, seed = 7): CausalityViolation[] {
  const dates = [...new Set([...team.rows.values()].flatMap((rows) => rows.map((row) => row.date)))].sort();
  if (dates.length < 4) return [];
  const original = predictor.predict(team, horizon);
  const violations: CausalityViolation[] = [];
  for (let k = 1; k <= cutoffs; k += 1) {
    const cutoff = dates[Math.floor((dates.length * k) / (cutoffs + 1))];
    const cutoffDay = dayNumber(cutoff);
    const rng = createRng(seed + k);
    // Moves a time without changing whether it is plausible, so no rep appears or disappears by accident.
    const jitter = (row: TrainingRep): TrainingRep => {
      const timeS = row.timeS * rng.uniform(0.93, 1.07);
      return isPlausibleRep({ timeS, distanceM: row.distanceM }) === isPlausibleRep(row) ? { ...row, timeS } : row;
    };
    const rows = new Map<string, TrainingRep[]>();
    const keep = new Map<string, Set<string>>();
    for (const [athleteId, list] of team.rows) {
      const checked = new Set<string>();
      if (horizon.kind === "lead") {
        rows.set(
          athleteId,
          list
            .filter((row) => dayNumber(row.date) <= cutoffDay || originOf(row.date, horizon, team.anchorDay) <= cutoffDay || rng.chance(0.8))
            .map((row) => {
              if (dayNumber(row.date) <= cutoffDay) return row;
              // The target day's wellness is never known at a forecast origin.
              const moved = { ...jitter(row), sleepHours: row.sleepHours == null ? 9 : null, gymType: row.gymType ? null : ("strength" as const) };
              return horizon.planKnown
                ? moved
                : { ...moved, loadBeforeM: moved.loadBeforeM * rng.uniform(0.5, 1.5), weeklyLoadM: moved.weeklyLoadM * rng.uniform(0.5, 1.5), dayLoadBeforeM: moved.dayLoadBeforeM * rng.uniform(0.5, 1.5) };
            }),
        );
        for (const row of list) if (originOf(row.date, horizon, team.anchorDay) <= cutoffDay) checked.add(row.log.id);
      } else {
        const sameDay = list.filter((row) => row.date === cutoff);
        const pivot = horizon.kind === "rep" && sameDay.length ? sameDay[Math.floor(sameDay.length / 2)] : null;
        const pivotIndex = pivot ? list.indexOf(pivot) : -1;
        rows.set(
          athleteId,
          list
            .filter((row) => row.date <= cutoff || rng.chance(0.8))
            .map((row, index) => {
              const after = horizon.kind === "rep" ? (pivot ? index >= pivotIndex : row.date >= cutoff) : row.date >= cutoff;
              return after ? jitter(row) : row;
            }),
        );
        list.forEach((row, index) => {
          if (horizon.kind === "rep" ? (pivot ? index <= pivotIndex && row.date <= cutoff : row.date <= cutoff) : row.date <= cutoff) checked.add(row.log.id);
        });
      }
      keep.set(athleteId, checked);
    }
    const load = new Map<string, Map<string, DayLoad>>();
    for (const [athleteId, days] of team.load) {
      const copy = new Map<string, DayLoad>();
      for (const [date, value] of days) {
        const after = dayNumber(date) > cutoffDay;
        copy.set(date, horizon.kind === "lead" && !horizon.planKnown && after ? { ...value, meters: value.meters * rng.uniform(0.5, 1.5), load: value.load * rng.uniform(0.5, 1.5) } : value);
      }
      load.set(athleteId, copy);
    }
    // Wellness entered after the cutoff (and, for forecasts, on the cutoff's later days) changes too.
    const athletes = new Map<string, AthleteInfo>();
    for (const [athleteId, info] of team.athletes) {
      athletes.set(athleteId, {
        ...info,
        wellness: info.wellness.map((entry) =>
          dayNumber(entry.date) > cutoffDay ? { ...entry, sleepHours: entry.sleepHours == null ? 6 : entry.sleepHours - 1.5, gym: entry.gym ? null : "strength" } : entry,
        ),
      });
    }
    // Races after the cutoff change time, and some disappear; for rep and day the cutoff day itself
    // is not known yet (same rule as the reps), for forecasts it is.
    const raceAfter = (date: string) => (horizon.kind === "lead" ? dayNumber(date) > cutoffDay : dayNumber(date) >= cutoffDay);
    const races =
      team.races &&
      new Map(
        [...team.races].map(([athleteId, list]) => [
          athleteId,
          list
            .filter((race) => !raceAfter(race.date) || rng.chance(0.8))
            .map((race) => (raceAfter(race.date) ? { ...race, timeS: race.timeS * rng.uniform(0.93, 1.07) } : race)),
        ]),
      );
    const after = predictor.predict({ ...team, rows, load, athletes, races }, horizon);
    for (const [athleteId, list] of team.rows) {
      const checked = keep.get(athleteId)!;
      for (const row of list) {
        if (!checked.has(row.log.id)) continue;
        const a = original.get(row.log.id);
        const b = after.get(row.log.id);
        if (!samePrediction(a, b)) violations.push({ logId: row.log.id, date: row.date, cutoff, before: a?.mean ?? NaN, after: b?.mean ?? NaN });
      }
    }
  }
  return violations;
}

export const sessionKey = (row: TrainingRep) => `${row.workoutId}|${row.date}|${row.shift}`;

/**
 * Teammates' times must not move an athlete's prediction unless they were already swum.
 * - rep: teammates' reps in series >= j (session order) and the athlete's own reps in series after j (the athlete's own order,
 *   first occurrence of each series in their list) change; the athlete's reps in series j must not move. Own series already swum
 *   before j are never touched, even if the session order (minimum position over athletes) puts them after j;
 * - day: every rep of the session and of later dates changes, except the athlete's; the athlete's reps in the session must not move.
 * A series is `blockId|round|segmentIndex`, ordered by where its first rep falls in the session.
 */
export function checkSessionLeak(predictor: Predictor, team: TeamData, horizon: Horizon, sessions = 3, seed = 7): CausalityViolation[] {
  if (horizon.kind !== "rep" && horizon.kind !== "day") return [];
  const serieKey = (row: TrainingRep) => `${row.blockId}|${row.round}|${row.segmentIndex}`;
  const bySession = new Map<string, Map<string, number>>(); // session -> series key -> order
  const athletesOf = new Map<string, Set<string>>();
  for (const [athleteId, list] of team.rows) {
    const seen = new Map<string, number>();
    for (const row of list) {
      const key = sessionKey(row);
      const position = seen.get(key) ?? 0;
      seen.set(key, position + 1);
      const order = bySession.get(key) ?? new Map<string, number>();
      order.set(serieKey(row), Math.min(order.get(serieKey(row)) ?? Infinity, position));
      bySession.set(key, order);
      athletesOf.set(key, (athletesOf.get(key) ?? new Set()).add(athleteId));
    }
  }
  const candidates = [...bySession.keys()].filter((key) => (athletesOf.get(key)?.size ?? 0) >= 2 && bySession.get(key)!.size >= 2).sort();
  const rng = createRng(seed);
  const original = predictor.predict(team, horizon);
  const violations: CausalityViolation[] = [];
  for (let n = 0; n < sessions && candidates.length; n += 1) {
    const session = candidates.splice(rng.int(0, candidates.length - 1), 1)[0];
    const series = [...bySession.get(session)!.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([key]) => key);
    const serieOf = (row: TrainingRep) => series.indexOf(serieKey(row));
    const date = session.split("|")[1];
    // Own order: first occurrence of each series in the athlete's list for this session.
    const ownOrder = new Map<string, string[]>();
    for (const athleteId of athletesOf.get(session)!) ownOrder.set(athleteId, [...new Set(team.rows.get(athleteId)!.filter((row) => sessionKey(row) === session).map(serieKey))]);
    // The day perturbation does not depend on the series, so it runs once (cutoff `#dia`); rep runs per series (`#j`).
    for (let j = 0; j < (horizon.kind === "day" ? 1 : series.length); j += 1) {
      for (const athleteId of athletesOf.get(session)!) {
        const mine = ownOrder.get(athleteId)!;
        if (horizon.kind === "rep" && !mine.includes(series[j])) continue;
        const move = (row: TrainingRep, own: boolean) => {
          if (horizon.kind === "day") return !own && (sessionKey(row) === session || row.date > date);
          if (sessionKey(row) !== session) return false;
          return own ? mine.indexOf(serieKey(row)) > mine.indexOf(series[j]) : serieOf(row) >= j;
        };
        const rows = new Map<string, TrainingRep[]>();
        for (const [id, list] of team.rows) rows.set(id, list.map((row) => (move(row, id === athleteId) ? { ...row, timeS: row.timeS * 1.3 } : row)));
        const after = predictor.predict({ ...team, rows }, horizon);
        for (const row of team.rows.get(athleteId)!) {
          if (sessionKey(row) !== session || (horizon.kind === "rep" && serieOf(row) !== j)) continue;
          const a = original.get(row.log.id);
          const b = after.get(row.log.id);
          if (!samePrediction(a, b)) violations.push({ logId: row.log.id, date: row.date, cutoff: `${session}#${horizon.kind === "day" ? "dia" : j}`, before: a?.mean ?? NaN, after: b?.mean ?? NaN });
        }
      }
    }
  }
  return violations;
}
