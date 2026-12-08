import { isPlausibleRep, type TrainingRep } from "../../training-context";
import type { Athlete, RaceSession, SeasonPlan, TimeLog, Workout } from "../../types";
import { isPlanned, type RaceResult } from "../backtest";
import { appTeam } from "../production";
import { baseDay, REDE_BASE_VERSION, type BaseDay } from "./base";
import { REDE_FEATURE_VERSION, redeFeatures, type RedeFeatureRow } from "./features";

/*
 * Training rows of the network model (spec §6.4): one per swum rep, sent to POST /api/v1/ml/rede/rows. The device keeps
 * a summary of each row sent, so a row goes again when anything in it changes: a corrected time, or sleep, recovery
 * or gym entered days later (the server then drops that rep's stale correction until the next night).
 */

/** The API's item (rede.py `_item`). A missing value stays NaN here (an array of doubles, a third of the memory of a
 * mixed array) and JSON.stringify sends it as null, which the API stores as NaN. */
export type RedeRow = {
  repId: string;
  athleteId: string;
  workoutId: string;
  date: string;
  featureVersion: string;
  baseVersion: string;
  baseMeanDay: number;
  baseLoDay: number;
  baseHiDay: number;
  features: number[];
  health: number[] | null;
  timeMid: number;
  precision: 1 | 10 | 100;
};

export type RowsInput = { athletes: Athlete[]; workouts: Workout[]; timeLogs: TimeLog[]; races?: RaceResult[]; plans?: SeasonPlan[]; raceSessions?: RaceSession[] };

const BATCH = 2000;
/** What the API accepts (rede.py `_positive`): one row outside it would get its whole batch refused. */
const MAX_S = 3600;

/** A rep with a time the model can learn from (skipped reps carry no row; implausible ones are typing slips). */
export const isSwum = (row: TrainingRep) => !isPlanned(row) && !row.log.skipped && isPlausibleRep(row);

export function redeRow(rep: TrainingRep, base: BaseDay, f: RedeFeatureRow): RedeRow {
  return {
    repId: rep.log.id,
    athleteId: rep.log.athleteId,
    workoutId: rep.workoutId,
    date: rep.date,
    featureVersion: REDE_FEATURE_VERSION,
    baseVersion: REDE_BASE_VERSION,
    baseMeanDay: base.mean,
    baseLoDay: base.lo,
    baseHiDay: base.hi,
    features: Array.from(f.general),
    health: Array.from(f.health),
    timeMid: rep.timeS,
    precision: rep.log.precisionCs ?? 1,
  };
}

/** A hash of every field sent (FNV-1a, 32 bits). */
export function rowSummary(row: RedeRow): string {
  const text = JSON.stringify(row);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

/** The rows the server lacks, or holds with other values. */
export function rowsToSend(rows: RedeRow[], sent: Record<string, string>): RedeRow[] {
  return rows.filter((row) => sent[row.repId] !== rowSummary(row));
}

/** The Worker's "rows" job: every swum rep with a base, less those already sent unchanged. */
export function redeRows(input: RowsInput, sent: Record<string, string>): { rows: RedeRow[]; summaries: string[] } {
  const { team } = appTeam(input.athletes, input.workouts, input.timeLogs, [], input.races ?? []);
  const swum = [...team.rows.values()].flat().filter(isSwum);
  // The base in batches (all reps in one call peaked at ~300 MB at pilot size), merged into one map before the features:
  // grpPrev reads the base of the group's earlier reps.
  const base = new Map<string, BaseDay>();
  for (let i = 0; i < swum.length; i += BATCH) {
    const ids = new Set(swum.slice(i, i + BATCH).map((row) => row.log.id));
    for (const [id, b] of baseDay(team, (row) => ids.has(row.log.id))) base.set(id, b);
  }
  const features = redeFeatures({ team, plans: input.plans ?? [], races: input.raceSessions ?? [], base }, isSwum);
  const rows = swum.flatMap((rep) => {
    const b = base.get(rep.log.id);
    const f = features.get(rep.log.id);
    return b && f && b.lo > 0 && b.lo <= b.mean && b.mean <= b.hi && b.hi < MAX_S && rep.timeS < MAX_S ? [redeRow(rep, b, f)] : [];
  });
  const out = rowsToSend(rows, sent);
  return { rows: out, summaries: out.map(rowSummary) };
}
