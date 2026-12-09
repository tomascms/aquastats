import type { TrainingRep } from "../training-context";
import { isPlanned } from "./backtest";
import { ledgerItems, type LedgerItem } from "./ledger";
import { appTeam, timingSuggestions, type TimingSuggestion } from "./production";
import { baseDay } from "./rede/base";
import { predictRede, withGroupPrev } from "./rede/predict";
import { redeRows, type RedeRow, type RowsInput } from "./rede/rows";
import { screenReps, type ScreenRep } from "./rede/screen";
import type { RedeModel } from "./rede/trees";

/*
 * The model's heavy work for the screens, as plain data in and out so it can run in a Web Worker
 * (ml.worker.ts): a full pass over 30 athletes × 4 seasons takes ~3 s on a laptop, ~4× that on a phone, and
 * must never freeze the timing matrix. ml-client.ts sends the jobs; this file is also the fallback when a
 * browser has no workers.
 */

type SessionInput = RowsInput & { workoutId: string };

export type MlJob =
  /** The rede model's predictions to record for the session's reps still to be swum (`enabled`: ML_REDE not off). */
  | ({ kind: "ledger"; model: RedeModel | null; enabled: boolean } & SessionInput)
  | ({ kind: "hints"; limit: number } & SessionInput)
  /** The network model's training rows not yet sent (`sent`: repId → summary of the row the server has). */
  | ({ kind: "rows"; sent: Record<string, string> } & RowsInput)
  /** Day base and current inputs of the swum reps on screen (`repIds`: time log ids), for the screen's prediction. */
  | ({ kind: "screen"; repIds: string[] } & RowsInput);

export type MlJobResult =
  | { kind: "ledger"; items: LedgerItem[] }
  | { kind: "hints"; hints: TimingSuggestion[] }
  | { kind: "rows"; rows: RedeRow[]; summaries: string[] }
  | { kind: "screen"; reps: Record<string, ScreenRep> };

function planned(input: SessionInput): { team: ReturnType<typeof appTeam>["team"]; planned: TrainingRep[] } | null {
  const target = input.workouts.find((item) => item.id === input.workoutId);
  if (!target) return null;
  const { team, planned } = appTeam(input.athletes, input.workouts, input.timeLogs, [target], input.races ?? []);
  return planned.length ? { team, planned } : null;
}

export function runMlJob(job: MlJob): MlJobResult {
  if (job.kind === "rows") return { kind: "rows", ...redeRows(job, job.sent) };
  if (job.kind === "screen") return { kind: "screen", reps: screenReps(job, job.repIds) };
  const prepared = planned(job);
  if (job.kind === "hints") {
    return { kind: "hints", hints: prepared ? timingSuggestions(prepared.team, prepared.planned).slice(0, job.limit) : [] };
  }
  if (!prepared) return { kind: "ledger", items: [] };
  const { team } = prepared;
  const base = baseDay(team, withGroupPrev(team, isPlanned));
  const predictions = predictRede({ team, plans: job.plans ?? [], races: job.raceSessions ?? [], base }, job.model, job.enabled, isPlanned);
  return { kind: "ledger", items: ledgerItems(predictions, prepared.planned) };
}
