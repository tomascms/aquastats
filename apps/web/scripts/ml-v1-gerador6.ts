/*
 * Ponte v3 (Task 6, passo 0; docs/ml/pre-registo-v3.md, Adenda A1): corre o v1.0.1 congelado sobre o gerador 6.0
 * exportado por ml/src/aquastats_ml/export6.py e escreve as tabelas do harness (git-ignoradas, nunca commitadas).
 *
 *   (ml)       .venv/Scripts/python.exe -m aquastats_ml.export6 --seeds tune5 --out ../.local/ml/g6
 *   (apps/web) node --max-old-space-size=49152 --import tsx scripts/ml-v1-gerador6.ts --seeds tune5 --dir ../../.local/ml/g6/zona-dn --v1-only
 *
 * Lê <dir>/<semente>.json; escreve <dir>/<semente>_reps.csv, <dir>/<semente>_pred.csv e <dir>/manifest_<de>-<até>.json
 * (fugas do v1 no horizonte dia, tempo e memória). tune5 e dev5 (--only <semente> para medir uma). confirm5 só pela via
 * única: ml/scripts/confirmar_v3.py chama-a com --confirmacao-unica <token do seu "inicio"> (assertSingleConfirmation);
 * o ensaio desse script usa tune5 no mesmo modo, com --runs <runs.jsonl de rascunho>.
 * Uma linha em docs/ml/runs.jsonl antes de correr; uma linha "aborted" se falhar.
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { checkCausality, HORIZONS, teamData, type Dataset } from "../src/lib/ml/backtest";
import { EXPORT_PREDICTORS, mlTables, PRED_COLUMNS, REP_COLUMNS, SCHEMA_VERSION, toCsv } from "../src/lib/ml/ml-export";
import { V1 } from "../src/lib/ml/registry";
import { assertSeedsAllowed, assertSingleConfirmation, runRecord, V3_SEED_SETS } from "../src/lib/ml/runs";

/** SHA-256 do gerador6.py congelado (pré-registo v3 §1); outro valor invalida o pré-registo. */
const GERADOR6_SHA256 = "424dc1e548accbfb953553f74802d0117cee966de1fe0e3bd935c4cf76857e06";
const CHUNK = 200_000;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};

/** CSV aos blocos: um só `toCsv` com milhões de linhas passa o comprimento máximo de uma string do V8. */
function writeCsv<T extends Record<string, unknown>>(path: string, rows: T[], columns: (keyof T & string)[]) {
  const fd = openSync(path, "w");
  try {
    for (let i = 0; i === 0 || i < rows.length; i += CHUNK) {
      const csv = toCsv(rows.slice(i, i + CHUNK), columns);
      writeSync(fd, i === 0 ? csv : csv.slice(csv.indexOf("\n") + 1));
    }
  } finally {
    closeSync(fd);
  }
}

const set = flag("seeds") ?? "";
const unica = flag("confirmacao-unica");
const runsArg = flag("runs");
if (set === "confirm5" && unica === null) throw new Error("confirm5 (5201–5215) só corre pela via única ml/scripts/confirmar_v3.py (pré-registo v3 §8).");
if (set !== "tune5" && set !== "dev5" && set !== "confirm5") throw new Error("--seeds tune5|dev5 (confirm5 só com --confirmacao-unica).");
if (unica !== null && set === "dev5") throw new Error("--confirmacao-unica: confirm5, ou tune5 no ensaio do confirmar_v3.py.");
if (runsArg !== null && (unica === null || set !== "tune5")) throw new Error("--runs só no ensaio da confirmação (tune5 com --confirmacao-unica).");
assertSeedsAllowed(set, flag("spent-ok"));
const [from, to] = V3_SEED_SETS[set];
let seeds = Array.from({ length: to - from + 1 }, (_, i) => from + i);
const only = flag("only");
if (only !== null) {
  if (unica !== null) throw new Error("--confirmacao-unica corre o conjunto inteiro, sem --only.");
  if (!seeds.includes(Number(only))) throw new Error(`--only ${only} não pertence a ${set}.`);
  seeds = [Number(only)];
}
const dirArg = flag("dir");
if (!dirArg) throw new Error("--dir <pasta com <semente>.json do export6.py>.");
const dir = resolve(dirArg);
const predictors = args.includes("--v1-only") ? EXPORT_PREDICTORS.slice(0, 1) : EXPORT_PREDICTORS;
const horizons = [HORIZONS.rep, HORIZONS.day];

