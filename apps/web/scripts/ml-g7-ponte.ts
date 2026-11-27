/*
 * Ponte g7 (torneio v4): lê os clubes observáveis do gerador 7 (<dir>/<conjunto>/<semente>.json), corre v1.0.1, v3.0,
 * último valor e v4.0 e escreve, ao lado, <semente>_reps.csv, <semente>_pred.csv, <semente>_ctx.csv e manifest_<de>-<até>.json
 * (fugas de cada preditor, segundos e pico de memória por clube). Tabelas git-ignoradas, nunca commitadas.
 *
 *   node --max-old-space-size=49152 --import tsx scripts/ml-g7-ponte.ts --conjunto tune7 --sementes 20001-20003 --dir ../../.local/ml/g7/obs
 *   [--preditores v1,v3,ultimo,v4] [--hyper '<json parcial do V4Hyper>'] [--confirmacao-unica <token>]
 *
 * Antes de correr verifica o SHA-256 dos .py da pasta selada (--selado, por omissão $AQUASTATS_G7_SELADO) contra
 * --sha-file (docs/ml/gerador-7.sha256). Só lê bytes para o hash. O caminho selado nunca se grava: passe-o pelo ambiente.
 * Uma linha em runs.jsonl (--runs) antes de correr; uma "aborted" se falhar. confirm7 só com --confirmacao-unica.
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkCausality, checkSessionLeak, HORIZONS, sessionKey, teamData, type Dataset, type Predictor } from "../src/lib/ml/backtest";
import { calibrated } from "../src/lib/ml/calibration";
import { mlTables, PRED_COLUMNS, REP_COLUMNS, SCHEMA_VERSION, toCsv } from "../src/lib/ml/ml-export";
import { lastValuePredictor } from "../src/lib/ml/predictors";
import { V1, V3 } from "../src/lib/ml/registry";
import { assertSingleConfirmation, runRecord, V4_SEED_SETS } from "../src/lib/ml/runs";
import { V1_CALIBRATION } from "../src/lib/ml/v1";
import { v4Base } from "../src/lib/ml/v4";
import { CONTEXT_COLUMNS, contextOf, groupLoad7 } from "../src/lib/ml/v4/features";
import { V4_DEFAULT_HYPER, type V4Hyper } from "../src/lib/ml/v4/model";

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

const conjunto = flag("conjunto") ?? "";
if (conjunto !== "tune7" && conjunto !== "dev7" && conjunto !== "confirm7") throw new Error("--conjunto tune7|dev7|confirm7.");
const unica = flag("confirmacao-unica");
if (conjunto === "confirm7" && unica === null) throw new Error("confirm7 só corre com --confirmacao-unica <token>.");
if (conjunto !== "confirm7" && unica !== null) throw new Error("--confirmacao-unica só com confirm7.");
const [low, high] = V4_SEED_SETS[conjunto];
const [from, to] = (flag("sementes") ?? "").split("-").map(Number);
if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || from < low || to > high) throw new Error(`--sementes <a-b> dentro de ${low}-${high}.`);
const seeds = Array.from({ length: to - from + 1 }, (_, i) => from + i);
const dirArg = flag("dir");
if (!dirArg) throw new Error("--dir <pasta com <conjunto>/<semente>.json>.");
const outDir = join(resolve(dirArg), conjunto);

const hyperArg = flag("hyper");
const keys = (flag("preditores") ?? "v1,v3,ultimo,v4").split(",");
const LABELS: Record<string, string> = { v1: "v1.0.1", v3: "v3.0", ultimo: "último valor", v4: "v4.0" };

let root = process.cwd();
while (!existsSync(join(root, "apps")) || !existsSync(join(root, "docs"))) {
  if (dirname(root) === root) throw new Error("Raiz do repositório não encontrada.");
  root = dirname(root);
}
const runsPath = flag("runs") === null ? join(root, "docs", "ml", "runs.jsonl") : resolve(flag("runs")!);
const shaFile = flag("sha-file") === null ? join(root, "docs", "ml", "gerador-7.sha256") : resolve(flag("sha-file")!);
const selado = flag("selado") ?? process.env.AQUASTATS_G7_SELADO ?? null;

// confirm7: a recusa do token não deixa linha, porque qualquer linha com estas sementes impediria a confirmação legítima (assertSingleConfirmation).
if (unica !== null) assertSingleConfirmation(existsSync(runsPath) ? readFileSync(runsPath, "utf8").split("\n") : [], conjunto, seeds, unica);

// generatorSha256 = SHA-256 do gerador7.py (1.ª linha de gerador-7.sha256), como nas linhas g7 anteriores; os bytes verificam-se já a seguir.
let generatorSha256 = "ilegível";
try {
  generatorSha256 = readFileSync(shaFile, "utf8").trim().split(/\s+/)[0];
} catch {}
const sh = (cmd: string) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
const git = { commit: sh("git rev-parse HEAD"), dirty: sh("git status --porcelain") !== "" };
// O caminho selado nunca fica registado: só um marcador no lugar do valor de --selado.
const loggedArgs = args.map((a, i) => (args[i - 1] === "--selado" ? "<definido>" : a));
const record = {
  ...runRecord({ ...git, generator: "7.0", generatorSha256, seedSet: `g7${conjunto}`, seeds, node: process.version, args: loggedArgs, save: `ml-g7-ponte:${conjunto}` }),
  experiment: "ponte",
  predictors: keys.map((key) => LABELS[key] ?? key),
};
appendFileSync(runsPath, `${JSON.stringify(record)}\n`);

const sec = (a: number, b: number) => Math.round((b - a) / 100) / 10;
const rssMB = () => Math.round(process.resourceUsage().maxRSS / 1024);
try {
  if (!selado) throw new Error("Pasta selada em falta: --selado <pasta> ou $AQUASTATS_G7_SELADO.");
  // Só bytes para o hash: cada linha de gerador-7.sha256 é "<sha256>  <ficheiro.py>".
  const expected = readFileSync(shaFile, "utf8").split("\n").filter((l) => l.trim()).map((l) => l.trim().split(/\s+/) as [string, string]);
  const actual = expected.map(([, name]) => `${createHash("sha256").update(readFileSync(join(resolve(selado), name))).digest("hex")}  ${name}`);
  if (!expected.length || expected.some(([hash, name], i) => actual[i] !== `${hash}  ${name}`)) throw new Error("SHA do gerador 7 não bate com o ficheiro de hashes: o pré-registo fica inválido.");

  const unknown = (given: Record<string, unknown>, known: object, where: string) => {
    for (const key of Object.keys(given)) if (!(key in known)) throw new Error(`--hyper: chave desconhecida ${where}${key}.`);
  };
  const given = hyperArg === null ? {} : JSON.parse(hyperArg);
  unknown(given, V4_DEFAULT_HYPER, "");
  unknown(given.form ?? {}, V4_DEFAULT_HYPER.form, "form.");
  const hyper: V4Hyper = { ...V4_DEFAULT_HYPER, ...given, form: { ...V4_DEFAULT_HYPER.form, ...given.form } };
  const ALL: Record<string, { label: string; predictor: Predictor }> = {
    v1: { label: LABELS.v1, predictor: V1 },
    v3: { label: LABELS.v3, predictor: V3 },
    ultimo: { label: LABELS.ultimo, predictor: lastValuePredictor },
    v4: { label: LABELS.v4, predictor: calibrated(v4Base(hyper), "v4.0 + conformal", V1_CALIBRATION) },
  };
  for (const key of keys) if (!ALL[key]) throw new Error(`--preditores: ${key} desconhecido (v1, v3, ultimo, v4).`);
  const predictors = keys.map((key) => ALL[key]);
  const horizons = [HORIZONS.rep, HORIZONS.day, HORIZONS.semana, HORIZONS.mes];
  const perSeed = [];
  for (const seed of seeds) {
    const t0 = performance.now();
    const dataset = JSON.parse(readFileSync(join(outDir, `${seed}.json`), "utf8")) as Dataset;
    const team = teamData(dataset);
    const preditores: Record<string, unknown> = {};
    let reps: ReturnType<typeof mlTables>["reps"] = [];
    const predictions: ReturnType<typeof mlTables>["predictions"] = [];
    for (const { label, predictor } of predictors) {
      const t1 = performance.now();
      const tables = mlTables(dataset, horizons, [{ label, predictor }]);
      reps = tables.reps;
      for (const row of tables.predictions) predictions.push(row);
      const t2 = performance.now();
      const fugasTempo = checkCausality(predictor, team, HORIZONS.day).length;
      const t3 = performance.now();
      const fugasAtletas = { rep: checkSessionLeak(predictor, team, HORIZONS.rep).length, dia: checkSessionLeak(predictor, team, HORIZONS.day).length };
      preditores[label] = { fugasTempo, fugasAtletas, segundos: { tabelas: sec(t1, t2), causalidade: sec(t2, t3), atletas: sec(t3, performance.now()) }, maxRssMB: rssMB() };
    }
    // Contexto: uma linha por rep de reps.csv. A série é blockId|round|segmentIndex, ordenada na sessão pela posição da
    // primeira rep (mínimo entre atletas), como em checkSessionLeak.
    const serieKey = (row: { blockId: string; round: number; segmentIndex: number }) => `${row.blockId}|${row.round}|${row.segmentIndex}`;
    const order = new Map<string, Map<string, number>>();
    const byId = new Map<string, { row: (typeof team.rows extends Map<string, (infer R)[]> ? R : never); group: string }>();
    for (const [athleteId, list] of team.rows) {
      const seen = new Map<string, number>();
      for (const row of list) {
        const session = sessionKey(row);
        const position = seen.get(session) ?? 0;
        seen.set(session, position + 1);
        const series = order.get(session) ?? new Map<string, number>();
        series.set(serieKey(row), Math.min(series.get(serieKey(row)) ?? Infinity, position));
        order.set(session, series);
        byId.set(row.log.id, { row, group: team.athletes.get(athleteId)?.group ?? "" });
      }
    }
    const context = contextOf(team);
    const load = groupLoad7(team);
    const ctx = reps.map(({ id }) => {
      const { row, group } = byId.get(id)!;
      const series = [...order.get(sessionKey(row))!.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([key]) => key);
      const out: Record<string, unknown> = { id, sessao: sessionKey(row), serie: serieKey(row), posicao: series.indexOf(serieKey(row)), turno: row.shift, tipoSessao: row.focus, grupoTreino: group, groupLoad7: load.get(sessionKey(row)) ?? 0 };
      CONTEXT_COLUMNS.forEach((column, i) => (out[column] = context.get(id)![i]));
      return out;
    });
    writeCsv(join(outDir, `${seed}_reps.csv`), reps, [...REP_COLUMNS]);
    writeCsv(join(outDir, `${seed}_pred.csv`), predictions, [...PRED_COLUMNS]);
    writeCsv(join(outDir, `${seed}_ctx.csv`), ctx, ["id", "sessao", "serie", "posicao", "turno", "tipoSessao", "grupoTreino", "groupLoad7", ...CONTEXT_COLUMNS]);
    const info = { seed, reps: reps.length, predictions: predictions.length, timeLogs: dataset.timeLogs.length, segundosTotal: sec(t0, performance.now()), maxRssMB: rssMB(), preditores };
    console.log(JSON.stringify(info));
    perSeed.push(info);
  }
  const manifest = { schemaVersion: SCHEMA_VERSION, schema: { reps: REP_COLUMNS, pred: PRED_COLUMNS, ctx: CONTEXT_COLUMNS }, ...record, horizons: horizons.map((h) => h.name), hyper, perSeed };
  writeFileSync(join(outDir, `manifest_${from}-${to}.json`), JSON.stringify(manifest, null, 2));
} catch (error) {
  // Na confirmação só o nome do erro: o texto pode trazer dados das sementes.
  // O caminho selado (de --selado ou do ambiente) sai da mensagem antes de ir para o registo, em bruto e com as barras escapadas.
  const scrub = (text: string) => (selado ? [selado, resolve(selado)] : []).flatMap((p) => [p.replaceAll("\\", "\\\\"), p]).reduce((t, p) => t.split(p).join("<selado>"), text);
  const reason = unica === null ? scrub(String(error)).slice(0, 200) :error instanceof Error ? error.name : typeof error;
  appendFileSync(runsPath, `${JSON.stringify({ ...record, status: "aborted", reason })}\n`);
  throw error;
}
