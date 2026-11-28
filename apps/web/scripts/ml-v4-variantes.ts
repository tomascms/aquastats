/*
 * Diagnóstico das variantes da correção do v4 (adenda de 2026-11-28 ao pré-registo, A.1). Corre o v4 de
 * scripts/ml-v4-variantes-modelo.ts (o modelo de 26f7218 com as variantes de --fix) no horizonte dia dos clubes de
 * tune7 de --dados, com os valores da secção 8 do pré-registo (ou --hyper). Nas reps plausíveis com previsão, conta as
 * razões média/tempo fora de [1/3, 3] e de [1/10, 10] e dá o MAPE.
 *
 *   node --import tsx scripts/ml-v4-variantes.ts --fix '{"A":true,"R":true}' [--sementes 20001-20048] [--processos 12]
 *   [--dados ../../.local/ml/g7/obs/tune7] [--hyper '<json parcial do V4Hyper>'] [--runs <runs.jsonl>]
 *
 * Uma linha JSON por semente, o resumo no fim e uma linha em runs.jsonl com os dois.
 */
import { execSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { HORIZONS, isPlanned, teamData, type Dataset } from "../src/lib/ml/backtest";
import { runRecord, V4_SEED_SETS } from "../src/lib/ml/runs";
import { isPlausibleRep } from "../src/lib/training-context";
import { FIX, predictV4, V4_DEFAULT_HYPER } from "./ml-v4-variantes-modelo";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};
let root = process.cwd();
while (!existsSync(join(root, "apps")) || !existsSync(join(root, "docs"))) {
  if (dirname(root) === root) throw new Error("Raiz do repositório não encontrada.");
  root = dirname(root);
}
const fixArg = flag("fix") ?? "{}";
const hyperArg = flag("hyper");
const dados = flag("dados") === null ? join(root, ".local", "ml", "g7", "obs", "tune7") : resolve(flag("dados")!);
const [lo, hi] = (flag("sementes") ?? "20001-20048").split("-").map(Number);
if (!(lo >= V4_SEED_SETS.tune7[0] && hi <= V4_SEED_SETS.tune7[1] && lo <= hi)) throw new Error(`--sementes fora de tune7: ${lo}-${hi}`);
const unknown = Object.keys(JSON.parse(fixArg)).filter((key) => !(key in FIX));
if (unknown.length) throw new Error(`--fix: chaves desconhecidas ${unknown.join(", ")}`);
Object.assign(FIX, JSON.parse(fixArg));
const given = hyperArg ? JSON.parse(hyperArg) : {};
const hyper = { ...V4_DEFAULT_HYPER, ...given, form: { ...V4_DEFAULT_HYPER.form, ...given.form } };

type SeedLine = { seed: number; n: number; ape: number; gt3: number; hi3: number; gt10: number; sec: number; worst: [number, string, string][] };

function seedLine(seed: number): SeedLine {
  const team = teamData(JSON.parse(readFileSync(join(dados, `${seed}.json`), "utf8")) as Dataset);
  const t0 = performance.now();
  const pred = predictV4(team, HORIZONS.day, hyper);
  const out: SeedLine = { seed, n: 0, ape: 0, gt3: 0, hi3: 0, gt10: 0, sec: 0, worst: [] };
  for (const rows of team.rows.values()) {
    for (const row of rows) {
      const p = isPlanned(row) || !isPlausibleRep(row) ? undefined : pred.get(row.log.id);
      if (!p) continue;
      const r = p.mean / row.timeS;
      out.n += 1;
      out.ape += Math.abs(r - 1);
      if (r > 3 || r < 1 / 3) {
        out.gt3 += 1;
        out.worst.push([r, row.log.id, row.date]);
      }
      if (r > 3) out.hi3 += 1;
      if (r > 10 || r < 0.1) out.gt10 += 1;
    }
  }
  out.sec = Math.round((performance.now() - t0) / 100) / 10;
  out.worst = out.worst.sort((x, y) => Math.abs(Math.log(y[0])) - Math.abs(Math.log(x[0]))).slice(0, 3);
  return out;
}

const seeds = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
async function main() {
  const workers = Math.max(1, Math.min(Number(flag("processos") ?? 1), seeds.length));
  const chunk = Math.ceil(seeds.length / workers);
  const child = (a: number, b: number) =>
    new Promise<SeedLine[]>((ok, fail) => {
      const common = ["--fix", fixArg, "--dados", dados, ...(hyperArg ? ["--hyper", hyperArg] : [])];
      const proc = spawn(process.execPath, ["--import", "tsx", process.argv[1], ...common, "--sementes", `${a}-${b}`, "--filho"], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      proc.stdout.on("data", (data) => (text += data));
      proc.on("close", (code) => (code ? fail(new Error(`sementes ${a}-${b}: código ${code}`)) : ok(text.trim().split("\n").map((line) => JSON.parse(line) as SeedLine))));
    });
  const lines = workers === 1 ? seeds.map(seedLine) : (await Promise.all(Array.from({ length: workers }, (_, k) => [lo + k * chunk, Math.min(hi, lo + (k + 1) * chunk - 1)]).filter(([a, b]) => a <= b).map(([a, b]) => child(a, b)))).flat();
  for (const line of lines) console.log(JSON.stringify(line));
  const sum = (key: "n" | "ape" | "gt3" | "hi3" | "gt10" | "sec") => lines.reduce((s, line) => s + line[key], 0);
  const resumo = { sementes: lines.length, n: sum("n"), mape: (100 * sum("ape")) / sum("n"), gt3: sum("gt3"), hi3: sum("hi3"), gt10: sum("gt10"), segundos: Math.round(sum("sec")) };
  console.log(JSON.stringify({ resumo }));
  const sh = (cmd: string) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
  const sha = (path: string) => createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
  const generatorSha256 = readFileSync(join(root, "docs", "ml", "gerador-7.sha256"), "utf8").trim().split(/\s+/)[0];
  const record = {
    ...runRecord({ commit: sh("git rev-parse HEAD"), dirty: sh("git status --porcelain") !== "", generator: "7.0", generatorSha256, seedSet: "g7tune7", seeds, node: process.version, args, save: "ml-v4-variantes" }),
    experiment: "v4-variantes",
    fix: { ...FIX },
    hyper: given,
    scriptSha256: { "apps/web/scripts/ml-v4-variantes.ts": sha("apps/web/scripts/ml-v4-variantes.ts"), "apps/web/scripts/ml-v4-variantes-modelo.ts": sha("apps/web/scripts/ml-v4-variantes-modelo.ts") },
    resumo,
    perSeed: lines.map(({ worst, ...rest }) => rest),
  };
  appendFileSync(flag("runs") === null ? join(root, "docs", "ml", "runs.jsonl") : resolve(flag("runs")!), `${JSON.stringify(record)}\n`);
}
if (args.includes("--filho")) for (const seed of seeds) console.log(JSON.stringify(seedLine(seed)));
else
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
