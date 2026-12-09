import { tx, type MessageKey } from "@/i18n";
import { MIN_FACTOR_SUPPORT, type FactorShare, type LearnedEffect, type RepExplanation } from "../../explanation-types";
import type { TrainingRep } from "../../training-context";
import type { BaseDay } from "./base";
import { REDE_COLUMNS, REDE_GENERAL, redeVector, type RedeFeatureRow } from "./features";
import { FRASE } from "./frases";
import type { ScreenPrediction, ScreenRep } from "./screen";
import { attribute, type RedeModel } from "./trees";

/*
 * "Tempos explicados" and the race story on the rede model's explanation (spec §6.8), in the old split's types.
 * - Level: the base's structural level, base.mean·exp(−Σ its other terms): what this kind of rep costs the athlete before
 *   the day's state, as the old split's level was (the usual time of equal reps, before context).
 * - Factors, in log: the base's other terms (form, return, day, session, set) and the rede keys the screen's porque names.
 *   The rest of the rede's correction c = log(expected / base.mean), and any factor seen in fewer than 8 earlier reps, is
 *   one neutral share, never a named factor. A ledger prediction keeps no correction of its own, so its difference from
 *   today's base is part of c: the keys its porque named stay named, the rest is neutral.
 * - Seconds: the log shares in proportion, so level + Σ seconds = expected.
 * Factors are keyed by their phrase (frases.ts): a base term and its rede column, or two columns that read the same, are
 * one factor, as in the A1 table.
 */

/** The share of the model's expectation that no named factor covers. */
export const OTHER: MessageKey = "outros fatores do modelo";

const BASE_TERMS = ["form", "returnDeficit", "day", "session", "set"] as const;
const COLUMN = new Map<string, number>(REDE_COLUMNS.map((name, i) => [name, i]));
const phraseOf = (column: string): MessageKey | undefined => FRASE[column as keyof typeof FRASE];

type Share = { log: number; support: number };
function addShare(shares: Map<MessageKey, Share>, key: MessageKey, log: number, support: number) {
  const known = shares.get(key);
  if (!known) shares.set(key, { log, support });
  else {
    known.log += log;
    known.support = Math.min(known.support, support);
  }
}

type Inputs = { base: Map<string, BaseDay>; features: Map<string, RedeFeatureRow> };
const inputsOf = new WeakMap<Record<string, ScreenRep>, Inputs>();

/** The day base and feature row of each rep the screen job ("screen", in the Worker) gave; once per job result (the meet
 * page reads one job's reps for every athlete's card). */
export function screenInputs(reps: Record<string, ScreenRep>): Inputs {
  const known = inputsOf.get(reps);
  if (known) return known;
  const out: Inputs = { base: new Map(), features: new Map() };
  for (const [id, rep] of Object.entries(reps)) {
    if (rep.base) out.base.set(id, rep.base);
    if (rep.valores) out.features.set(id, { general: Float32Array.from(rep.valores.slice(0, REDE_GENERAL.length)), health: Float32Array.from(rep.valores.slice(REDE_GENERAL.length)) });
  }
  inputsOf.set(reps, out);
  return out;
}

/** Per date: the athlete's reps on earlier dates, and how many of them had each column defined. */
function supportBefore(rows: TrainingRep[], features: Map<string, RedeFeatureRow>): Map<string, { reps: number; defined: Int32Array }> {
  const out = new Map<string, { reps: number; defined: Int32Array }>();
  const defined = new Int32Array(REDE_COLUMNS.length);
  let reps = 0;
  for (const row of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!out.has(row.date)) out.set(row.date, { reps, defined: defined.slice() });
    reps += 1;
    const f = features.get(row.log.id);
    if (f) redeVector(f).forEach((v, j) => (defined[j] += Number.isFinite(v) ? 1 : 0));
  }
  return out;
}

/**
 * The screen's prediction of each rep of one athlete, split into level + factors. A rep with no screen prediction, no
 * 80 % interval or no day base is not explained (Ruling 43). `rows`: the athlete's reps, earlier ones included for support.
 */
export function explainRede(rows: TrainingRep[], screen: Map<string, ScreenPrediction>, base: Map<string, BaseDay>, features: Map<string, RedeFeatureRow>): Map<string, RepExplanation> {
  const before = supportBefore(rows, features);
  const out = new Map<string, RepExplanation>();
  for (const row of rows) {
    const p = screen.get(row.log.id);
    const b = base.get(row.log.id);
    if (!p || p.lo == null || p.hi == null || !b || !(p.mean > 0) || !(b.mean > 0)) continue;
    const { reps, defined } = before.get(row.date)!;
    const levelS = b.mean * Math.exp(-BASE_TERMS.reduce((sum, key) => sum + b.terms[key], 0));
    const named: [string, number][] = BASE_TERMS.map((key) => [`f_${key}`, b.terms[key]]);
    let other = Math.log(p.mean / b.mean);
    for (const { key, seconds } of p.porque) {
      const c = -Math.log1p(-seconds / p.mean); // porqueOf: seconds = mean·(1 − exp(−c))
      if (!COLUMN.has(key) || !Number.isFinite(c)) continue; // the base's keys come from its terms
      named.push([key, c]);
      other -= c;
    }
    const shares = new Map<MessageKey, Share>();
    for (const [column, log] of named) {
      const support = defined[COLUMN.get(column)!];
      const key = phraseOf(column);
      if (key && support >= MIN_FACTOR_SUPPORT) addShare(shares, key, log, support);
      else other += log;
    }
    addShare(shares, OTHER, other, reps);
    const total = [...shares.values()].reduce((sum, share) => sum + share.log, 0);
    if (!Number.isFinite(total) || !Number.isFinite(levelS)) continue;
    // Seconds per unit of log: (expected − level) / total, which tends to the level when the shares cancel out.
    const perLog = total ? (levelS * Math.expm1(total)) / total : levelS;
    const factors: FactorShare[] = [...shares]
      .filter(([, share]) => share.log !== 0)
      .map(([key, share]) => ({ key, label: tx(key), seconds: share.log * perLog, pct: (share.log * perLog * 100) / levelS, support: share.support }));
    out.set(row.log.id, { levelS, factors, expectedS: p.mean, actualS: row.timeS, marginS: (p.hi - p.lo) / 2 });
  }
  return out;
}

/**
 * What the network model has learned of this athlete: each column's mean contribution (trees.attribute) over the
 * athlete's reps where it is defined, as a % of the time. Columns seen in fewer than 8 reps are not named.
 */
export function learnedRede(rows: TrainingRep[], model: RedeModel, features: Map<string, RedeFeatureRow>): { effects: LearnedEffect[]; n: number } {
  const sums = new Float64Array(model.columns.length);
  const counts = new Int32Array(model.columns.length);
  let n = 0;
  for (const row of rows) {
    const f = features.get(row.log.id);
    if (!f) continue;
    const x = redeVector(f);
    const contribution = attribute(model, x);
    n += 1;
    contribution.forEach((c, j) => {
      if (!Number.isFinite(x[j])) return;
      sums[j] += c;
      counts[j] += 1;
    });
  }
  const shares = new Map<MessageKey, Share>();
  model.columns.forEach((name, j) => {
    const key = phraseOf(name);
    if (key && counts[j] >= MIN_FACTOR_SUPPORT) addShare(shares, key, sums[j] / counts[j], counts[j]);
  });
  const effects = [...shares].filter(([, share]) => share.log !== 0).map(([key, share]) => ({ key, label: tx(key), pct: Math.expm1(share.log) * 100, support: share.support }));
  return { effects, n };
}
