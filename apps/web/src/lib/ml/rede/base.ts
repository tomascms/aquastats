import type { TrainingRep } from "../../training-context";
import type { TeamData } from "../backtest";
import { runV1Pipeline } from "../pipeline";
import { package1For } from "../production";
import type { ForecastTerms } from "../state-model";

/** Version of this base (v1.0.1 + v3's package 1): rows and models of another base are never mixed (rede.py). */
export const REDE_BASE_VERSION = "1.0.1+p1";

/** The base prediction (v1 + package 1, day horizon) of a rep already swum, as the rede model's reference. */
export type BaseDay = { mean: number; lo: number; hi: number; terms: ForecastTerms; logSd: number };

export function baseDay(team: TeamData, want: (row: TrainingRep) => boolean): Map<string, BaseDay> {
  const { raw, calibrated } = runV1Pipeline(team);
  const out = new Map<string, BaseDay>();
  for (const [id, p] of package1For(team, raw, calibrated, want)) {
    const forecast = raw.get(id);
    if (!forecast || p.lo == null || p.hi == null) continue;
    out.set(id, { mean: p.mean, lo: p.lo, hi: p.hi, terms: p.terms ?? forecast.terms, logSd: forecast.logSd });
  }
  return out;
}
