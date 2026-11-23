import type { MessageKey } from "@/i18n";
import type { Msg } from "./coach-analysis";
import { addDays, weekStartMonday } from "./dates";
import { attribute } from "./ml/attribution";
import { weeklyMeters } from "./load";
import type { TrainingRep } from "./training-context";
import type { FactorShare, LearnedEffect, RepExplanation } from "./training-prediction";
import type { AttendanceSession, Gender, Workout } from "./types";

/*
 * "Tempos explicados" in a coach's words: the model's own split of each time (explainTrainingTargets)
 * turned into three states (faster / normal / slower than usual) and at most three reasons, each said as
 * what "usually coincides" with the time in this swimmer's records. Association, never cause: the context
 * part did not pass the backtest. Numbers stay in the details.
 */

/** Below ≈ 1 % a gap is noise (indicadores.md, "% do melhor") and is not explained. */
export const NOISE_PCT = 1;
/** Compared as shown (one decimal), so "+1,0 %" is never called noise. */
export const isNoise = (pct: number) => Math.round(Math.abs(pct) * 10) / 10 < NOISE_PCT;

export type ExplainedRep = RepExplanation & { row: TrainingRep };
export type RepState = "faster" | "normal" | "slower";
export type Who = Gender | "";

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const r1 = (value: number) => Math.round(value * 10) / 10;
const comma = (value: number, digits: number) => value.toFixed(digits).replace(".", ",");

export const gapPct = (rep: ExplainedRep) => (rep.actualS / rep.levelS - 1) * 100;
/** Seconds per 100 m faster (−) or slower (+) than usual. */
const per100 = (rep: ExplainedRep) => ((rep.actualS - rep.levelS) / rep.row.distanceM) * 100;
export const stateOf = (pct: number): RepState => (isNoise(pct) ? "normal" : pct > 0 ? "slower" : "faster");
export const sessionKey = (row: TrainingRep) => `${row.date}|${row.workoutId}`;
export const pctText = (value: number) => (Math.abs(value) < 0.05 ? "< 0,1 %" : `${value > 0 ? "+" : "−"}${comma(Math.abs(value), 1)} %`);
export const secText = (value: number) => (Math.abs(value) < 0.005 ? "< 0,01 s" : `${value > 0 ? "+" : "−"}${comma(Math.abs(value), 2)} s`);

/* ---------- Reasons ---------- */

export type Reason = { key: string; slower: boolean; seconds: number; msg: Msg };

const GYM_DAY: Record<string, MessageKey> = { gymStrength: "ginásio de força nesse dia", gymExplosive: "ginásio explosivo nesse dia", gymMobility: "mobilidade nesse dia" };

/** Consecutive training days before `date`. */
function streakBefore(date: string, days: Set<string>): number {
  let count = 0;
  while (days.has(addDays(date, -(count + 1)))) count += 1;
  return count;
}

/** Length of the last break of 10+ days before `date` (as the model's "return" factor), or null. */
function lastBreak(date: string, sorted: string[]): number | null {
  const earlier = sorted.filter((day) => day <= date);
  for (let i = earlier.length - 1; i > 0; i -= 1) {
    if (addDays(earlier[i], 42) < date) return null;
    const gap = Math.round((Date.parse(earlier[i]) - Date.parse(earlier[i - 1])) / 86_400_000);
    if (gap >= 10) return gap;
  }
  return null;
}

/** One factor of one rep, said the way a coach would: only break, sleep, days in a row, volume, morning, gym, send-off. */
function reasonMsg(key: string, row: TrainingRep, days: Set<string>, sorted: string[]): Msg | null {
  if (GYM_DAY[key]) return { key: GYM_DAY[key] };
  switch (key) {
    case "morning":
      return { key: "treino de manhã" };
    case "sendoff":
      return row.restLabel ? { key: "saída de {rest}", vars: { rest: row.restLabel } } : null;
    case "loadBefore":
      return { key: "já tinha nadado {km} km no treino", vars: { km: r1(row.loadBeforeM / 1000) } };
    case "weekly":
      return { key: "{km} km nessa semana", vars: { km: Math.round(row.weeklyLoadM / 1000) } };
    case "streak":
      return { key: "{n}.º dia seguido de treino", vars: { n: streakBefore(row.date, days) + 1 } };
    case "return": {
      const gap = lastBreak(row.date, sorted);
      return gap ? { key: "voltou de {d} dias sem treinar", vars: { d: gap } } : null;
    }
    case "sleep":
      return row.sleepHours == null ? null : { key: "dormiu {h} h", vars: { h: r1(row.sleepHours) } };
    default:
      // Weekday, set position, 2nd session, block start, "trend" and pooled low-data factors: not reasons a coach controls.
      return null;
  }
}

