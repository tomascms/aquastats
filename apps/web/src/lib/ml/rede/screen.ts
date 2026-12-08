import type { TrainingRep } from "../../training-context";
import type { TimeLog } from "../../types";
import { repKey, type LedgerEntry } from "../ledger";
import { MODELS } from "../models";
import { appTeam } from "../production";
import { baseDay, type BaseDay } from "./base";
import { REDE_COLUMNS, redeFeatures, redeVector } from "./features";
import { aroundBase, baseTerms, entradasOf, porqueOf, positive, withGroupPrev, type Entrada, type Porque } from "./predict";
import type { RowsInput } from "./rows";

/*
 * The prediction a swum rep is compared with on the screen (spec §6.7), in this order: the revised one (sleep, recovery or
 * gym entered after the ledger, and the server's nightly out-of-sample correction is in), the ledger's, or a fallback from
 * the base (× the correction, if any). Never the final model's: it has already seen the rep. The ledger is never changed.
 */

/** `valores`: the rep's own inputs for the keys of its porque (plus gymType, which names a gym), from its feature row
 * now; NaN = missing. Ledger: an input entered or removed since then is left out (the ledger's prediction never saw it). */
export type ScreenPrediction = {
  mean: number;
  lo: number | null;
  hi: number | null;
  source: "atualizada" | "ledger" | "recurso";
  porque: Porque;
  revistaCom: Entrada[];
  valores?: Record<string, number>;
};
/** GET /api/v1/ml/rede/corrections (rede.py `correction_out`): the log correction, its rede columns' contributions, and
 * the day's inputs its row had (`entradasOf` on the server; absent from an older API, which then never revises). */
export type Correction = { repId: string; correction: number; porque: [string, number][]; entradas?: Entrada[] };
/** What the Worker's "screen" job gives for a rep: its day base, the day's inputs it has now and its feature row
 * (`valores`, in `REDE_COLUMNS` order). */
export type ScreenRep = { base?: BaseDay; entradas: Entrada[]; valores?: number[] };

/** The columns each day input feeds (entradasOf), and the day before's, which no prediction records as seen. */
const COLUMNS_OF: Record<Entrada, string[]> = { sono: ["sleepDelta"], recuperacao: ["recoveryDelta"], ginasio: ["gymType", "gymBefore", "gymAfter"] };
const DAY_BEFORE = ["sleepPrevDelta", "gymYesterday"];

/**
 * `seen`: the day inputs of a prediction made earlier (the ledger's, or the server correction's). A wellness column keeps
 * its value only if its input is both there and in today's `dayInputs`, and the day before's never does (Ruling 41): the
 * seconds were computed without the value otherwise. null: a prediction from today's row (the base alone).
 */
function valoresOf(row: number[], porque: Porque, seen: Entrada[] | null, today: Entrada[]): Record<string, number> {
  const unseen = (Object.keys(COLUMNS_OF) as Entrada[]).filter((item) => !(seen?.includes(item) && today.includes(item)));
  const hide = new Set(seen ? [...DAY_BEFORE, ...unseen.flatMap((item) => COLUMNS_OF[item])] : []);
  const out: Record<string, number> = {};
  for (const key of [...porque.map((item) => item.key), "gymType"]) {
    const i = (REDE_COLUMNS as readonly string[]).indexOf(key);
    if (i >= 0 && !hide.has(key)) out[key] = row[i] ?? Number.NaN;
  }
  return out;
}

