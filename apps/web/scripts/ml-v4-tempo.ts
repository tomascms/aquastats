// Tempo do v4 face ao v1 (horizonte dia) na equipa de demonstração de synthetic-summary.ts (argumentos por omissão).
// Uso: node --import tsx scripts/ml-v4-tempo.ts
import { HORIZONS, teamData, type Dataset } from "../src/lib/ml/backtest";
import { V1 } from "../src/lib/ml/registry";
import { generateDataset, SCENARIOS } from "../src/lib/ml/synthetic";
import { V4 } from "../src/lib/ml/v4";

const seed = 9001;
const athletes = 30;
const seasons = 4;
const year = new Date().getUTCFullYear();
const lastSeason = new Date().getUTCMonth() >= 8 ? year : year - 1;
const dataset = generateDataset({ ...SCENARIOS.multiano, athletes, seasons, firstSeason: lastSeason - seasons + 1 }, seed) as unknown as Dataset;
const team = teamData(dataset);

const time = (run: () => unknown) => {
  const start = performance.now();
  run();
  return (performance.now() - start) / 1000;
};
const v1 = time(() => V1.predict(team, HORIZONS.day));
const v4 = time(() => V4.predict(team, HORIZONS.day));
console.log(`v1 ${v1.toFixed(2)}s, v4 ${v4.toFixed(2)}s, razão ${(v4 / v1).toFixed(2)}`);
