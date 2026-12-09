import type { TrainingRep } from "../../training-context";
import type { TeamData } from "../backtest";
import { MODELS } from "../models";
import { withFallbacks, type AppPrediction } from "../production";
import type { BaseDay } from "./base";
import { NO_GYM, REDE_GENERAL, REDE_HEALTH, redeFeatures, redeVector, type RedeFeatureRow, type RedeInput } from "./features";
import { isSwum } from "./rows";
import { attribute, evaluate, type RedeModel } from "./trees";

/*
 * The network model's day prediction on the device (spec §6.3): mean = base × exp(sum of the trees' leaves); interval =
 * the base's, its log half-widths around the base mean × the model's conformal factor, around the new mean (predict_b in
 * ml/src/aquastats_ml/v4_b.py). Off (ML_REDE=off), with no model, or if the trees give no finite answer: the base. A rep
 * with no base: the habitual with no interval (withFallbacks). Both with camada "base".
 */

export type Entrada = "sono" | "recuperacao" | "ginasio";
/** Up to 3 contributions, largest |c| (log) first, in seconds of the final mean: mean·(1 − exp(−c)). */
export type Porque = { key: string; seconds: number }[];
export type RedePrediction = AppPrediction & { camada: "rede" | "base"; modelo: string | null; entradas: Entrada[]; porque: Porque };
/** What the ledger keeps of a prediction (ledger.ts). */
export type RedeDetails = Pick<RedePrediction, "camada" | "modelo" | "entradas" | "porque">;

const BASE_TERMS = ["form", "returnDeficit", "day", "set"] as const;
const SLEEP = REDE_HEALTH.indexOf("sleepDelta");
const RECOVERY = REDE_HEALTH.indexOf("recoveryDelta");
const GYM = REDE_GENERAL.indexOf("gymType");

/** The day's inputs the athlete had, read from the rep's own feature row. A gym counts only when logged: a wellness entry
 * with no gym (gymType NO_GYM) is not one, so a gym added later can revise the prediction (spec §6.7). */
export function entradasOf(f: RedeFeatureRow | undefined): Entrada[] {
  if (!f) return [];
  const out: Entrada[] = [];
  if (Number.isFinite(f.health[SLEEP])) out.push("sono");
  if (Number.isFinite(f.health[RECOVERY])) out.push("recuperacao");
  if (Number.isFinite(f.general[GYM]) && f.general[GYM] !== NO_GYM) out.push("ginasio");
  return out;
}

export function porqueOf(mean: number, contributions: [string, number][]): Porque {
  return contributions
    .filter(([, c]) => c !== 0 && Number.isFinite(c))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 3)
    .map(([key, c]) => ({ key, seconds: mean * (1 - Math.exp(-c)) }));
}

/** The base's own factors (log), for the porque. */
export const baseTerms = (b: BaseDay) => BASE_TERMS.map((key): [string, number] => [key, b.terms[key]]);

/** base·exp(c), with the base's log half-widths × conformal around it; null unless all three are positive. */
export function aroundBase(b: BaseDay, c: number, conformal: number): { mean: number; lo: number; hi: number } | null {
  const mean = b.mean * Math.exp(c);
  const lo = mean * Math.exp(-Math.log(b.mean / b.lo) * conformal);
  const hi = mean * Math.exp(Math.log(b.hi / b.mean) * conformal);
  return [mean, lo, hi].every(positive) ? { mean, lo, hi } : null;
}

export const positive = (value: number) => Number.isFinite(value) && value > 0;

/**
 * `want` plus the swum reps of each wanted rep's group on that group's last earlier day with a swum rep: the base map must
 * hold them, or grpPrev is always NaN (Ruling 12). Swum = what the training rows hold (rows.ts `isSwum`).
 * ponytail: if the base has no rep of that day, grpPrev is NaN where training would look a day further back (rare: the
 * base answers every swum rep past an athlete's first days).
 */
export function withGroupPrev(team: TeamData, want: (row: TrainingRep) => boolean): (row: TrainingRep) => boolean {
  const groupOf = (id: string) => team.athletes.get(id)?.group ?? "";
  const wanted = new Map<string, Set<string>>();
  const swum = new Map<string, Set<string>>();
  for (const [id, rows] of team.rows) {
    const group = groupOf(id);
    for (const row of rows) {
      if (want(row)) wanted.set(group, (wanted.get(group) ?? new Set<string>()).add(row.date));
      if (isSwum(row)) swum.set(group, (swum.get(group) ?? new Set<string>()).add(row.date));
    }
  }
  const previous = new Set<string>();
  for (const [group, dates] of wanted) {
    const days = [...(swum.get(group) ?? [])].sort();
    for (const date of dates) {
      const last = days.filter((day) => day < date).at(-1);
      if (last) previous.add(`${group}|${last}`);
    }
  }
  return (row) => want(row) || (isSwum(row) && previous.has(`${groupOf(row.log.athleteId)}|${row.date}`));
}

/** The prediction of every rep `want` picks. `input.base`: built with `withGroupPrev(team, want)`. Never throws without a model. */
export function predictRede(input: RedeInput, model: RedeModel | null, enabled: boolean, want: (row: TrainingRep) => boolean): Map<string, RedePrediction> {
  const rede = enabled ? model : null;
  const features = redeFeatures(input, want);
  const primary = new Map<string, RedePrediction>();
  for (const [id, f] of features) {
    const b = input.base.get(id);
    if (!b || ![b.mean, b.lo, b.hi].every(positive)) continue;
    const terms = baseTerms(b);
    const entradas = entradasOf(f);
    const common = { nominal: MODELS.rede.nominal, model: "rede" as const, factors: [], newKind: false, entradas };
    primary.set(id, { ...common, mean: b.mean, lo: b.lo, hi: b.hi, camada: "base", modelo: null, porque: porqueOf(b.mean, terms) });
    if (!rede) continue;
    const x = redeVector(f);
    const p = aroundBase(b, evaluate(rede, x), rede.conformal);
    if (!p) continue;
    const contrib = attribute(rede, x);
    const porque = porqueOf(p.mean, [...terms, ...rede.columns.map((key, i): [string, number] => [key, contrib[i]])]);
    primary.set(id, { ...common, ...p, camada: "rede", modelo: rede.modelo, porque });
  }
  const out = new Map<string, RedePrediction>();
  for (const [id, p] of withFallbacks(input.team, primary, want)) {
    out.set(id, primary.get(id) ?? { ...p, camada: "base", modelo: null, entradas: entradasOf(features.get(id)), porque: [] });
  }
  return out;
}
