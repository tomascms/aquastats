/** Reproducibility of backtest runs: spent-seed refusal and the record appended to docs/ml/runs.jsonl. No I/O. */
export const SPENT_SEED_SETS: Readonly<Record<string, string>> = {
  confirm: "4001–4015, confirmação v1",
  dev: "7101–7115, desenvolvimento v2",
  fatigue: "2001–2015",
  g4confirm: "6201–6215",
  v2confirm: "8001–8015, confirmação v2",
};

/** v2 seed ranges, inclusive (pre-registration, docs/ml/experiments.md §4). Single source for the T29 exporter. */
export const V2_SEED_SETS = { tune: [7001, 7005], dev: [7101, 7115], confirm: [8001, 8015] } as const;

/** v3 seed ranges (generator 6.0, docs/ml/pre-registo-v3.md §2). Not spent; mirrored by SEED_SETS in ml/src/aquastats_ml/seeds.py. */
export const V3_SEED_SETS = { tune5: [5001, 5005], dev5: [5101, 5115], confirm5: [5201, 5215] } as const;

/** Spent seeds never decide anything; re-running them needs `--spent-ok "<reason>"` (≥ 10 characters). */
export function assertSeedsAllowed(seedSet: string, spentOk: string | null): void {
  const spent = SPENT_SEED_SETS[seedSet];
  if (!spent) return;
  if (spentOk === null) throw new Error(`Sementes gastas (${seedSet}: ${spent}); não decidem nada. Para reproduzir, passe --spent-ok "<motivo>".`);
  if (spentOk.trim().length < 10) throw new Error(`--spent-ok exige um motivo com pelo menos 10 caracteres (${seedSet}).`);
}

export type RunRecord = {
  date: string;
  commit: string;
  dirty: boolean;
  generator: string;
  generatorSha256: string;
  seedSet: string;
  seeds: number[];
  node: string;
  args: string[];
  save: string;
  spentOk?: string;
  /** SHA-256 of the realism battery code (src/lib/ml/realism.ts), for realism runs. */
  realismSha256?: string;
  /** Set only for an attempt that wrote no result (e.g. out of memory), with why. */
  status?: "aborted";
  reason?: string;
};

export function runRecord(input: Omit<RunRecord, "date">, now: Date = new Date()): RunRecord {
  return { date: now.toISOString(), ...input };
}
