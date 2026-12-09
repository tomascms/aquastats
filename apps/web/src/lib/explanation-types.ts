/** What "Tempos explicados" and the race story read of a model's explanation (lib/ml/rede/explain.ts). */

export type LearnedEffect = {
  key: string;
  label: string;
  /** Change in time, in % (negative = faster). */
  pct: number;
  support: number;
};

export type FactorShare = {
  key: string;
  label: string;
  /** Share of the level, in % (negative = faster). */
  pct: number;
  seconds: number;
  /** Earlier reps where the factor was present (what it was learned from). */
  support: number;
};

export type RepExplanation = {
  levelS: number;
  /** level + Σ seconds = expectedS exactly. */
  factors: FactorShare[];
  expectedS: number;
  actualS: number;
  /** Half-width of the 80 % interval the screen shows, in seconds. */
  marginS: number;
};

export const MIN_FACTOR_SUPPORT = 8;