/** The factors of a group of reps, summed, said in words; largest first. Only factors worth ≥ 0,2 % of the time. */
export function reasonsFor(reps: ExplainedRep[], days: Set<string>): Reason[] {
  const sorted = [...days].sort();
  const total = reps.reduce((sum, rep) => sum + rep.levelS, 0);
  const sums = new Map<string, { seconds: number; best: { rep: ExplainedRep; factor: FactorShare } }>();
  for (const rep of reps) {
    for (const factor of rep.factors) {
      const known = sums.get(factor.key);
      if (!known) sums.set(factor.key, { seconds: factor.seconds, best: { rep, factor } });
      else {
        known.seconds += factor.seconds;
        if (Math.abs(factor.seconds) > Math.abs(known.best.factor.seconds)) known.best = { rep, factor };
      }
    }
  }
  const out: Reason[] = [];
  for (const [key, { seconds, best }] of sums) {
    if (Math.abs(seconds / total) < 0.002) continue;
    const msg = reasonMsg(key, best.rep.row, days, sorted);
    if (msg) out.push({ key, slower: seconds > 0, seconds, msg });
  }
  return out.sort((a, b) => Math.abs(b.seconds) - Math.abs(a.seconds));
}

/* ---------- D. Week and season ---------- */

export type WeekRead = { week: string; state: RepState; per100S: number; pct: number; n: number; reasons: Reason[]; noSleep: boolean };

/** Each week of timed reps: state, mean seconds per 100 m against usual, and up to 3 reasons (both ways). */
export function readWeeks(list: ExplainedRep[], days: Set<string>): WeekRead[] {
  const byWeek = new Map<string, ExplainedRep[]>();
  for (const rep of list) {
    const week = weekStartMonday(rep.row.date);
    byWeek.set(week, [...(byWeek.get(week) ?? []), rep]);
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, reps]) => {
      const pct = mean(reps.map(gapPct));
      const state = stateOf(pct);
      return {
        week,
        state,
        per100S: mean(reps.map(per100)),
        pct,
        n: reps.length,
        reasons: state === "normal" ? [] : reasonsFor(reps, days).slice(0, 3),
        noSleep: reps.every((rep) => rep.row.sleepHours == null),
      };
    });
}

/** Days when the whole day was off in one direction (attribution "dia-anormal"), for the details. */
export function abnormalDays(list: ExplainedRep[]): string[] {
  const causes = attribute(
    list.map((rep) => ({
      outcome: {
        id: rep.row.log.id,
        athleteId: "a",
        model: "atual",
        modelKey: "atual@1",
        date: rep.row.date,
        repKey: rep.row.log.id,
        meanS: rep.expectedS,
        loS: null,
        hiS: null,
        sdS: rep.marginS,
        actualS: rep.actualS,
        errorPct: ((rep.expectedS - rep.actualS) / rep.actualS) * 100,
        inside: null,
        crpsPct: null,
        logId: rep.row.log.id,
      },
      row: rep.row,
    })),
  );
  return [...new Set(list.filter((rep) => causes.get(rep.row.log.id)?.cause === "dia-anormal").map((rep) => rep.row.date))].sort();
}

/* ---------- C and F. What usually goes with this athlete's times ---------- */

/** Athlete's km per week (Monday), from the workouts they were in. */
export function weeklyKm(workouts: Workout[], athleteId: string, attendance: AttendanceSession[] = []): Map<string, number> {
  const weeks = [...new Set(workouts.filter((w) => w.athleteIds.includes(athleteId)).map((w) => weekStartMonday(w.date)))];
  const meters = weeklyMeters(workouts, athleteId, attendance, weeks);
  return new Map(weeks.map((week, i) => [week, meters[i] / 1000]));
}

export type LoadPoint = { week: string; km: number; devPct: number; n: number };

export function loadPoints(list: ExplainedRep[], km: Map<string, number>): LoadPoint[] {
  const byWeek = new Map<string, number[]>();
  for (const rep of list) {
    const week = weekStartMonday(rep.row.date);
    byWeek.set(week, [...(byWeek.get(week) ?? []), gapPct(rep)]);
  }
  return [...byWeek.entries()]
    .filter(([week]) => km.has(week))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, gaps]) => ({ week, km: km.get(week)!, devPct: mean(gaps), n: gaps.length }));
}

export const MIN_LOAD_WEEKS = 6;

