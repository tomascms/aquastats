/*
 * Weekly shadow monitoring, run locally by the owner (never in CI, no network, no secrets).
 * Inputs: the JSON responses of GET /api/v1/predictions and GET /api/v1/snapshot?before=…, saved
 * from the browser's Network tab. See docs/ml/monitorizacao.md §3.
 *
 *   npm run ml:ledger-report -- --predictions <p.json> --snapshot <s.json>
 */
import { readFileSync } from "node:fs";
import { ledgerReport, splitBlinded, type LedgerEntry } from "../src/lib/ml/ledger";
import type { TimeLog } from "../src/lib/types";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const predictionsPath = flag("predictions");
const snapshotPath = flag("snapshot");
if (!predictionsPath || !snapshotPath) {
  console.error("Uso: npx tsx scripts/ml-ledger-report.ts --predictions <p.json> --snapshot <s.json>");
  process.exit(1);
}

const entries = JSON.parse(readFileSync(predictionsPath, "utf8")) as LedgerEntry[];
const { timeLogs } = JSON.parse(readFileSync(snapshotPath, "utf8")) as { timeLogs: TimeLog[] };

const pct = (value: number | null) => (value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(2)} %`);
const share = (value: number | null) => (value == null ? "—" : `${(value * 100).toFixed(0)} %`);

const { visible, blindCounts } = splitBlinded(entries);
const rows = ledgerReport(visible, timeLogs ?? []).sort((a, b) => a.modelKey.localeCompare(b.modelKey));
if (!rows.length) console.log("Sem previsões reconciliadas com tempos.");
for (const { modelKey, nominal, record, alerts } of rows) {
  console.log(`${modelKey}  n=${record.n}  MAPE=${pct(record.mapePct)}  viés=${pct(record.biasPct)}  cobertura=${share(record.coverage)} (nominal ${share(nominal)})`);
  for (const week of record.weekly) console.log(`  ${week.week}  n=${String(week.n).padStart(4)}  MAPE=${pct(week.mapePct)}  cobertura=${share(week.coverage)}`);
  console.log(alerts.length ? `  ALERTAS (2 semanas seguidas): ${alerts.map((alert) => alert.kind).join(", ")}` : "  Sem alertas persistentes.");
}
for (const [modelKey, n] of blindCounts) console.log(`${modelKey}  ${n} previsões registadas; às cegas até o piloto olhar (a página interna do piloto mostra as contagens).`);
