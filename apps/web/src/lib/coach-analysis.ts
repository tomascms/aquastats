import type { MessageKey } from "@/i18n";
import { compareRaces } from "./race-analysis";
import { athleteVolumeM } from "./athlete-volume";
import { workoutMeters } from "./rankings";
import { SCM_TO_LCM } from "./indicators";
import { workoutBands } from "./season";
import { median, TE_PRIOR, typicalError } from "./coach-verdict";
import type { TrainingRep } from "./training-context";
import type { AttendanceSession, Intensity, PersonalRecord, PoolCourse, RaceSession, Stroke, WellnessEntry, Workout } from "./types";

/*
 * What a coach reads off a training sheet and a race, as plain rules (docs/natacao/logica-treinador.md §8).
 * - "Tempo que devia fazer": per distance, never from a /100 m pace. The median of the athlete's own reps
 *   with the same pool, stroke, distance, zone, material and rest (last 42 days); else the same without the
 *   rest; else best race time at that distance ÷ % of the zone.
 * - Noise: the athlete's own rep-to-rep spread at that key (coach-verdict.ts typicalError). Nothing below it is said.
 * - Every sentence carries the number behind it; with no cause in the data it says so.
 */

export type Msg = { key: MessageKey; vars?: Record<string, string | number | Msg> };
/** `noiseS` is the swimmer's typical error in this kind of set; `n` the earlier reps the target comes from (0 = from a race best). */
export type Expected = { targetS: number; noiseS: number; n: number; basis: "treino" | "prova" };

const DAY = 86_400_000;
const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(later) - Date.parse(earlier)) / DAY);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const r1 = (x: number) => Math.round(x * 10) / 10;

const baseKey = (row: TrainingRep) => `${row.course}|${row.stroke}|${row.distanceM}|${row.intensity}|${[...row.gear].sort().join("+")}`;

/** Share of best race speed a coach expects per zone (estimate, logica-treinador §1.2). */
export const ZONE_PCT: Record<Intensity, number> = {
  SUAVE: 0.75,
  A1: 0.79,
  A2: 0.85,
  A3: 0.9,
  PROG: 0.87,
  PA: 0.975,
  MAX: 0.99,
  P50: 0.975,
  P100: 0.975,
  P200: 0.975,
  P400: 0.975,
};
/** A race best has a dive start; a training rep starts with a push. */
export const DIVE_TO_PUSH_S = 0.8;
const MIN_REPS = 3;
const WINDOW_DAYS = 42;

/** Target from a race best: (best + push correction) ÷ % of the zone. Exported for tests. */
export function targetFromBest(bestS: number, intensity: Intensity): number {
  return (bestS + DIVE_TO_PUSH_S) / ZONE_PCT[intensity];
}

/**
 * The time each rep "should" take, from earlier reps only (never the rep itself or its own session).
 * `bests` (bestsByEvent) maps `${stroke}|${distanceM}|${course}` to the athlete's best race time.
 */
// ponytail: O(n·k) scan per key group; fine for one athlete's season, index by date if it grows.
export function expectedTimes(rows: TrainingRep[], bests: Map<string, number> = new Map()): Map<string, Expected> {
  const byKey = new Map<string, TrainingRep[]>();
  for (const row of rows) byKey.set(baseKey(row), [...(byKey.get(baseKey(row)) ?? []), row]);
  const out = new Map<string, Expected>();
  for (const row of rows) {
    const earlier = (byKey.get(baseKey(row)) ?? []).filter((o) => o.workoutId !== row.workoutId && o.date < row.date && daysBetween(row.date, o.date) <= WINDOW_DAYS);
    const sameRest = earlier.filter((o) => o.restBucket === row.restBucket);
    const pool = sameRest.length >= MIN_REPS ? sameRest : earlier;
    if (pool.length >= MIN_REPS) {
      const times = pool.map((o) => o.timeS);
      const targetS = median(times);
      out.set(row.log.id, { targetS, noiseS: typicalError(times, targetS), n: pool.length, basis: "treino" });
      continue;
    }
    const best = bestForRep(bests, row);
    if (best && !row.gear.length) {
      const targetS = targetFromBest(best, row.intensity);
      out.set(row.log.id, { targetS, noiseS: TE_PRIOR * targetS, n: 0, basis: "prova" });
    }
  }
  return out;
}

