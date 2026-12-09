/** Reproducibility of backtest runs: spent-seed refusal and the record appended to docs/ml/runs.jsonl. No I/O. */
export const SPENT_SEED_SETS: Readonly<Record<string, string>> = {
  confirm: "4001–4015, confirmação v1",
  confirm5: "5201–5215, confirmação v3",
  confirm7: "23001–24000, confirmação v4",
  fatigue: "2001–2015",
  g4confirm: "6201–6215",
  v2confirm: "8001–8015, confirmação v2",
};

/** v2 seed ranges, inclusive (pre-registration, docs/ml/experiments.md §4). Single source for the T29 exporter. */
export const V2_SEED_SETS = { tune: [7001, 7005], dev: [7101, 7115], confirm: [8001, 8015] } as const;

/** v3 seed ranges (generator 6.0, docs/ml/pre-registo-v3.md §2); confirm5 spent (SPENT_SEED_SETS). Mirrored by SEED_SETS in ml/src/aquastats_ml/seeds.py. */
export const V3_SEED_SETS = { tune5: [5001, 5005], dev5: [5101, 5115], confirm5: [5201, 5215] } as const;

/** v4 seed ranges (tournament in simulated clubs, approved by the owner 2026-11-27); confirm7 is single-use. Mirrored by SEED_SETS in seeds.py. */
export const V4_SEED_SETS = { tune7: [20001, 20200], dev7: [21001, 22000], confirm7: [23001, 24000] } as const;

/** Spent seeds never decide anything; re-running them needs `--spent-ok "<reason>"` (≥ 10 characters). */
export function assertSeedsAllowed(seedSet: string, spentOk: string | null): void {
  const spent = SPENT_SEED_SETS[seedSet];
  if (!spent) return;
  if (spentOk === null) throw new Error(`Sementes gastas (${seedSet}: ${spent}); não decidem nada. Para reproduzir, passe --spent-ok "<motivo>".`);
  if (spentOk.trim().length < 10) throw new Error(`--spent-ok exige um motivo com pelo menos 10 caracteres (${seedSet}).`);
}

/** Voided confirm7 attempt ("date|status"), docs/ml/pre-registo-v4.md addendum 2026-11-30. Mirrors CONFIRM7_ANULADAS in seeds.py. */
const CONFIRM7_ANULADAS: ReadonlySet<string> = new Set(["2026-11-30T21:29:31.940Z|inicio", "2026-11-30T21:29:33.452Z|aborted"]);

/**
 * Single confirmation (pre-registration v3 §8, F18): the bridge runs `seedSet` in `--confirmacao-unica` mode only when
 * the log (`lines` of runs.jsonl) has exactly one line touching those seeds, the `inicio` that ml/scripts/confirmar_v3.py
 * wrote with this `token`. The bridge's own record is a second such line, so it can never run twice.
 */
export function assertSingleConfirmation(lines: string[], seedSet: string, seeds: number[], token: string): void {
  const touching = lines
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as { seedSet?: string; seeds?: number[]; kind?: string; status?: string; token?: string; date?: string; experiment?: string; fase?: string })
    .filter((r) => !(r.experiment === "v4-B" && r.fase === "confirm7" && CONFIRM7_ANULADAS.has(`${r.date}|${r.status}`)))
    .filter((r) => r.seedSet === seedSet || (r.seeds ?? []).some((s) => seeds.includes(s)));
  const [r] = touching;
  if (touching.length !== 1 || r.kind !== "confirmacao" || r.status !== "inicio" || r.token !== token)
    throw new Error(`${seedSet}: a ponte corre uma vez, só logo a seguir ao "inicio" de ml/scripts/confirmar_v3.py com este token (${touching.length} linhas destas sementes no registo).`);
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
