import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays } from "./dates";
import { abnormalDays, breakdown, isNoise, loadSlope, profileLines, readWeeks, reasonsFor, type ExplainedRep } from "./explained-times";
import type { BaseDay } from "./ml/rede/base";
import { explainRede, OTHER } from "./ml/rede/explain";
import { REDE_COLUMNS, REDE_GENERAL, type RedeFeatureRow } from "./ml/rede/features";
import { baseTerms, porqueOf } from "./ml/rede/predict";
import type { ScreenPrediction } from "./ml/rede/screen";
import type { TrainingRep } from "./training-context";

let n = 0;
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6;

/**
 * 70 days, one 4 × 100 free A2 set a day, explained by the rede on a base of 70 s: mornings +1,5 % (the rede's
 * "afternoon" column), weekly load ± 0,6 %, a bit of the correction no key names, and day 50 all far slower.
 */
const rows: TrainingRep[] = [];
const screen = new Map<string, ScreenPrediction>();
const base = new Map<string, BaseDay>();
const features = new Map<string, RedeFeatureRow>();
for (let d = 0; d < 70; d += 1) {
  const date = addDays("2026-07-01", d);
  const morning = d % 3 === 0;
  for (const k of [1, 2, 3, 4]) {
    const id = `l${n++}`;
    const terms = { structural: Math.log(70), form: 0.004 * Math.sin(d / 9), returnDeficit: 0, day: 0, session: 0, set: 0.003 * (k - 1) };
    const mean = Math.exp(Object.values(terms).reduce((s, v) => s + v, 0));
    const b: BaseDay = { mean, lo: mean * Math.exp(-0.03), hi: mean * Math.exp(0.03), terms, logSd: 0.02 };
    const shift = morning ? 0.015 : 0;
    const load = 0.002 * ((d % 7) - 3);
    const c = shift + load + 0.001;
    const expected = mean * Math.exp(c);
    const porque = porqueOf(expected, [...baseTerms(b), ["afternoon", shift], ["weeklyKm", load]]);
    screen.set(id, { mean: expected, lo: expected * Math.exp(-0.03), hi: expected * Math.exp(0.03), source: "recurso", porque, revistaCom: [] });
    base.set(id, b);
    const x = REDE_COLUMNS.map((name) => (name === "afternoon" ? (morning ? 0 : 1) : name === "weeklyKm" ? 8 + (d % 7) * 4 : REDE_GENERAL.includes(name as never) ? 0 : Number.NaN));
    features.set(id, { general: Float32Array.from(x.slice(0, REDE_GENERAL.length)), health: Float32Array.from(x.slice(REDE_GENERAL.length)) });
    rows.push({
      log: { id },
      workoutId: `w${date}`,
      date,
      shift: morning ? "morning" : "afternoon",
      repInSegment: k,
      distanceM: 100,
      sleepHours: null,
      timeS: expected * (d === 50 ? 1.08 : 1 + noise() / 70),
    } as unknown as TrainingRep);
  }
}

const explained = explainRede(rows, screen, base, features);
const list: ExplainedRep[] = rows.filter((row) => explained.has(row.log.id)).map((row) => ({ ...explained.get(row.log.id)!, row }));
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

describe("tempos explicados: decomposição", () => {
  it("nível + pesos = esperado, a previsão do ecrã; + resto = real", () => {
    assert.equal(list.length, 280);
    for (const rep of list) {
      const sum = rep.levelS + rep.factors.reduce((s, f) => s + f.seconds, 0);
      close(sum, rep.expectedS);
      close(rep.expectedS, screen.get(rep.row.log.id)!.mean);
      close(sum + (rep.actualS - rep.expectedS), rep.row.timeS);
    }
  });

  it("treino e semana: a soma dos pesos mais o resto bate com o real", () => {
    for (const slice of [list.filter((r) => r.row.date === "2026-08-20"), list.filter((r) => r.row.date >= "2026-08-17" && r.row.date <= "2026-08-23")]) {
      const b = breakdown(slice)!;
      close(b.levelS + b.factors.reduce((s, f) => s + f.seconds, 0) + b.unexplainedS, b.actualS);
      close(b.actualS, slice.reduce((s, r) => s + r.row.timeS, 0));
    }
  });

  it("um fator com menos de 8 reps nunca aparece com nome", () => {
    for (const rep of list) for (const f of rep.factors) if (f.key !== OTHER) assert.ok(f.support >= 8, `${f.key} ${f.support}`);
    // Days 1 and 2 (0 and 4 earlier reps): only the neutral share.
    assert.ok(list.filter((r) => r.row.date <= "2026-07-02").every((r) => r.factors.every((f) => f.key === OTHER)));
  });

  it("manhã associa-se a tempos mais lentos; desvios < 1 % são ruído", () => {
    const late = list.filter((r) => r.row.date > "2026-08-20" && r.row.shift === "morning");
    assert.ok(late.length && late.every((r) => (r.factors.find((f) => f.key === "turno do treino")?.pct ?? 0) > 1));
    assert.equal(isNoise(0.94), true);
    assert.equal(isNoise(0.96), false);
  });

  it("dias fora do normal: todas as reps do dia fora do intervalo de 80 % no mesmo sentido", () => {
    assert.deepEqual(abnormalDays(list), ["2026-08-20"]);
  });
});

describe("tempos explicados: em palavras de treinador", () => {
  it("rep lenta de manhã: o motivo é o nome neutro do fator ('turno do treino'); a parcela neutra nunca é motivo", () => {
    const slow = list.find((r) => r.row.date > "2026-08-20" && r.row.shift === "morning" && r.actualS / r.levelS - 1 > 0.012)!;
    const reasons = reasonsFor([slow]);
    assert.equal(reasons[0].msg.key, "turno do treino");
    assert.equal(reasons[0].slower, true);
    assert.ok(list.every((r) => !reasonsFor([r]).some((reason) => reason.key === OTHER)));
  });

  it("semanas com estado e no máximo 3 motivos", () => {
    const weeks = readWeeks(list);
    assert.ok(weeks.length >= 9 && weeks.every((w) => w.reasons.length <= 3));
  });

  it("o que costuma coincidir: o nome neutro do fator, só fora da margem", () => {
    const effect = { key: "carga da semana", label: "carga da semana", pct: 2, support: 40, marginPct: 0.5 };
    assert.deepEqual(profileLines([effect], [], 70), [
      { key: "{factor} — em média cerca de {s} s mais devagar por 100 m", vars: { s: 1.4, factor: { key: "carga da semana" } } },
    ]);
    assert.deepEqual(profileLines([{ ...effect, marginPct: 2.5 }], [], 70), []);
  });

  it("declive da carga: precisa de 6 semanas", () => {
    assert.equal(loadSlope([1, 2, 3].map((i) => ({ week: `w${i}`, km: i * 10, devPct: i, n: 5 }))), null);
    const s = loadSlope([10, 20, 30, 40, 50, 60].map((km, i) => ({ week: `w${i}`, km, devPct: km / 10 + (i % 2) * 0.1, n: 5 })))!;
    assert.ok(Math.abs(s.per10Pct - 1) < 0.05 && s.marginPct > 0 && s.n === 6);
  });
});
