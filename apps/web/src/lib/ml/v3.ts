import { isPlausibleRep, type TrainingRep } from "../training-context";
import { dayNumber, setIdOf, type Prediction, type Predictor, type TeamData } from "./backtest";
import type { ForecastTerms } from "./state-model";

/*
 * v3.0 (docs/ml/pre-registo-v3.md, Adenda A2): o v1.0.1 congelado (v1.ts, intacto) mais o pacote 1 do v3, "saída exata
 * por rep". É o único pacote aceite (runs.jsonl l.67); o ramo parou pela R13 (l.83). Porte de
 * ml/src/aquastats_ml/v3_model.py (`site_rest`, `p1_correction`, `apply`) por cima das previsões do v1.
 *
 * Défice de reserva antes da rep k da série: D_k = k·max(0, 1 − descanso/R), com o descanso planeado do site
 * (`plannedRest`). Correção log β·(D − D̄) − (set − set̄), com médias na série: troca a forma do termo `set` do v1 pela
 * do défice e mantém o nível da série. β do atleta = (Σ x̃z̃ + λ·β_equipa)/(Σ x̃² + λ), com x̃ = D e z̃ = log(tempo/média
 * do v1) + set, centrados na série. As somas são só de dias anteriores (as da equipa também). Enquanto a equipa não
 * tem nenhuma série que ensine, fica a forma do v1.
 */
export const V3_R = 60;
export const V3_LAMBDA = 100;

const typeOf = (row: TrainingRep) => `${row.distanceM}|${row.stroke}|${row.course}`;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Descanso planeado (s) das reps de um atleta (`TeamData.rows`, pela ordem em que foram nadadas): max(0, ciclo − ritmo),
 * sem grelha. O ritmo é o tempo médio do atleta no mesmo tipo (distância × estilo × piscina), nas reps com tempo de dias
 * anteriores (plausíveis ou não). Sem ciclo (`noSendOff`) ou sem rep anterior do tipo, a rep fica de fora.
 */
export function plannedRest(rows: TrainingRep[]): Map<string, number> {
  const out = new Map<string, number>();
  const before = new Map<string, { sum: number; n: number }>();
  let today: TrainingRep[] = [];
  for (const row of rows) {
    if (today.length && today[0].date !== row.date) {
      for (const done of today) {
        const s = before.get(typeOf(done)) ?? { sum: 0, n: 0 };
        before.set(typeOf(done), { sum: s.sum + done.timeS, n: s.n + 1 });
      }
      today = [];
    }
    today.push(row);
    const s = before.get(typeOf(row));
    if (row.restSeconds != null && s) out.set(row.log.id, Math.max(0, row.restSeconds - s.sum / s.n));
  }
  return out;
}

type Item = { row: TrainingRep; p: Prediction & { terms: ForecastTerms }; D: number; day: number };
type Sums = { sxx: number; sxz: number };

/** Somas de cada dia de `daily` sobre os dias estritamente anteriores (o próprio dia fica de fora). */
function before(daily: Map<number, Sums>): Map<number, Sums> {
  const out = new Map<number, Sums>();
  let acc: Sums = { sxx: 0, sxz: 0 };
  for (const day of [...daily.keys()].sort((a, b) => a - b)) {
    out.set(day, acc);
    acc = { sxx: acc.sxx + daily.get(day)!.sxx, sxz: acc.sxz + daily.get(day)!.sxz };
  }
  return out;
}

/** As previsões dia do v1 com o pacote 1 por cima. As reps sem descanso conhecido ficam iguais às do v1. */
export function package1(team: TeamData, v1: Map<string, Prediction>, R = V3_R, lambda = V3_LAMBDA): Map<string, Prediction> {
  // Como o Python: só as reps do mlTables (plausíveis, com a previsão dia e os termos do v1).
  const sets = new Map<string, Item[]>();
  for (const rows of team.rows.values()) {
    const rest = plannedRest(rows);
    for (const row of rows) {
      const p = v1.get(row.log.id);
      if (!p?.terms || !isPlausibleRep(row)) continue;
      const r = rest.get(row.log.id);
      // k = repNumber − 1 (= rep − 1 do gerador); um desvio constante na série anula-se ao centrar.
      const item = { row, p: p as Item["p"], D: r == null ? NaN : (row.log.repNumber - 1) * Math.max(0, 1 - r / R), day: dayNumber(row.date) };
      const list = sets.get(setIdOf(row));
      if (list) list.push(item);
      else sets.set(setIdOf(row), [item]);
    }
  }

  // O que cada série ensina, por atleta × dia e por dia (equipa); todo o dia com reps tem entrada (somas 0).
  const athleteDaily = new Map<string, Map<number, Sums>>();
  const teamDaily = new Map<number, Sums>();
  const add = (daily: Map<number, Sums>, day: number, xx: number, xz: number) => {
    const s = daily.get(day) ?? { sxx: 0, sxz: 0 };
    daily.set(day, { sxx: s.sxx + xx, sxz: s.sxz + xz });
  };
  for (const list of sets.values()) {
    const { row, day } = list[0];
    const own = athleteDaily.get(row.log.athleteId) ?? new Map<number, Sums>();
    athleteDaily.set(row.log.athleteId, own);
    add(own, day, 0, 0);
    add(teamDaily, day, 0, 0);
    const fit = list.filter((item) => Number.isFinite(item.D));
    if (!fit.length) continue;
    const z = fit.map((item) => Math.log(item.row.timeS / item.p.mean) + item.p.terms.set);
    const dBar = mean(fit.map((item) => item.D));
    const zBar = mean(z);
    fit.forEach((item, i) => {
      const x = item.D - dBar;
      const y = z[i] - zBar;
      add(own, day, x * x, x * y);
      add(teamDaily, day, x * x, x * y);
    });
  }
  const teamBefore = before(teamDaily);
  const athleteBefore = new Map([...athleteDaily].map(([id, daily]) => [id, before(daily)]));

  const out = new Map(v1);
  for (const list of sets.values()) {
    const { row, day } = list[0];
    const pool = teamBefore.get(day)!;
    const ok = list.filter((item) => Number.isFinite(item.D));
    if (!(pool.sxx > 0) || !ok.length) continue;
    const own = athleteBefore.get(row.log.athleteId)!.get(day)!;
    const beta = (own.sxz + lambda * (pool.sxz / pool.sxx)) / (own.sxx + lambda);
    const dBar = mean(ok.map((item) => item.D));
    const setBar = mean(ok.map((item) => item.p.terms.set));
    for (const { row: rep, p, D } of ok) {
      const corr = beta * (D - dBar) - (p.terms.set - setBar);
      const e = Math.exp(corr);
      const scale = (value: number | undefined) => (value == null ? value : value * e);
      out.set(rep.log.id, { ...p, mean: p.mean * e, sd: scale(p.sd), lo: scale(p.lo), hi: scale(p.hi), terms: { ...p.terms, set: p.terms.set + corr } });
    }
  }
  return out;
}

/**
 * O v3.0: `base` (o v1.0.1) com o pacote 1 no horizonte dia. Nos outros horizontes devolve a previsão do v1.0.1 sem
 * alteração: o pacote 1 só foi avaliado no dia (o horizonte rep é desvio registado, runs.jsonl l.75).
 */
export function v3(base: Predictor): Predictor {
  return {
    name: "v3.0",
    description: `${base.name} + pacote 1 do v3 (saída exata por rep, descanso do site; pré-registo v3, Adenda A2)`,
    predict: (team, horizon) => (horizon.kind === "day" ? package1(team, base.predict(team, horizon)) : base.predict(team, horizon)),
  };
}
