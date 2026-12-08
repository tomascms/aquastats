import { addDays, seasonEnd } from "../dates";
import { hasClockTime } from "../swim-time";
import type { Athlete, TimeLog, Workout } from "../types";
import { dayNumber } from "./backtest";
import { modelKeyOf, persistentAlerts, PROMOTION_MIN_REPS, PROMOTION_MIN_WEEKS, promotionReport, reconcile, type LedgerEntry, type Outcome } from "./ledger";
import { fpnCategory } from "./realism";

/*
 * The v3 pilot (one club), to the letter of docs/ml/piloto-v3-pre-registo.md §2–§4: v3@3.0 in shadow
 * against atual@1 on the same real reps. Blind until the look that decides: before it only counts
 * come out, and no error metric of v3@3.0 is computed at all.
 */

/** Fixed in the pre-registration before the first pilot time. */
export const PILOT = {
  rodagemWeeks: 2,
  looks: [
    { look: 1, afterE0: 44, lastWeek: 8 },
    { look: 2, afterE0: 72, lastWeek: 12 },
  ],
  validWeekPairs: 30,
  athletePairs: 20,
  minAthletes: 6,
  c2MaxPp: -0.05,
  c3Share: 0.75,
  subgroupPairs: 200,
  harmPp: 0.1,
  c8MaxShare: 0.5,
  coverageSlack: 0.01,
} as const;

/** The pilot's two series as the ledger holds them (no longer in models.ts: neither records any more). */
const ATUAL = { key: modelKeyOf("atual", "1"), nominal: 0.6826894921370859 };
const V3 = { key: modelKeyOf("v3", "3.0"), nominal: 0.8 };
const CHAMPION = ATUAL.key;
const CHALLENGER = V3.key;

export type PilotInput = {
  /** Monday fixed in the start addendum (§8). */
  d0: string;
  /** Day the report runs. */
  today: string;
  /** The pilot team: only its rows count. */
  athletes: Pick<Athlete, "id" | "gender" | "dateOfBirth" | "primaryStroke">[];
  workouts: Pick<Workout, "id" | "date">[];
  timeLogs: TimeLog[];
  entries: LedgerEntry[];
};

export type PilotWeek = { week: number; start: string; timedReps: number; pairs: number; valid: boolean };
export type Sufficiency = { from: string; to: string; pairs: number; validWeeks: number; athletes: number; s1: boolean; s2: boolean; s3: boolean; met: boolean };
export type Subgroup = { dimension: "sexo" | "escalão" | "estilo"; value: string; pairs: number; dMapePp: number; judged: boolean };
export type Criteria = {
  c1: { hiPp: number; pass: boolean };
  c2: { meanPp: number; pass: boolean };
  c3: { better: number; needed: number; weeks: number; pass: boolean };
  c4: { v3: number | null; atual: number | null; pass: boolean };
  c5: { v3: number | null; atual: number | null; pass: boolean };
  c6: { alerts: string[]; pass: boolean };
  c7: { subgroups: Subgroup[]; pass: boolean };
  c8: { athletes: number; worse: number; pass: boolean };
};
export type PilotReport = {
  e0: string;
  lookDates: [string, string];
  /** Counts per pilot week, from D0 to today (rodagem included). */
  weeks: PilotWeek[];
  /** The look this report is; 0 before look 1. An insufficient look 1 stays the report until look 2. */
  look: 0 | 1 | 2;
  /** While v3 errors stay hidden (before look 1, or after an insufficient look 1): the date of the next look. */
  nextLook: string | null;
  /** Counts only, for the period of the look that applies. */
  sufficiency: Sufficiency;
  /** Only in a look whose sufficiencies are met; null otherwise (blind or insufficient). */
  criteria: Criteria | null;
  verdict: "PASSA" | "NÃO PASSA" | "INCONCLUSIVO" | null;
};

type Pair = { atual: Outcome; v3: Outcome; week: number };

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** True when the timestamp falls on or before the UTC day `cut`, whatever offset it was written with; an unreadable one does not. */
const onOrBefore = (timestamp: string, cut: string) => {
  const time = Date.parse(timestamp);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) <= cut;
};

