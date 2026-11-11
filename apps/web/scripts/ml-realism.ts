/**
 * Realism battery R1–R11 (docs/ml/datasheet-gerador.md §8) on the tuning seeds, as the demo is built (multiano,
 * 30 athletes × 4 seasons). Writes docs/ml/results/realismo-gerador-<v>.{md,json} and one line in docs/ml/runs.jsonl.
 *
 *   npx tsx scripts/ml-realism.ts --generator 5.0 --seeds 1-5   (4.0: synthetic.ts, frozen; 5.0: synthetic5.ts)
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mergeSamples, realismReportFromSamples, realismSamples, REALISM_TARGETS } from "../src/lib/ml/realism";
import { runRecord } from "../src/lib/ml/runs";
import * as v4 from "../src/lib/ml/synthetic";
import * as v5 from "../src/lib/ml/synthetic5";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

function repoRoot(): string {
  let dir = process.cwd();
  while (!existsSync(join(dir, "apps")) || !existsSync(join(dir, "docs"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("Repository root not found");
    dir = parent;
  }
  return dir;
}

type Generator = { generateDataset: (config: v4.ScenarioConfig, seed: number) => v4.SyntheticDataset; file: string };
const generators: Record<string, Generator | undefined> = {
  [v4.GENERATOR_VERSION]: { generateDataset: v4.generateDataset, file: "synthetic.ts" },
  [v5.GENERATOR_VERSION]: { generateDataset: v5.generateDataset, file: "synthetic5.ts" },
};
const generator = flag("generator") ?? v5.GENERATOR_VERSION;
const chosen = generators[generator];
if (!chosen) throw new Error(`Gerador ${generator} não existe neste commit (há ${Object.keys(generators).join(", ")}).`);
const { generateDataset } = chosen;
const { SCENARIOS } = v5;
const [from, to] = (flag("seeds") ?? "1-5").split("-").map(Number);
const seeds = Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i);
if (seeds.some((seed) => seed < 1 || seed > 5)) throw new Error("A bateria de realismo só corre nas sementes de ajuste 1–5.");

const root = repoRoot();
const sh = (command: string) => execSync(command, { cwd: root, encoding: "utf8" });
const git = { commit: sh("git rev-parse HEAD").trim(), dirty: sh("git status --porcelain").trim() !== "" };

const config = { ...SCENARIOS.multiano, athletes: 30, seasons: 4 };
// One dataset in memory at a time: sample it, drop it, merge the samples.
const report = realismReportFromSamples(mergeSamples(seeds.map((seed) => realismSamples(generateDataset(config, seed)))));
console.log(`heap usado no fim: ${(process.memoryUsage().heapUsed / 1e9).toFixed(2)} GB`);

const base = join(root, "docs", "ml", "results", `realismo-gerador-${generator}`);
writeFileSync(`${base}.json`, `${JSON.stringify({ generator, seedSet: "realism", seeds, scenario: "multiano", athletes: 30, seasons: 4, checks: report }, null, 2)}\n`);
const rows = report.map((check) => {
  const target = REALISM_TARGETS.find((item) => item.id === check.id)!;
  return `| ${check.id} | ${check.pass ? "✅" : "❌"} | ${check.measured}${check.reason ? ` (${check.reason})` : ""} | ${target.accept} | ${target.assumption ? "sim" : target.accept.includes("PRESSUPOSTO") ? "parcial" : "não"} |`;
});
writeFileSync(
  `${base}.md`,
  [
    `# Bateria de realismo — gerador ${generator}`,
    "",
    `Cenário \`multiano\`, 30 atletas × 4 épocas, sementes ${seeds.join(", ")} (agregadas). Alvos e fontes: \`docs/ml/datasheet-gerador.md\` §8.`,
    `Comando: \`npx tsx scripts/ml-realism.ts ${args.join(" ")}\`. Reprovados: ${report.filter((c) => !c.pass).map((c) => c.id).join(", ") || "nenhum"}.`,
    "",
    "| R | Passa | Medido | Aceitação | Pressuposto |",
    "|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n"),
);

const generatorSha256 = createHash("sha256").update(readFileSync(join(root, "apps", "web", "src", "lib", "ml", chosen.file))).digest("hex");
const realismSha256 = createHash("sha256").update(readFileSync(join(root, "apps", "web", "src", "lib", "ml", "realism.ts"))).digest("hex");
const record = runRecord({ ...git, generator, generatorSha256, realismSha256, seedSet: "realism", seeds, node: process.version, args, save: `realismo-gerador-${generator}` });
appendFileSync(join(root, "docs", "ml", "runs.jsonl"), `${JSON.stringify(record)}\n`);
for (const check of report) console.log(`${check.id} ${check.pass ? "PASS" : "FAIL"} ${check.measured}`);