export function screenPrediction(args: {
  ledger?: LedgerEntry;
  correction?: Omit<Correction, "repId">;
  base?: BaseDay;
  conformal: number;
  dayInputs: Entrada[];
  valores?: number[];
}): ScreenPrediction | null {
  const { ledger, conformal, dayInputs } = args;
  const base = args.base && [args.base.mean, args.base.lo, args.base.hi].every(positive) ? args.base : undefined;
  const c = args.correction && Number.isFinite(args.correction.correction) ? args.correction : undefined;
  const p = base && c ? aroundBase(base, c.correction, conformal) : null;
  // The porque: the base's factors and the server's rede columns together, as predictRede does on the device.
  const revised = base && c && p ? { ...p, porque: porqueOf(p.mean, [...baseTerms(base), ...c.porque]) } : null;
  const row = args.valores;
  const withValores = (q: ScreenPrediction, seen: Entrada[] | null): ScreenPrediction => (row ? { ...q, valores: valoresOf(row, q.porque, seen, dayInputs) } : q);
  const saw = c?.entradas ?? [];
  if (ledger) {
    const had = ledger.details.entradas ?? [];
    const revistaCom = dayInputs.filter((item) => !had.includes(item));
    // Only a correction that saw every new input: one from before the row was re-sent with them is the ledger's still.
    if (revistaCom.length && revistaCom.every((item) => saw.includes(item)) && revised) return withValores({ ...revised, source: "atualizada", revistaCom }, saw);
    return withValores({ mean: ledger.meanS, lo: ledger.loS, hi: ledger.hiS, source: "ledger", porque: ledger.details.porque ?? [], revistaCom: [] }, had);
  }
  if (!base) return null;
  if (revised) return withValores({ ...revised, source: "recurso", revistaCom: [] }, saw);
  return withValores({ mean: base.mean, lo: base.lo, hi: base.hi, porque: porqueOf(base.mean, baseTerms(base)), source: "recurso", revistaCom: [] }, null);
}

/** The rede model's ledger entries by time log id. Older models' rows (atual, estado, v3) and rows with no details are left out. */
export function ledgerByRep(entries: LedgerEntry[], logs: TimeLog[]): Map<string, LedgerEntry> {
  const byKey = new Map<string, LedgerEntry>();
  for (const entry of entries) {
    if (entry.model === MODELS.rede.id && Array.isArray(entry.details?.entradas)) byKey.set(repKey(entry.workoutId, entry.blockId, entry.athleteId, entry.repNumber), entry);
  }
  const out = new Map<string, LedgerEntry>();
  for (const log of logs) {
    const entry = byKey.get(repKey(log.workoutId, log.blockId, log.athleteId, log.repNumber));
    if (entry) out.set(log.id, entry);
  }
  return out;
}

/** The Worker's "screen" job: day base and current inputs of the reps on screen (same features as the training rows). */
export function screenReps(input: RowsInput, repIds: string[]): Record<string, ScreenRep> {
  const ids = new Set(repIds);
  const want = (row: TrainingRep) => ids.has(row.log.id);
  const { team } = appTeam(input.athletes, input.workouts, input.timeLogs, [], input.races ?? []);
  const base = baseDay(team, withGroupPrev(team, want));
  const features = redeFeatures({ team, plans: input.plans ?? [], races: input.raceSessions ?? [], base }, want);
  const out: Record<string, ScreenRep> = {};
  for (const id of ids) {
    const b = base.get(id);
    const f = features.get(id);
    if (b || f) out[id] = { base: b, entradas: entradasOf(f), valores: f && Array.from(redeVector(f)) };
  }
  return out;
}

/** Every rep on screen with a prediction. `conformal`: the model's, 1 with no model. */
export function screenPredictions(logs: TimeLog[], reps: Record<string, ScreenRep>, entries: LedgerEntry[], corrections: Correction[], conformal: number): Map<string, ScreenPrediction> {
  const ledger = ledgerByRep(entries, logs);
  const byRep = new Map(corrections.map((item) => [item.repId, item]));
  const out = new Map<string, ScreenPrediction>();
  for (const log of logs) {
    const rep = reps[log.id];
    const p = screenPrediction({ ledger: ledger.get(log.id), correction: byRep.get(log.id), base: rep?.base, conformal, dayInputs: rep?.entradas ?? [], valores: rep?.valores });
    if (p) out.set(log.id, p);
  }
  return out;
}
