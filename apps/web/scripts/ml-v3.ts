/*
 * v3.0 (docs/ml/pre-registo-v3.md, Adenda A2) sobre um Dataset da ponte do gerador 6.0 (ml/src/aquastats_ml/export6.py).
 * Escreve <out>_v3.csv (rep, mean, lo, hi no horizonte dia) e <out>_v3.meta.json (SHA-256 do v3.ts, reps, fugas do
 * v3.0 no dia, tempo), lidos por `python -m aquastats_ml.v3_site paridade`. Com --v1 escreve também as tabelas do
 * v1.0.1 no horizonte dia (<out>_reps.csv, <out>_pred.csv), de que o golden precisa (`v3_site golden`).
 *
 *   (apps/web) node --max-old-space-size=49152 --import tsx scripts/ml-v3.ts --dataset ../../.local/ml/g6/max-dn/5001.json --out ../../.local/ml/g6/v3/5001
 *
 * Só tune5 e o recorte do golden (Adenda A2: sem dev5; confirm5 é de uso único, no fim). Não escreve em runs.jsonl:
 * quem regista é o v3_site.py, depois de comparar.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkCausality, HORIZONS, teamData, type Dataset } from "../src/lib/ml/backtest";
import { EXPORT_PREDICTORS, mlTables, PRED_COLUMNS, REP_COLUMNS, toCsv } from "../src/lib/ml/ml-export";
import { V3 } from "../src/lib/ml/registry";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};
const datasetPath = flag("dataset");
const out = flag("out");
if (!datasetPath || !out) throw new Error("--dataset <json do export6.py> --out <prefixo>.");
if (/5[12]\d\d\.json$/.test(datasetPath)) throw new Error("Só tune5 ou o recorte do golden: dev5 e confirm5 não correm aqui.");

const t0 = performance.now();
const dataset = JSON.parse(readFileSync(resolve(datasetPath), "utf8")) as Dataset;
mkdirSync(dirname(resolve(out)), { recursive: true });
if (args.includes("--v1")) {
  const { reps, predictions } = mlTables(dataset, [HORIZONS.day], EXPORT_PREDICTORS.slice(0, 1));
  writeFileSync(`${out}_reps.csv`, toCsv(reps, [...REP_COLUMNS]));
  writeFileSync(`${out}_pred.csv`, toCsv(predictions, [...PRED_COLUMNS]));
}
const team = teamData(dataset);
const t1 = performance.now();
const predictions = V3.predict(team, HORIZONS.day);
const t2 = performance.now();
const violations = checkCausality(V3, team, HORIZONS.day);
const t3 = performance.now();
const lines = ["rep,mean,lo,hi"];
for (const [id, p] of predictions) lines.push(`${id},${p.mean},${p.lo ?? ""},${p.hi ?? ""}`);
writeFileSync(`${out}_v3.csv`, `${lines.join("\n")}\n`);
// O mesmo SHA-256 que o v3_site.py lê do blob em HEAD (fim de linha LF).
const source = readFileSync(join(__dirname, "..", "src", "lib", "ml", "v3.ts"), "utf8").replaceAll("\r\n", "\n");
const s = (a: number, b: number) => Math.round((b - a) / 100) / 10;
const meta = {
  v3Sha256: createHash("sha256").update(source).digest("hex"),
  reps: predictions.size,
  violations: violations.length,
  examples: violations.slice(0, 5),
  seconds: { read: s(t0, t1), v3: s(t1, t2), causality: s(t2, t3) },
};
writeFileSync(`${out}_v3.meta.json`, JSON.stringify(meta, null, 2));
console.log(JSON.stringify(meta));