export function pilotReport(input: PilotInput): PilotReport {
  const { d0, today } = input;
  const weekOf = (date: string) => Math.floor((dayNumber(date) - dayNumber(d0)) / 7) + 1;
  const e0 = addDays(d0, 7 * PILOT.rodagemWeeks);
  const lookDates = PILOT.looks.map((item) => addDays(e0, item.afterE0)) as [string, string];
  const team = new Map(input.athletes.map((athlete) => [athlete.id, athlete]));

  // Only the pilot team, only the two keys, only from D0.
  const entries = input.entries.filter(
    (entry) => team.has(entry.athleteId) && entry.targetDate >= d0 && [CHAMPION, CHALLENGER].includes(modelKeyOf(entry.model, entry.modelVersion)),
  );
  /*
   * The rows as they stood at the end of a day (UTC): times by recordedAt, predictions by predictedAt.
   * A look reads what existed at the end of the day before it, closed before its gate opens, so every run
   * on the look day or later gives the same look (pre-registration §13.11). null reads everything: the
   * weeks table and the look still ahead.
   */
  const asOf = (cut: string | null) => {
    const outcomes = reconcile(
      cut ? entries.filter((entry) => onOrBefore(entry.predictedAt, cut)) : entries,
      cut ? input.timeLogs.filter((log) => onOrBefore(log.recordedAt, cut)) : input.timeLogs,
    );
    const champion = new Map(outcomes.filter((item) => item.modelKey === CHAMPION).map((item) => [item.repKey, item]));
    const pairs: Pair[] = outcomes
      .filter((item) => item.modelKey === CHALLENGER && champion.has(item.repKey))
      .map((v3) => ({ atual: champion.get(v3.repKey)!, v3, week: weekOf(v3.date) }));
    const pairsByWeek = new Map<number, number>();
    for (const pair of pairs) pairsByWeek.set(pair.week, (pairsByWeek.get(pair.week) ?? 0) + 1);
    return { outcomes, pairs, pairsByWeek };
  };
  type Rows = ReturnType<typeof asOf>;
  const now = asOf(null);

  const workoutDate = new Map(input.workouts.map((workout) => [workout.id, workout.date]));
  const timedByWeek = new Map<number, number>();
  for (const log of input.timeLogs) {
    const date = workoutDate.get(log.workoutId);
    if (!date || date < d0 || !team.has(log.athleteId) || log.skipped || !hasClockTime(log.mm, log.ss, log.cc)) continue;
    timedByWeek.set(weekOf(date), (timedByWeek.get(weekOf(date)) ?? 0) + 1);
  }
  const lastWeek = Math.max(0, weekOf(today));
  const weeks: PilotWeek[] = Array.from({ length: lastWeek }, (_, index) => {
    const week = index + 1;
    const pairCount = now.pairsByWeek.get(week) ?? 0;
    return { week, start: addDays(d0, 7 * index), timedReps: timedByWeek.get(week) ?? 0, pairs: pairCount, valid: week > PILOT.rodagemWeeks && pairCount >= PILOT.validWeekPairs };
  });

  // The pairs that enter a look: evaluation weeks up to its last week, valid weeks only (§4.1).
  const entering = (rows: Rows, lastWeekOfLook: number) =>
    rows.pairs.filter((pair) => pair.week > PILOT.rodagemWeeks && pair.week <= lastWeekOfLook && (rows.pairsByWeek.get(pair.week) ?? 0) >= PILOT.validWeekPairs);
  const sufficiency = (list: Pair[], lastWeekOfLook: number): Sufficiency => {
    const perAthlete = new Map<string, number>();
    for (const pair of list) perAthlete.set(pair.v3.athleteId, (perAthlete.get(pair.v3.athleteId) ?? 0) + 1);
    const validWeeks = new Set(list.map((pair) => pair.week)).size;
    const athletes = [...perAthlete.values()].filter((count) => count >= PILOT.athletePairs).length;
    const s1 = list.length >= PROMOTION_MIN_REPS;
    const s2 = validWeeks >= PROMOTION_MIN_WEEKS;
    const s3 = athletes >= PILOT.minAthletes;
    return { from: e0, to: addDays(d0, 7 * lastWeekOfLook - 1), pairs: list.length, validWeeks, athletes, s1, s2, s3, met: s1 && s2 && s3 };
  };

  const base = { e0, lookDates, weeks };
  const [first, second] = PILOT.looks;
  if (today < lookDates[0]) {
    return { ...base, look: 0, nextLook: lookDates[0], sufficiency: sufficiency(entering(now, first.lastWeek), first.lastWeek), criteria: null, verdict: null };
  }
  const atLook1 = asOf(addDays(lookDates[0], -1));
  const list1 = entering(atLook1, first.lastWeek);
  const suff1 = sufficiency(list1, first.lastWeek);
  if (suff1.met) return decide(1, suff1, list1, atLook1.outcomes);
  // Look 1 was insufficient: its S1–S3 stay the report (§9 records them) and, until look 2, only counts come out.
  if (today < lookDates[1]) return { ...base, look: 1, nextLook: lookDates[1], sufficiency: suff1, criteria: null, verdict: null };
  const atLook2 = asOf(addDays(lookDates[1], -1));
  const list2 = entering(atLook2, second.lastWeek);
  const suff2 = sufficiency(list2, second.lastWeek);
  if (!suff2.met) return { ...base, look: 2, nextLook: null, sufficiency: suff2, criteria: null, verdict: "INCONCLUSIVO" };
  return decide(2, suff2, list2, atLook2.outcomes);

  function decide(look: 1 | 2, suff: Sufficiency, list: Pair[], outcomes: Outcome[]): PilotReport {
    // The first and only place an error of v3@3.0 is computed: per pair, |v3 error| − |atual error|, in pp.
    const d = (pair: Pair) => Math.abs(pair.v3.errorPct) - Math.abs(pair.atual.errorPct);
    const promotion = promotionReport(
      list.flatMap((pair) => [pair.atual, pair.v3]),
      ATUAL,
      V3,
    );
    const weekly = new Map<number, number[]>();
    for (const pair of list) weekly.set(pair.week, [...(weekly.get(pair.week) ?? []), d(pair)]);
    const weeklyMeans = [...weekly.values()].map(mean);
    const needed = Math.ceil(PILOT.c3Share * weeklyMeans.length);
    const better = weeklyMeans.filter((value) => value < 0).length;
    const { crpsPct: crpsV3, coverage: covV3 } = promotion.challenger;
    const { crpsPct: crpsAtual, coverage: covAtual } = promotion.champion;

    // C6: every reconciled v3@3.0 rep of the team dated in the period, paired or not.
    const v3InPeriod = outcomes.filter((item) => item.modelKey === CHALLENGER && item.date >= suff.from && item.date <= suff.to);
    const alerts = persistentAlerts(v3InPeriod, V3.nominal).map((alert) => alert.kind);

    const groups = new Map<string, { dimension: Subgroup["dimension"]; value: string; d: number[] }>();
    const add = (dimension: Subgroup["dimension"], value: string, d: number) => {
      const key = `${dimension}:${value}`;
      const group = groups.get(key) ?? { dimension, value, d: [] };
      group.d.push(d);
      groups.set(key, group);
    };
    const perAthlete = new Map<string, number[]>();
    for (const pair of list) {
      const athlete = team.get(pair.v3.athleteId)!;
      const value = d(pair);
      const sex = athlete.gender === "M" || athlete.gender === "F" ? athlete.gender : null;
      if (sex) add("sexo", sex, value);
      if (sex && athlete.dateOfBirth) add("escalão", fpnCategory(Number(athlete.dateOfBirth.slice(0, 4)), sex, seasonEnd(pair.v3.date)), value);
      if (athlete.primaryStroke) add("estilo", athlete.primaryStroke, value);
      perAthlete.set(athlete.id, [...(perAthlete.get(athlete.id) ?? []), value]);
    }
    const subgroups = [...groups.values()].map((group) => ({
      dimension: group.dimension,
      value: group.value,
      pairs: group.d.length,
      dMapePp: mean(group.d),
      judged: group.d.length >= PILOT.subgroupPairs,
    }));
    const eligible = [...perAthlete.values()].filter((list) => list.length >= PILOT.athletePairs);
    const worse = eligible.filter((list) => mean(list) > PILOT.harmPp).length;

    const criteria: Criteria = {
      c1: { hiPp: promotion.dMape.hi, pass: promotion.dMape.hi < 0 },
      c2: { meanPp: promotion.dMape.mean, pass: promotion.dMape.mean <= PILOT.c2MaxPp },
      c3: { better, needed, weeks: weeklyMeans.length, pass: better >= needed },
      c4: { v3: crpsV3, atual: crpsAtual, pass: crpsV3 != null && crpsAtual != null && crpsV3 <= crpsAtual },
      c5: {
        v3: covV3,
        atual: covAtual,
        pass: covV3 != null && covAtual != null && Math.abs(covV3 - V3.nominal) <= Math.abs(covAtual - ATUAL.nominal) + PILOT.coverageSlack,
      },
      c6: { alerts, pass: alerts.length === 0 },
      c7: { subgroups, pass: subgroups.every((group) => !group.judged || group.dMapePp <= PILOT.harmPp) },
      c8: { athletes: eligible.length, worse, pass: eligible.length > 0 && worse / eligible.length <= PILOT.c8MaxShare },
    };
    const pass = Object.values(criteria).every((item) => item.pass);
    return { ...base, look, nextLook: null, sufficiency: suff, criteria, verdict: pass ? "PASSA" : "NÃO PASSA" };
  }
}
