import type { TrainingRep } from "../training-context";

/*
 * A written time is an interval: coaches truncate, so "31" is [31, 32) and "31,4" is [31.40, 31.50) (owner, 03/12).
 * Hundredths count as exact: the most the app records.
 */

/** Width (s) of the interval a written time stands for: whole seconds 1, tenths 0.1, hundredths (or absent) 0. */
export function precisionWidthS(precisionCs?: number): number {
  return precisionCs === 100 ? 1 : precisionCs === 10 ? 0.1 : 0;
}

/** Log-time variance of a uniform over that interval, (L / √12 / time)²; exactly 0 for an exact time. */
export function precisionVarLog(row: Pick<TrainingRep, "precisionS" | "timeS">): number {
  return row.precisionS ? (row.precisionS / Math.sqrt(12) / row.timeS) ** 2 : 0;
}

/** Weight of a rep in a fit whose own log-variance is `s2`: s2 / (s2 + v_p); exactly 1 for an exact time. */
export function precisionWeight(row: Pick<TrainingRep, "precisionS" | "timeS">, s2: number): number {
  const vp = precisionVarLog(row);
  return vp ? s2 / (s2 + vp) : 1;
}