let root = process.cwd();
while (!existsSync(join(root, "apps")) || !existsSync(join(root, "docs"))) {
  if (dirname(root) === root) throw new Error("Raiz do repositório não encontrada.");
  root = dirname(root);
}
const realRuns = join(root, "docs", "ml", "runs.jsonl");
const runsPath = runsArg === null ? realRuns : resolve(runsArg);
if (runsArg !== null && runsPath.toLowerCase() === realRuns.toLowerCase()) throw new Error("o ensaio usa um runs.jsonl de rascunho, nunca o real.");
if (unica !== null) assertSingleConfirmation(existsSync(runsPath) ? readFileSync(runsPath, "utf8").split("\n") : [], set, seeds, unica);
const generatorSha256 = createHash("sha256").update(readFileSync(join(root, "ml", "src", "aquastats_ml", "gerador6.py"))).digest("hex");
if (generatorSha256 !== GERADOR6_SHA256) throw new Error(`gerador6.py mudou (${generatorSha256}): o pré-registo v3 fica inválido.`);
const sh = (cmd: string) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
const git = { commit: sh("git rev-parse HEAD"), dirty: sh("git status --porcelain") !== "" };
const save = `ml-v1-gerador6:${basename(dir)}`;
const record = { ...runRecord({ ...git, generator: "6.0", generatorSha256, seedSet: set, seeds, node: process.version, args, save }), predictors: predictors.map((p) => p.label) };
appendFileSync(runsPath, `${JSON.stringify(record)}\n`);
try {
  const perSeed = [];
  for (const seed of seeds) {
    const t0 = performance.now();
    const dataset = JSON.parse(readFileSync(join(dir, `${seed}.json`), "utf8")) as Dataset;
    const t1 = performance.now();
    const { reps, predictions } = mlTables(dataset, horizons, predictors);
    const t2 = performance.now();
    // (g) do pré-registo: o teste de fuga do v1 sobre exatamente os dados exportados (o harness Python não o corre).
    const violations = checkCausality(V1, teamData(dataset), HORIZONS.day);
    const t3 = performance.now();
    writeCsv(join(dir, `${seed}_reps.csv`), reps, [...REP_COLUMNS]);
    writeCsv(join(dir, `${seed}_pred.csv`), predictions, [...PRED_COLUMNS]);
    const s = (a: number, b: number) => Math.round((b - a) / 100) / 10;
    const info = {
      seed,
      reps: reps.length,
      predictions: predictions.length,
      timeLogs: dataset.timeLogs.length,
      races: dataset.races?.length ?? 0,
      violations: violations.length,
      examples: violations.slice(0, 5),
      seconds: { read: s(t0, t1), mlTables: s(t1, t2), causality: s(t2, t3), write: s(t3, performance.now()) },
      maxRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
    };
    console.log(JSON.stringify(info));
    perSeed.push(info);
  }
  const manifest = { schemaVersion: SCHEMA_VERSION, schema: { reps: REP_COLUMNS, pred: PRED_COLUMNS }, ...record, horizons: horizons.map((h) => h.name), perSeed };
  writeFileSync(join(dir, `manifest_${seeds[0]}-${seeds[seeds.length - 1]}.json`), JSON.stringify(manifest, null, 2));
} catch (error) {
  // Na confirmação só o nome do erro (como o `aborted` do confirmar_v3.py): o texto pode trazer dados das sementes.
  const reason = unica === null ? String(error).slice(0, 200) : error instanceof Error ? error.name : typeof error;
  appendFileSync(runsPath, `${JSON.stringify({ ...record, status: "aborted", reason })}\n`);
  throw error;
}
