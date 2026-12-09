import type { MessageKey } from "@/i18n";
import type { Msg } from "./coach-analysis";
import { weekStartMonday } from "./dates";
import type { FactorShare, LearnedEffect, RepExplanation } from "./explanation-types";
import { attribute } from "./ml/attribution";
import { MODELS } from "./ml/models";
import { OTHER } from "./ml/rede/explain";
import { weeklyMeters } from "./load";
import type { TrainingRep } from "./training-context";
import type { AttendanceSession, Gender, Workout } from "./types";

/*
 * "Tempos explicados" in a coach's words: the rede model's own split of each time (lib/ml/rede/explain.ts) turned into
 * three states (faster / normal / slower than usual) and at most three reasons, each the factor's neutral name, said as
 * what "usually coincides" with the time in this swimmer's records. Association, never cause. Numbers stay in the details.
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

/** The named factors of a group of reps, summed, by name (a factor's key is its phrase); largest first. Only factors worth
 * ≥ 0,2 % of the time; the neutral share is no reason. */
export function reasonsFor(reps: ExplainedRep[]): Reason[] {
  const total = reps.reduce((sum, rep) => sum + rep.levelS, 0);
  const sums = new Map<string, number>();
  for (const rep of reps) for (const factor of rep.factors) sums.set(factor.key, (sums.get(factor.key) ?? 0) + factor.seconds);
  const out: Reason[] = [];
  for (const [key, seconds] of sums) {
    if (key !== OTHER && Math.abs(seconds / total) >= 0.002) out.push({ key, slower: seconds > 0, seconds, msg: { key: key as MessageKey } });
  }
  return out.sort((a, b) => Math.abs(b.seconds) - Math.abs(a.seconds));
}

/* ---------- D. Week and season ---------- */

export type WeekRead = { week: string; state: RepState; per100S: number; pct: number; n: number; reasons: Reason[]; noSleep: boolean };

/** Each week of timed reps: state, mean seconds per 100 m against usual, and up to 3 reasons (both ways). */
export function readWeeks(list: ExplainedRep[]): WeekRead[] {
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
        reasons: state === "normal" ? [] : reasonsFor(reps).slice(0, 3),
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
        model: MODELS.rede.id,
        modelKey: `${MODELS.rede.id}@${MODELS.rede.version}`,
        date: rep.row.date,
        repKey: rep.row.log.id,
        meanS: rep.expectedS,
        // The margin is the 80 % interval's half-width: the miss test reads it as such.
        loS: rep.expectedS - rep.marginS,
        hiS: rep.expectedS + rep.marginS,
        sdS: null,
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

const WHOSE: Record<Who, MessageKey> = { F: "da {name}", M: "do {name}", "": "de {name}" };
export const whoseMsg = (who: Who, name: string): Msg => ({ key: WHOSE[who] ?? WHOSE[""], vars: { name } });

export type ProfileEffect = LearnedEffect & { marginPct: number };

/**
 * C and F as short lines under a title naming the athlete: "carga da semana — em média cerca de 1 s mais devagar por
 * 100 m" (the learned effect's key is its phrase). Only associations clear of their margin, at most 4, largest first;
 * the weekly-volume one from the weeks' slope ("costumam manter-se / piorar / melhorar").
 */
export function profileLines(effects: ProfileEffect[], points: LoadPoint[], paceS: number): Msg[] {
  const lines: { weight: number; msg: Msg }[] = effects
    .filter((effect) => Math.abs(effect.pct) > effect.marginPct)
    .map((effect) => ({ weight: Math.abs(effect.pct), s: r1(Math.abs((effect.pct / 100) * paceS)), effect }))
    .filter((line) => line.s >= 0.1)
    .map(({ weight, s, effect }) => ({
      weight,
      msg: {
        key: effect.pct > 0 ? "{factor} — em média cerca de {s} s mais devagar por 100 m" : "{factor} — em média cerca de {s} s mais depressa por 100 m",
        vars: { s, factor: { key: effect.key as MessageKey } },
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