/** Least-squares slope of the weekly gap on km, per +10 km, with ± 2 standard errors. */
export function loadSlope(points: LoadPoint[]): { per10Pct: number; marginPct: number; n: number } | null {
  const n = points.length;
  if (n < MIN_LOAD_WEEKS) return null;
  const mx = mean(points.map((p) => p.km));
  const my = mean(points.map((p) => p.devPct));
  const sxx = points.reduce((sum, p) => sum + (p.km - mx) ** 2, 0);
  if (sxx <= 0) return null;
  const slope = points.reduce((sum, p) => sum + (p.km - mx) * (p.devPct - my), 0) / sxx;
  const sse = points.reduce((sum, p) => sum + (p.devPct - my - slope * (p.km - mx)) ** 2, 0);
  const se = Math.sqrt(sse / (n - 2) / sxx);
  return { per10Pct: slope * 10, marginPct: 2 * se * 10, n };
}

const WHEN: Record<string, MessageKey> = {
  morning: "de manhã",
  sendoff: "por cada 10 s a mais de saída",
  loadBefore: "por cada km já nadado no treino",
  streak: "por cada dia seguido de treino",
  return: "nos primeiros dias depois de uma paragem",
  sleep: "por cada hora a menos de sono (abaixo de 8 h)",
  gymStrength: "nos dias de ginásio de força",
  gymExplosive: "nos dias de ginásio explosivo",
  gymMobility: "nos dias de mobilidade",
};
const WHOSE: Record<Who, MessageKey> = { F: "da {name}", M: "do {name}", "": "de {name}" };
export const whoseMsg = (who: Who, name: string): Msg => ({ key: WHOSE[who] ?? WHOSE[""], vars: { name } });

export type ProfileEffect = LearnedEffect & { marginPct: number };

/**
 * C and F as short sentences under a title naming the athlete: "Cerca de 1 s mais devagar por 100 m de manhã."
 * Only associations clear of their margin, at most 4, largest first; the weekly-volume one from the
 * weeks' slope ("costumam manter-se / piorar / melhorar").
 */
export function profileLines(effects: ProfileEffect[], points: LoadPoint[], paceS: number): Msg[] {
  const lines: { weight: number; msg: Msg }[] = effects
    .filter((effect) => WHEN[effect.key] && Math.abs(effect.pct) > effect.marginPct)
    .map((effect) => ({ weight: Math.abs(effect.pct), s: r1(Math.abs((effect.pct / 100) * paceS)), effect }))
    .filter((line) => line.s >= 0.1)
    .map(({ weight, s, effect }) => ({
      weight,
      msg: {
        key: (effect.pct > 0 ? "Cerca de {s} s mais devagar por 100 m {when}." : "Cerca de {s} s mais depressa por 100 m {when}.") as MessageKey,
        vars: { s, when: { key: WHEN[effect.key] } },
      },
    }));
  const slope = loadSlope(points);
  if (slope) {
    const verb: MessageKey = Math.abs(slope.per10Pct) <= slope.marginPct ? "costumam manter-se" : slope.per10Pct > 0 ? "costumam piorar" : "costumam melhorar";
    lines.push({ weight: Math.abs(slope.per10Pct), msg: { key: "Com semanas de mais volume, os tempos {verb}.", vars: { verb: { key: verb } } } });
  }
  return lines
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 4)
    .map((line) => line.msg);
}

/* ---------- Details ---------- */

export type Breakdown = { reps: number; levelS: number; factors: FactorShare[]; expectedS: number; actualS: number; marginS: number; unexplainedS: number; devPct: number };

/** The model's split, summed over reps: level + Σ factors + unexplained = real (for "Ver detalhes"). */
export function breakdown(list: ExplainedRep[]): Breakdown | null {
  if (!list.length) return null;
  const merged = new Map<string, FactorShare>();
  let levelS = 0;
  let expectedS = 0;
  let actualS = 0;
  let marginS = 0;
  for (const rep of list) {
    levelS += rep.levelS;
    expectedS += rep.expectedS;
    actualS += rep.actualS;
    // ponytail: margin of a sum = sum of margins (reps of one day move together); tighter needs the within-day correlation.
    marginS += rep.marginS;
    for (const factor of rep.factors) {
      const known = merged.get(factor.key);
      if (known) {
        known.seconds += factor.seconds;
        known.support = Math.min(known.support, factor.support);
      } else merged.set(factor.key, { ...factor });
    }
  }
  const factors = [...merged.values()].map((factor) => ({ ...factor, pct: (factor.seconds / levelS) * 100 })).sort((a, b) => Math.abs(b.seconds) - Math.abs(a.seconds));
  return { reps: list.length, levelS, factors, expectedS, actualS, marginS, unexplainedS: actualS - expectedS, devPct: (actualS / levelS - 1) * 100 };
}
