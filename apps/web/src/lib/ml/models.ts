/*
 * The model id and version, without the model code: the ledger and the ML config (loaded by the timing grid) import this,
 * so the grid's bundle doesn't carry the model. One model only (spec §6.8): no champion, no shadows.
 */

export const MODELS = {
  /** The network model (spec §6.3): the base × exp(the trees' leaves), with the base's interval × the conformal factor. */
  rede: { id: "rede", version: "1.0", label: "Modelo da rede", nominal: 0.8 },
} as const;
export type ModelId = keyof typeof MODELS;
