/*
 * Recontagem das fugas rep de dev7 (adenda 2026-11-30 de docs/ml/pre-registo-v4.md): corre o checkSessionLeak corrigido
 * (horizonte rep) sobre v3.0 e v4.0 e escreve <dir>/fugas-rep_<a>-<b>.json. Não escreve mais nada na pasta.
 *
 *   node --max-old-space-size=49152 --import tsx scripts/ml-g7-fugas.ts --dir <pasta com <semente>.json> --sementes 21001-21082 --runs <runs.jsonl>
 *
 * Os preditores são fixos: v3.0 = V3 do registo; v4.0 = calibrated(v4Base(hyper), "v4.0 + conformal", V1_CALIBRATION), com o
 * hyper da ponte sem --hyper. Recusa se esse hyper não for igual ao dos manifest_*.json da pasta que cobrem as sementes.
 * Uma linha em runs.jsonl antes de correr; uma "aborted" se falhar.
 */
import { execSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkSessionLeak, HORIZONS, teamData, type Dataset, type Predictor } from "../src/lib/ml/backtest";
import { calibrated } from "../src/lib/ml/calibration";
import { V3 } from "../src/lib/ml/registry";
import { runRecord, V4_SEED_SETS } from "../src/lib/ml/runs";
import { V1_CALIBRATION } from "../src/lib/ml/v1";
import { v4Base } from "../src/lib/ml/v4";
import { V4_DEFAULT_HYPER, type V4Hyper } from "../src/lib/ml/v4/model";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};

const [low, high] = V4_SEED_SETS.dev7;
const [from, to] = (flag("sementes") ?? "").split("-").map(Number);
if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || from < low || to > high) throw new Error(`--sementes <a-b> dentro de ${low}-${high}.`);
const seeds = Array.from({ length: to - from + 1 }, (_, i) => from + i);
const dirArg = flag("dir");
if (!dirArg) throw new Error("--dir <pasta com <semente>.json>.");
const dir = resolve(dirArg);

let root = process.cwd();
while (!existsSync(join(root, "apps")) || !existsSync(join(root, "docs"))) {
  if (dirname(root) === root) throw new Error("Raiz do repositório não encontrada.");
  root = dirname(root);
}
const runsPath = flag("runs") === null ? join(root, "docs", "ml", "runs.jsonl") : resolve(flag("runs")!);
const shaFile = join(root, "docs", "ml", "gerador-7.sha256");
let generatorSha256 = "ilegível";
try {
  generatorSha256 = readFileSync(shaFile, "utf8").trim().split(/\s+/)[0];
} catch {}
const sh = (cmd: string) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
const git = { commit: sh("git rev-parse HEAD"), dirty: sh("git status --porcelain") !== "" };
const record = {
  ...runRecord({ ...git, generator: "7.0", generatorSha256, seedSet: "g7dev7", seeds, node: process.version, args, save: `ml-g7-fugas:${from}-${to}` }),
  experiment: "fugas-rep",
  predictors: ["v3.0", "v4.0"],
};
appendFileSync(runsPath, `${JSON.stringify(record)}\n`);

const sec = (a: number, b: number) => Math.round((b - a) / 100) / 10;
/** JSON com as chaves ordenadas, para comparar o hyper sem depender da ordem. */
const canon = (value: unknown): string => JSON.stringify(value, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
try {
  const hyper: V4Hyper = { ...V4_DEFAULT_HYPER, form: { ...V4_DEFAULT_HYPER.form } };
  const wanted = new Set(seeds);
  const manifests = readdirSync(dir).filter((name) => /^manifest_.*\.json$/.test(name));
  let compared = 0;
  for (const name of manifests) {
    const manifest = JSON.parse(readFileSync(join(dir, name), "utf8")) as { hyper: unknown; perSeed: { seed: number }[] };
    if (!manifest.perSeed.some((entry) => wanted.has(entry.seed))) continue;
    if (canon(manifest.hyper) !== canon(hyper)) throw new Error(`hyper de ${name} difere do da recontagem.`);
    compared += 1;
  }
  if (!compared) throw new Error("nenhum manifest cobre as sementes: o hyper não se pode verificar.");

  const predictors: [string, Predictor][] = [
    ["v3.0", V3],
    ["v4.0", calibrated(v4Base(hyper), "v4.0 + conformal", V1_CALIBRATION)],
  ];
  const perSeed = [];
  for (const seed of seeds) {
    const team = teamData(JSON.parse(readFileSync(join(dir, `${seed}.json`), "utf8")) as Dataset);
    const preditores: Record<string, { rep: number; segundos: number }> = {};
    for (const [label, predictor] of predictors) {
      const t0 = performance.now();
      const rep = checkSessionLeak(predictor, team, HORIZONS.rep).length;
      preditores[label] = { rep, segundos: sec(t0, performance.now()) };
    }
    const info = { seed, preditores };
    console.log(JSON.stringify(info));
    perSeed.push(info);
  }
  writeFileSync(join(dir, `fugas-rep_${from}-${to}.json`), JSON.stringify({ check: "checkSessionLeak rep", commit: git.commit, dirty: git.dirty, hyper, perSeed }, null, 2));
} catch (error) {
  appendFileSync(runsPath, `${JSON.stringify({ ...record, status: "aborted", reason: String(error).slice(0, 200) })}\n`);
  throw error;
}
