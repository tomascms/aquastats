import { addDays, seasonEnd } from "../dates";
import type { MessageKey, MessageVars } from "@/i18n";
import { flattenInner } from "../set";
import { hasClockTime } from "../swim-time";
import type { Athlete, TimeLog, Workout, WorkoutBlock } from "../types";
import { dayNumber } from "./backtest";
import { HEALTH, modelKeyOf, persistentAlerts, PROMOTION_MIN_REPS, PROMOTION_MIN_WEEKS, reconcile, trackRecord, type LedgerEntry, type Outcome } from "./ledger";
import { MODELS } from "./models";
import { fpnCategory } from "./realism";

/*
 * The rede@1.0 pilot (one club): the one series, measured on its own, no comparison with another model. Blind until the
 * look that decides: before it only counts come out, and no error metric is computed at all. The verdict uses only the
 * absolute criteria D1–D5 of docs/ml/piloto-rede-pre-registo.md (PILOT_DOC): PASSA, NÃO PASSA, or INCONCLUSIVO when
 * look 2 has too little data. Nothing compares with another model.
 */

/** Fixed before the first pilot time. */
export const PILOT = {
  rodagemWeeks: 2,
  looks: [
    { look: 1, afterE0: 44, lastWeek: 8 },
    { look: 2, afterE0: 72, lastWeek: 12 },
  ],
  validWeekReps: 30,
  athleteReps: 20,
  minAthletes: 6,
  subgroupReps: 200,
  /** D1 — fixed by the owner on 2026-12-12: mean error of the day horizon, %. */
  maxMapePct: 3,
  /** D2 — v3 pre-registration, HEALTH.coverageGap: |coverage − nominal 0.80|. */
  coverageBand: HEALTH.coverageGap,
  /** D4 — limit fixed by the owner on 2026-12-12: |mean signed error| of an athlete with ≥ athleteReps reps, %. */
  athleteBiasPct: 2,
  /** D4 — v3 C8: share of such athletes allowed over the limit. */
  athleteBiasShare: 0.5,
  /** D5 — v3 pre-registration, HEALTH.biasPct: |mean signed error| of an intensity zone with ≥ subgroupReps reps, %. */
  seriesBiasPct: HEALTH.biasPct,
} as const;

/** The pre-registration these criteria come from; the report and the page cite it. */
export const PILOT_DOC = { path: "docs/ml/piloto-rede-pre-registo.md", criteria: ["D1", "D2", "D3", "D4", "D5"] } as const;

const REDE = { key: modelKeyOf(MODELS.rede.id, MODELS.rede.version), nominal: MODELS.rede.nominal };

export type PilotInput = {
  /** Monday fixed in the start addendum. */
  d0: string;
  /** Day the report runs. */
  today: string;
  /** The pilot team: only its rows count. */
  athletes: Pick<Athlete, "id" | "gender" | "dateOfBirth" | "primaryStroke">[];
  workouts: (Pick<Workout, "id" | "date"> & { blocks?: Pick<WorkoutBlock, "id" | "segments" | "noSendOff">[] })[];
  timeLogs: TimeLog[];
  entries: LedgerEntry[];
};

/** rede / base: the week's rede@1.0 predictions in the ledger by `details.camada`, timed or not. Counts only, shown while
 * blind, so a network layer that never runs is seen in week 1 (pre-registration §3). */
