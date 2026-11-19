import { evaluationRows, dayNumber, HORIZONS, teamData, type Dataset, type Horizon, type Predictor } from "./backtest";
import { calibrated } from "./calibration";
import { stateModelPredictor } from "./predictors";
import { fpnCategory } from "./realism";
import { V1 } from "./registry";
import { DEFAULT_OPTIONS } from "./state-model";
import { V1_CALIBRATION, V1_OPTIONS, V1_VERSION } from "./v1";
import { expectedTimes } from "../coach-analysis";

/*
 * Tables for the offline ML harness (ml/): one row per plausible rep and one per (rep, predictor, horizon).
 * Features are past-only: nothing dated on or after the rep's day reaches them. No I/O here (CLI: scripts/export-synthetic.ts --ml).
 */

export type RepRow = {
  id: string;
  data: string;
  atleta: string;
  sexo: string;
  escalão: string;
  grupo: string;
  distância: number;
  estilo: string;
  piscina: string;
  intensidade: string;
  timeS: number;
  /** Synthetic truth: the time the athlete would do in the real conditions, and the "should do" capacity. */
  verdade: number | null;
  capacidade: number | null;
  /** Metres trained in the 7 days before this day. */
  carga7dM: number;
  historicoGrupo: number;
  semanasHistorico: number;
  /** "Should do": the coach screen's expected time, from earlier days only (null when it has none). */
  deviaFazer: number | null;
  plausible: boolean;
  /** Without a typing error (synthetic only). */
  limpa: boolean;
};

/** Output contract for the Python harness (docs/ml/exportacao-tabelas.md); bump on any change to either column list. */
export const SCHEMA_VERSION = 1;
export const REP_COLUMNS = ["id", "data", "atleta", "sexo", "escalão", "grupo", "distância", "estilo", "piscina", "intensidade", "timeS", "verdade", "capacidade", "carga7dM", "historicoGrupo", "semanasHistorico", "deviaFazer", "plausible", "limpa"] as const satisfies readonly (keyof RepRow)[];
export const PRED_COLUMNS = ["rep", "preditor", "horizonte", "mean", "lo", "hi", "sd", "df", "factors"] as const satisfies readonly (keyof PredRow)[];

export type PredRow = { rep: string; preditor: string; horizonte: string; mean: number; lo: number | null; hi: number | null; sd: number | null; df: number | null; factors: string | null };

const ablation = (name: string, change: Partial<typeof V1_OPTIONS>, calibration = V1_CALIBRATION) => calibrated(stateModelPredictor({ ...V1_OPTIONS, ...change }, name), `${name} + qualidade + conformal`, calibration);

/** v1.0.1 and the ablations the harness needs for attribution: each accepted change (E2, E3, E6, E12) removed on its own. */
export const EXPORT_PREDICTORS: { label: string; predictor: Predictor }[] = [
  { label: `v${V1_VERSION}`, predictor: V1 },
  { label: "v1 sem E2", predictor: ablation("v1 sem E2", { primaryStroke: false }) },
  { label: "v1 sem E3", predictor: ablation("v1 sem E3", { races: false }) },
  { label: "v1 sem E6", predictor: ablation("v1 sem E6", {}, { scale: "model" }) },
  {
    label: "v1 sem E12",
    predictor: ablation("v1 sem E12", {
      fatigueGrid: DEFAULT_OPTIONS.fatigueGrid,
      fatigueNoVolume: DEFAULT_OPTIONS.fatigueNoVolume,
      fatigueMinSets: DEFAULT_OPTIONS.fatigueMinSets,
      breakCalibration: DEFAULT_OPTIONS.breakCalibration,
    }),
  },
];

export const seasonEnd = (date: string) => Number(date.slice(0, 4)) + (Number(date.slice(5, 7)) >= 8 ? 1 : 0);

/** `predictors`: subconjunto de EXPORT_PREDICTORS (p. ex. só o v1.0.1 nas corridas de seleção da ponte v3); por omissão, todos. */
export function mlTables(dataset: Dataset, horizons: Horizon[] = [HORIZONS.rep, HORIZONS.day], predictors = EXPORT_PREDICTORS): { reps: RepRow[]; predictions: PredRow[] } {
  const team = teamData(dataset);
  const evals = evaluationRows(team, dataset);
  const expected = new Map<string, number>();
  for (const rows of team.rows.values()) for (const [id, e] of expectedTimes(rows)) expected.set(id, e.targetS);

  const reps = evals.map(({ row, athleteId, groupHistory, weeksOfHistory, clean }): RepRow => {
    const athlete = team.athletes.get(athleteId)!;
    const day = dayNumber(row.date);
    let carga = 0;
    for (const [date, load] of team.load.get(athleteId) ?? []) {
      const d = dayNumber(date);
      if (d < day && d >= day - 7) carga += load.meters;
    }
    const truth = dataset.truth?.get(row.log.id);
    return {
      id: row.log.id,
      data: row.date,
      atleta: athleteId,
      sexo: athlete.gender ?? "",
      escalão: athlete.dateOfBirth && athlete.gender ? fpnCategory(Number(athlete.dateOfBirth.slice(0, 4)), athlete.gender as "M" | "F", seasonEnd(row.date)) : "",
      grupo: athlete.group,
      distância: row.distanceM,
      estilo: row.stroke,
      piscina: row.course,
      intensidade: row.intensity,
      timeS: row.timeS,
      verdade: truth?.expectedS ?? null,
      capacidade: truth?.capacityS ?? null,
      carga7dM: carga,
      historicoGrupo: groupHistory,
      semanasHistorico: weeksOfHistory,
      deviaFazer: expected.get(row.log.id) ?? null,
      plausible: true,
      limpa: clean,
    };
  });

  const predictions: PredRow[] = [];
  for (const { label, predictor } of predictors) {
    for (const horizon of horizons) {
      const out = predictor.predict(team, horizon);
      for (const rep of reps) {
        const p = out.get(rep.id);
        if (!p) continue;
        // factors: the state model's log-time terms as a JSON object (structural, form, returnDeficit, day, session, set).
        predictions.push({ rep: rep.id, preditor: label, horizonte: horizon.name, mean: p.mean, lo: p.lo ?? null, hi: p.hi ?? null, sd: p.sd ?? null, df: p.df ?? null, factors: p.terms ? JSON.stringify(p.terms) : null });
      }
    }
  }
  return { reps, predictions };
}

/** The confirmation seeds (8001–8015) are single use: refuse once runs.jsonl records a v2 confirmation export. */
export function assertConfirmOnce(runsJsonl: string): void {
  for (const line of runsJsonl.split("\n")) {
    if (!line.trim()) continue;
    if ((JSON.parse(line) as { seedSet?: string }).seedSet === "v2confirm") throw new Error("Sementes de confirmação v2 (8001–8015) são de uso único e já foram usadas (runs.jsonl: v2confirm).");
  }
}

const cell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function toCsv<T extends Record<string, unknown>>(rows: T[], columns: (keyof T & string)[] = rows.length ? (Object.keys(rows[0]) as (keyof T & string)[]) : []): string {
  return [columns.join(","), ...rows.map((row) => columns.map((c) => cell(row[c])).join(","))].join("\n") + "\n";
}
