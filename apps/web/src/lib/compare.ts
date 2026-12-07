import type { RepState } from "./explained-times";

export type Band = { lo: number; hi: number };

/** The usual ±1 %. */
export const habitualBand = (levelS: number): Band => ({ lo: levelS * 0.99, hi: levelS * 1.01 });

/** The written interval [lowS, lowS + widthS] against the band: slower only if all of it is above, faster only if all of it is below. */
export function classify(lowS: number, widthS: number, band: Band): RepState {
  if (lowS > band.hi) return "slower";
  if (lowS + widthS <= band.lo) return "faster";
  return "normal";
}