/** Metres in the 7 days up to `date` vs the weekly mean of the 21 days before (% change), or null. */
export function loadChangePct(workouts: Workout[], athleteId: string, date: string): number | null {
  let now = 0;
  let before = 0;
  for (const w of workouts) {
    if (!w.athleteIds.includes(athleteId)) continue;
    const d = daysBetween(date, w.date);
    if (d >= 0 && d < 7) now += workoutMeters(w);
    else if (d >= 7 && d < 28) before += workoutMeters(w);
  }
  return before > 0 ? ((now - before / 3) / (before / 3)) * 100 : null;
}

/* ── Carga: how this athlete reacts to load, week by week ─────────────────────────────── */

export type LoadWeek = { week: string; km: number; vsDuePct: number | null; rpe: number | null; sleep: number | null; recovery: number | null };

const mondayOf = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const avgOrNull = (xs: number[]) => (xs.length ? mean(xs) : null);

/** Weekly km, effort/sleep/recovery and how far reps were from what they should be (%; + = slower). */
export function loadWeeks(workouts: Workout[], wellness: WellnessEntry[], rows: TrainingRep[], expected: Map<string, Expected>, athleteId: string, today: string, weeks = 12, attendance: AttendanceSession[] = []): LoadWeek[] {
  const first = mondayOf(new Date(Date.parse(today) - (weeks - 1) * 7 * DAY).toISOString().slice(0, 10));
  const out = new Map<string, LoadWeek & { diffs: number[]; rpes: number[]; sleeps: number[]; recs: number[] }>();
  for (let i = 0; i < weeks; i++) {
    const week = new Date(Date.parse(first) + i * 7 * DAY).toISOString().slice(0, 10);
    out.set(week, { week, km: 0, vsDuePct: null, rpe: null, sleep: null, recovery: null, diffs: [], rpes: [], sleeps: [], recs: [] });
  }
  for (const w of workouts) if (w.athleteIds.includes(athleteId) && w.date <= today) { const b = out.get(mondayOf(w.date)); if (b) b.km += athleteVolumeM(w, athleteId, attendance) / 1000; }
  for (const row of rows) {
    const exp = expected.get(row.log.id);
    const b = out.get(mondayOf(row.date));
    if (exp && b) b.diffs.push(((row.timeS - exp.targetS) / exp.targetS) * 100);
  }
  for (const e of wellness) {
    const b = out.get(mondayOf(e.date));
    if (!b) continue;
    if (e.rpe != null) b.rpes.push(e.rpe);
    if (e.sleepHours != null) b.sleeps.push(e.sleepHours);
    if (e.recovery != null) b.recs.push(e.recovery);
  }
  const list = [...out.values()];
  // Weeks before the athlete's first training are not "0 km": they are not shown.
  const start = list.findIndex((b) => b.km > 0);
  if (start < 0) return [];
  return list.slice(start).map(({ diffs, rpes, sleeps, recs, ...b }) => ({
    ...b,
    km: r1(b.km),
    vsDuePct: diffs.length >= 3 ? r1(mean(diffs)) : null,
    rpe: avgOrNull(rpes),
    sleep: avgOrNull(sleeps),
    recovery: avgOrNull(recs),
  }));
}

