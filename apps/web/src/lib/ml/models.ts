/*
 * The model ids, versions and champion choice, without the model code: the ledger and the ML config
 * (loaded by the timing grid) import this, so the grid's bundle doesn't carry the state-space model.
 */

/** Must equal V1_VERSION in v1.ts (not imported: v1.ts loads the model); ledger.test.ts checks it. */
const V1_VERSION = "1.0.1";

export const MODELS = {
  /** Band = ±1 residual SD: about 68 % nominal. */
  atual: { id: "atual", version: "1", label: "Modelo atual", nominal: 0.6826894921370859 },
  /** The frozen v1.0 (v1.ts): a new version is a new series in the ledger. */
  estado: { id: "estado", version: V1_VERSION, label: "Modelo de estado", nominal: 0.8 },
  /** v3.0 (v3.ts): the v1.0.1 with package 1, day horizon. Shadow only, never the champion; same 80 % interval as v1. */
  v3: { id: "v3", version: "3.0", label: "Modelo v3", nominal: 0.8 },
} as const;
export type ModelId = keyof typeof MODELS;

export const CHAMPION: ModelId = process.env.NEXT_PUBLIC_ML_CHAMPION === "estado" ? "estado" : "atual";
export const CHALLENGER: ModelId = CHAMPION === "atual" ? "estado" : "atual";
