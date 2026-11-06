// Imprime a tabela do card de ML a partir de docs/ml/results/confirmacao-gerador4.json (sem recalcular nada).
// Uso: node scripts/ml-card-table.mjs   (a partir de apps/web)
import { readFileSync } from "node:fs";
const j = JSON.parse(readFileSync(new URL("../../../docs/ml/results/confirmacao-gerador4.json", import.meta.url), "utf8"));
const f = (x, d = 2) => x.toFixed(d).replace(".", ",");
const rows = j.verdicts.map((v, i) => {
  const cov = j.results[i].predictors["v1.0 + qualidade + conformal"].day.overall.coverage80.mean * 100;
  const m = v.dMape;
  return `| ${v.cell.split(" · ")[0]} | ${v.n} | ${f(v.mapeA)} % | ${f(v.mapeB)} % | ${f(m.mean, 3)} [${f(m.lo, 3)}; ${f(m.hi, 3)}] | ${f(cov, 1)} % |`;
});
console.log("| Célula | Reps comuns | MAPE último valor | MAPE v1.0.1 | ΔMAPE pp [IC 95 %] | Cobertura 80 % (todas as reps do v1.0.1) |\n|---|---|---|---|---|---|\n" + rows.join("\n"));