export type PilotWeek = { week: number; start: string; timedReps: number; reps: number; valid: boolean; rede: number; base: number };
export type Sufficiency = { from: string; to: string; reps: number; validWeeks: number; athletes: number; s1: boolean; s2: boolean; s3: boolean; met: boolean };
export type Measure = { n: number; mapePct: number; crpsPct: number | null; coverage: number | null };
export type Subgroup = { dimension: "sexo" | "escalão" | "estilo"; value: string; reps: number; mapePct: number; judged: boolean };
export type Measures = {
  /** Every rede@1.0 prediction. */
  total: Measure;
  /** Only those the network made (details.camada = "rede"), not the base's. */
  camadaRede: Measure;
  /** Persistent health alerts of the whole series. */
  alerts: string[];
  subgroups: Subgroup[];
  /** Mean signed error per intensity zone of the set (A1, A2, …, P400); judged from PILOT.subgroupReps reps. */
  series: { zone: string; reps: number; biasPct: number; judged: boolean }[];
  /** D1–D5 of PILOT_DOC. */
  criteria: Criterion[];
};
/** value: what was measured (D1 %, D2 coverage, D3 alert count, D4 share of biased athletes, D5 worst series bias %). */
export type Criterion = { id: string; value: number | null; met: boolean };
export type PilotReport = {
  e0: string;
  lookDates: [string, string];
  /** Counts per pilot week, from D0 to today (rodagem included). */
  weeks: PilotWeek[];
  /** The look this report is; 0 before look 1. An insufficient look 1 stays the report until look 2. */
  look: 0 | 1 | 2;
  /** While errors stay hidden (before look 1, or after an insufficient look 1): the date of the next look. */
  nextLook: string | null;
  /** Counts only, for the period of the look that applies. */
  sufficiency: Sufficiency;
  /** Only in a look whose sufficiencies are met; null otherwise (blind or insufficient). */
  measures: Measures | null;
  /** PASSA / NÃO PASSA when the look's sufficiencies are met (D1–D5 all met or not); INCONCLUSIVO after an insufficient look 2. */
  verdict: "PASSA" | "NÃO PASSA" | "INCONCLUSIVO" | null;
};

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** True when the timestamp falls on or before the UTC day `cut`, whatever offset it was written with; an unreadable one does not. */
const onOrBefore = (timestamp: string, cut: string) => {
  const time = Date.parse(timestamp);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) <= cut;
};
const measure = (outcomes: Outcome[]): Measure => {
  const { n, mapePct, crpsPct, coverage } = trackRecord(outcomes);
  return { n, mapePct, crpsPct, coverage };
};

