/**
 * Realism battery R1–R11 (docs/ml/datasheet-gerador.md §8) on the tuning seeds, as the demo is built (multiano,
 * 30 athletes × 4 seasons). Writes docs/ml/results/realismo-gerador-<v>.{md,json} and one line in docs/ml/runs.jsonl.
 *
 *   npx tsx scripts/ml-realism.ts --generator 4.0 --seeds 1-5
 */
import { execSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realismReport, REALISM_TARGETS } from "../src/lib/ml/realism";
import { runRecord } from "../src/lib/ml/runs";
import { GENERATOR_VERSION, generateDataset, SCENARIOS } from "../src/lib/ml/synthetic";

// 5 seeds × ~1.3 M rep times need more than the default heap: re-run this script with a larger one.
if (!process.execArgv.some((arg) => arg.startsWith("--max-old-space-size"))) {
  const child = spawnSync(process.execPath, ["--max-old-space-size=16384", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
  process.exit(child.status ?? 1);
}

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

const generator = flag("generator") ?? GENERATOR_VERSION;
if (generator !== GENERATOR_VERSION) throw new Error(`Gerador ${generator} não existe neste commit (há ${GENERATOR_VERSION}).`);
const [from, to] = (flag("seeds") ?? "1-5").split("-").map(Number);
const seeds = Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i);
if (seeds.some((seed) => seed < 1 || seed > 5)) throw new Error("A bateria de realismo só corre nas sementes de ajuste 1–5.");

const root = repoRoot();
const sh = (command: string) => execSync(command, { cwd: root, encoding: "utf8" });
const git = { commit: sh("git rev-parse HEAD").trim(), dirty: sh("git status --porcelain").trim() !== "" };

const config = { ...SCENARIOS.multiano, athletes: 30, seasons: 4 };
const report = realismReport(seeds.map((seed) => generateDataset(config, seed)));

const base = join(root, "docs", "ml", "results", `realismo-gerador-${generator}`);
writeFileSync(`${base}.json`, `${JSON.stringify({ generator, seedSet: "realism", seeds, scenario: "multiano", athletes: 30, seasons: 4, checks: report }, null, 2)}\n`);
const rows = report.map((check) => {
  const target = REALISM_TARGETS.find((item) => item.id === check.id)!;
  return `| ${check.id} | ${check.pass ? "✅" : "❌"} | ${check.measured}${check.reason ? ` (${check.reason})` : ""} | ${target.accept} | ${target.assumption ? "sim" : "não"} |`;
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

const generatorSha256 = createHash("sha256").update(readFileSync(join(root, "apps", "web", "src", "lib", "ml", "synthetic.ts"))).digest("hex");
const record = runRecord({ ...git, generator, generatorSha256, seedSet: "realism", seeds, node: process.version, args, save: `realismo-gerador-${generator}` });
appendFileSync(join(root, "docs", "ml", "runs.jsonl"), `${JSON.stringify(record)}\n`);
for (const check of report) console.log(`${check.id} ${check.pass ? "PASS" : "FAIL"} ${check.measured}`);