/** One sentence on how the athlete reacts when weekly km rise > 20 % over the 3 weeks before. */
export function loadConclusion(weeks: LoadWeek[]): Msg {
  const jumps: { d1: number; d2: number | null }[] = [];
  for (let i = 3; i < weeks.length - 1; i++) {
    const prev = weeks.slice(i - 3, i);
    const base = mean(prev.map((w) => w.km));
    const perf = prev.map((w) => w.vsDuePct).filter((x): x is number => x != null);
    const next = weeks[i + 1].vsDuePct;
    // Coming back from a break is a ramp, not a load jump: the 3 weeks before must all have training.
    if (prev.some((w) => w.km <= 0) || weeks[i].km <= base * 1.2 || !perf.length || next == null) continue;
    const ref = mean(perf);
    const after = weeks[i + 2]?.vsDuePct;
    jumps.push({ d1: next - ref, d2: after == null ? null : after - ref });
  }
  if (jumps.length < 2) return { key: "Ainda não houve subidas de carga suficientes para ver como este atleta reage." };
  const d1 = mean(jumps.map((j) => j.d1));
  const d2s = jumps.map((j) => j.d2).filter((x): x is number => x != null);
  if (d1 <= 0.5) return { key: "Quando a carga sobe mais de 20 %, os tempos aguentam-se na semana seguinte: absorve bem a carga ({n} vezes).", vars: { n: jumps.length } };
  const recovers = d2s.length > 0 && mean(d2s) < d1 / 2;
  return {
    key: recovers
      ? "Quando a carga sobe mais de 20 %, os tempos pioram {pct} % na semana seguinte e recuperam na 2.ª ({n} vezes)."
      : "Quando a carga sobe mais de 20 %, os tempos pioram {pct} % na semana seguinte e ainda não recuperam na 2.ª ({n} vezes).",
    vars: { pct: r1(d1), n: jumps.length },
  };
}

/* ── Análise de prova ──────────────────────────────────────────────────────────────────── */

export type TaperVerdict = "pouca" | "adequada" | "demasiada";
/** What happened before a race (no sentences: race-report.ts writes them). */
export type RaceAnalysis = {
  vsBest: { bestDate: string; bestS: number; deltaS: number; reactionS: number | null; gains: { from: number; to: number; delta: number }[]; fastStart: boolean } | null;
  taper: { reductionPct: number; verdict: TaperVerdict; speedShareNow: number; speedShareBefore: number; lowSpeed: boolean } | null;
  trend: { recentPct: number; beforePct: number } | null;
  profile: { shortPct: number; longPct: number } | null;
  context: { sleep: number | null; sleepBefore: number | null; recovery: number | null; gym: number };
  vsDuePct: number | null;
};

const SPEED_BANDS = ["high", "race"] as const;
export function taperVerdict(reductionPct: number): TaperVerdict {
  return reductionPct < 30 ? "pouca" : reductionPct > 65 ? "demasiada" : "adequada";
}