export function pilotReport(input: PilotInput): PilotReport {
  const { d0, today } = input;
  const weekOf = (date: string) => Math.floor((dayNumber(date) - dayNumber(d0)) / 7) + 1;
  const e0 = addDays(d0, 7 * PILOT.rodagemWeeks);
  const lookDates = PILOT.looks.map((item) => addDays(e0, item.afterE0)) as [string, string];
  const team = new Map(input.athletes.map((athlete) => [athlete.id, athlete]));

  // Only the pilot team, only rede@1.0, only from D0.
  const entries = input.entries.filter((entry) => team.has(entry.athleteId) && entry.targetDate >= d0 && modelKeyOf(entry.model, entry.modelVersion) === REDE.key);
  /*
   * The rows as they stood at the end of a day (UTC): times by recordedAt, predictions by predictedAt.
   * A look reads what existed at the end of the day before it, closed before its gate opens, so every run
   * on the look day or later gives the same look. null reads everything: the weeks table and the look still ahead.
   */
  const asOf = (cut: string | null) => {
    const seen = cut ? entries.filter((entry) => onOrBefore(entry.predictedAt, cut)) : entries;
    const logs = cut ? input.timeLogs.filter((log) => onOrBefore(log.recordedAt, cut)) : input.timeLogs;
    const outcomes = reconcile(seen, logs);
    const network = new Set(seen.filter((entry) => entry.details.camada === "rede").map((entry) => entry.id));
    const repsByWeek = new Map<number, number>();
    for (const item of outcomes) repsByWeek.set(weekOf(item.date), (repsByWeek.get(weekOf(item.date)) ?? 0) + 1);
    return { outcomes, network, repsByWeek };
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
  const camadaByWeek = new Map<number, { rede: number; base: number }>();
  for (const entry of entries) {
    const counts = camadaByWeek.get(weekOf(entry.targetDate)) ?? { rede: 0, base: 0 };
    if (entry.details.camada === "rede") counts.rede += 1;
    else counts.base += 1;
    camadaByWeek.set(weekOf(entry.targetDate), counts);
  }
  const lastWeek = Math.max(0, weekOf(today));
  const weeks: PilotWeek[] = Array.from({ length: lastWeek }, (_, index) => {
    const week = index + 1;
    const reps = now.repsByWeek.get(week) ?? 0;
    const camada = camadaByWeek.get(week) ?? { rede: 0, base: 0 };
    return { week, start: addDays(d0, 7 * index), timedReps: timedByWeek.get(week) ?? 0, reps, valid: week > PILOT.rodagemWeeks && reps >= PILOT.validWeekReps, ...camada };
  });

  // The reps that enter a look: evaluation weeks up to its last week, valid weeks only.
  const entering = (rows: Rows, lastWeekOfLook: number) =>
    rows.outcomes.filter((item) => {
      const week = weekOf(item.date);
      return week > PILOT.rodagemWeeks && week <= lastWeekOfLook && (rows.repsByWeek.get(week) ?? 0) >= PILOT.validWeekReps;
    });
  const sufficiency = (list: Outcome[], lastWeekOfLook: number): Sufficiency => {
    const perAthlete = new Map<string, number>();
    for (const item of list) perAthlete.set(item.athleteId, (perAthlete.get(item.athleteId) ?? 0) + 1);
    const validWeeks = new Set(list.map((item) => weekOf(item.date))).size;
    const athletes = [...perAthlete.values()].filter((count) => count >= PILOT.athleteReps).length;
    const s1 = list.length >= PROMOTION_MIN_REPS;
    const s2 = validWeeks >= PROMOTION_MIN_WEEKS;
    const s3 = athletes >= PILOT.minAthletes;
    return { from: e0, to: addDays(d0, 7 * lastWeekOfLook - 1), reps: list.length, validWeeks, athletes, s1, s2, s3, met: s1 && s2 && s3 };
  };

  const base = { e0, lookDates, weeks };
  const [first, second] = PILOT.looks;
  if (today < lookDates[0]) {
    return { ...base, look: 0, nextLook: lookDates[0], sufficiency: sufficiency(entering(now, first.lastWeek), first.lastWeek), measures: null, verdict: null };
  }
  const atLook1 = asOf(addDays(lookDates[0], -1));
  const list1 = entering(atLook1, first.lastWeek);
  const suff1 = sufficiency(list1, first.lastWeek);
  if (suff1.met) return decide(1, suff1, list1, atLook1);
  // Look 1 was insufficient: its S1–S3 stay the report and, until look 2, only counts come out.
  if (today < lookDates[1]) return { ...base, look: 1, nextLook: lookDates[1], sufficiency: suff1, measures: null, verdict: null };
  const atLook2 = asOf(addDays(lookDates[1], -1));
  const list2 = entering(atLook2, second.lastWeek);
  const suff2 = sufficiency(list2, second.lastWeek);
  if (!suff2.met) return { ...base, look: 2, nextLook: null, sufficiency: suff2, measures: null, verdict: "INCONCLUSIVO" };
  return decide(2, suff2, list2, atLook2);

  function decide(look: 1 | 2, suff: Sufficiency, list: Outcome[], rows: Rows): PilotReport {
    // The first and only place an error of rede@1.0 is computed.
    const inPeriod = rows.outcomes.filter((item) => item.date >= suff.from && item.date <= suff.to);
    const alerts = persistentAlerts(inPeriod, REDE.nominal).map((alert) => alert.kind);

    const groups = new Map<string, { dimension: Subgroup["dimension"]; value: string; list: Outcome[] }>();
    const add = (dimension: Subgroup["dimension"], value: string, item: Outcome) => {
      const key = `${dimension}:${value}`;
      const group = groups.get(key) ?? { dimension, value, list: [] };
      group.list.push(item);
      groups.set(key, group);
    };
    for (const item of list) {
      const athlete = team.get(item.athleteId)!;
      const sex = athlete.gender === "M" || athlete.gender === "F" ? athlete.gender : null;
      if (sex) add("sexo", sex, item);
      if (sex && athlete.dateOfBirth) add("escalão", fpnCategory(Number(athlete.dateOfBirth.slice(0, 4)), sex, seasonEnd(item.date)), item);
      if (athlete.primaryStroke) add("estilo", athlete.primaryStroke, item);
    }
    const subgroups = [...groups.values()].map((group) => ({
      dimension: group.dimension,
      value: group.value,
      reps: group.list.length,
      mapePct: mean(group.list.map((item) => Math.abs(item.errorPct))),
      judged: group.list.length >= PILOT.subgroupReps,
    }));
    const total = measure(list);

    // D5 groups: the intensity zone of the set the rep belongs to. repKey = workoutId|blockId|athleteId|repNumber and
    // repNumber = (round − 1) · inner + position + 1, so the position in the block's flattened set is (repNumber − 1) % inner.
    const innerOf = new Map(input.workouts.flatMap((workout) => (workout.blocks ?? []).map((block) => [`${workout.id}|${block.id}`, flattenInner(block)] as const)));
    const byZone = new Map<string, Outcome[]>();
    for (const item of list) {
      const [workoutId, blockId, , repNumber] = item.repKey.split("|");
      const inner = innerOf.get(`${workoutId}|${blockId}`);
      const zone = inner?.length ? inner[(Number(repNumber) - 1) % inner.length]?.intensity : undefined;
      if (zone) byZone.set(zone, [...(byZone.get(zone) ?? []), item]);
    }
    const series = [...byZone].map(([zone, group]) => ({ zone, reps: group.length, biasPct: mean(group.map((item) => item.errorPct)), judged: group.length >= PILOT.subgroupReps }));
    const byAthlete = new Map<string, number[]>();
    for (const item of list) byAthlete.set(item.athleteId, [...(byAthlete.get(item.athleteId) ?? []), item.errorPct]);
    const athletesJudged = [...byAthlete.values()].filter((errors) => errors.length >= PILOT.athleteReps);
    const biased = athletesJudged.filter((errors) => Math.abs(mean(errors)) > PILOT.athleteBiasPct).length;
    const biasedShare = athletesJudged.length ? biased / athletesJudged.length : 0;

    const criteria: Criterion[] = [
      { id: "D1", value: total.mapePct, met: total.mapePct <= PILOT.maxMapePct },
      { id: "D2", value: total.coverage, met: total.coverage != null && Math.abs(total.coverage - REDE.nominal) <= PILOT.coverageBand },
      { id: "D3", value: alerts.length, met: alerts.length === 0 },
      { id: "D4", value: biasedShare, met: biasedShare <= PILOT.athleteBiasShare },
      { id: "D5", value: series.filter((group) => group.judged).reduce((worst, group) => Math.max(worst, Math.abs(group.biasPct)), 0), met: series.every((group) => !group.judged || Math.abs(group.biasPct) <= PILOT.seriesBiasPct) },
    ];
    const measures: Measures = { total, camadaRede: measure(list.filter((item) => rows.network.has(item.id))), alerts, subgroups, series, criteria };
    return { ...base, look, nextLook: null, sufficiency: suff, measures, verdict: criteria.every((item) => item.met) ? "PASSA" : "NÃO PASSA" };
  }
}

/** The header line of the report: blind counts, an insufficient look, or the verdict (PASSA, NÃO PASSA, INCONCLUSIVO) translated. */
export function pilotHeadline(report: Pick<PilotReport, "look" | "nextLook" | "verdict">, t: (key: MessageKey, vars?: MessageVars) => string): string {
  if (report.verdict) return t("Olhar {look}: {verdict}", { look: report.look, verdict: t(report.verdict) });
  const blind = t("Às cegas: só contagens até ao olhar de {date}.", { date: report.nextLook ?? "" });
  return report.look ? `${t("Olhar {look}: insuficiente.", { look: report.look })} ${blind}` : blind;
}