/** Race vs best detailed race, taper, speed trend, 25/50 vs long profile and context in the weeks before. */
export function analyzeRace(
  session: RaceSession,
  sessions: RaceSession[],
  workouts: Workout[],
  wellness: WellnessEntry[],
  rows: TrainingRep[],
  expected: Map<string, Expected>,
): RaceAnalysis {
  const date = session.date;

  const earlier = sessions.filter((s) => s.id !== session.id && s.date < date && s.stroke === session.stroke && s.distanceM === session.distanceM && s.course === session.course && s.officialTimeS > 0);
  const best = earlier.sort((a, b) => a.officialTimeS - b.officialTimeS)[0];
  let vsBest: RaceAnalysis["vsBest"] = null;
  if (best) {
    const cmp = compareRaces(best, session);
    const swims = cmp.segments.filter((s) => s.kind === "swim");
    const fastStart = swims.length >= 2 && swims[0].delta < -0.1 && swims[swims.length - 1].delta > 0.2;
    const deltaS = Math.round((session.officialTimeS - best.officialTimeS) * 100) / 100;
    const reactionS = session.reactionS > 0 && best.reactionS > 0 ? Math.round((session.reactionS - best.reactionS) * 100) / 100 : null;
    vsBest = { bestDate: best.date, bestS: best.officialTimeS, deltaS, reactionS, gains: cmp.segments.map(({ from, to, delta }) => ({ from, to, delta })), fastStart };
  }

  const mine = workouts.filter((w) => w.athleteIds.includes(session.athleteId) && w.date < date);
  const within = (from: number, to: number) => mine.filter((w) => { const d = daysBetween(date, w.date); return d >= from && d <= to; });
  const metres = (ws: Workout[]) => ws.reduce((a, w) => a + workoutMeters(w), 0);
  const speed = (ws: Workout[]) => ws.reduce((a, w) => { const b = workoutBands(w).bands; return a + SPEED_BANDS.reduce((x, k) => x + b[k], 0); }, 0);
  const last = within(1, 14);
  const block = within(15, 42);
  let taper: RaceAnalysis["taper"] = null;
  if (metres(block) > 0) {
    const reductionPct = Math.round((1 - metres(last) / 2 / (metres(block) / 4)) * 100);
    const speedShareNow = metres(last) ? Math.round((speed(last) / metres(last)) * 100) : 0;
    const speedShareBefore = Math.round((speed(block) / metres(block)) * 100);
    // A taper cuts metres, fast ones included: what matters is the *share* of fast work (logica-treinador R7).
    const lowSpeed = speedShareBefore > 0 && speedShareNow < speedShareBefore * 0.5;
    taper = { reductionPct, verdict: taperVerdict(reductionPct), speedShareNow, speedShareBefore, lowSpeed };
  }

  const pctOf = (from: number, to: number, filter: (r: TrainingRep) => boolean = () => true) => {
    const xs = rows
      .filter((r) => { const d = daysBetween(date, r.date); return d >= from && d <= to && filter(r); })
      .map((r) => { const e = expected.get(r.log.id); return e ? ((r.timeS - e.targetS) / e.targetS) * 100 : null; })
      .filter((x): x is number => x != null);
    return xs.length >= 3 ? r1(mean(xs)) : null;
  };
  const recentPct = pctOf(1, 7);
  const beforePct = pctOf(8, 21);
  const trend = recentPct != null && beforePct != null ? { recentPct, beforePct } : null;
  const shortPct = pctOf(1, 14, (r) => r.distanceM <= 50);
  const longPct = pctOf(1, 14, (r) => r.distanceM >= 200);
  const profile = shortPct != null && longPct != null ? { shortPct, longPct } : null;
  const vsDuePct = pctOf(1, 14);

  const win = (from: number, to: number) => wellness.filter((w) => { const d = daysBetween(date, w.date); return d >= from && d <= to; });
  const avg = (ws: WellnessEntry[], k: "sleepHours" | "recovery") => avgOrNull(ws.map((w) => w[k]).filter((x): x is number => x != null));
  const context = { sleep: avg(win(1, 14), "sleepHours"), sleepBefore: avg(win(15, 42), "sleepHours"), recovery: avg(win(1, 14), "recovery"), gym: win(1, 14).filter((w) => w.gym === "strength" || w.gym === "explosive").length };
  return { vsBest, taper, trend, profile, context, vsDuePct };
}

export const bestsKey = (stroke: Stroke | "", distanceM: number, course: PoolCourse) => `${stroke}|${distanceM}|${course}`;

/** Best race time (s) per stroke, distance and pool. */
export function bestsByEvent(records: PersonalRecord[]): Map<string, number> {
  const bests = new Map<string, number>();
  for (const r of records) {
    const s = r.mm * 60 + r.ss + r.cc / 100;
    const key = bestsKey(r.stroke, r.distanceM, r.course);
    if (s > 0 && s < (bests.get(key) ?? Infinity)) bests.set(key, s);
  }
  return bests;
}

/** Best in the rep's pool; else the other pool's, converted. Unknown pool counts as 50 m. */
function bestForRep(bests: Map<string, number>, row: TrainingRep): number | undefined {
  if (!row.stroke) return undefined;
  const lcm = row.course !== "scm";
  const same = bests.get(bestsKey(row.stroke, row.distanceM, lcm ? "lcm" : "scm"));
  if (same) return same;
  const other = bests.get(bestsKey(row.stroke, row.distanceM, lcm ? "scm" : "lcm"));
  return other && (lcm ? other * SCM_TO_LCM : other / SCM_TO_LCM);
}
