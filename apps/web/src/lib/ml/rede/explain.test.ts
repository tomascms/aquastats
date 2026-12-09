import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { TrainingRep } from "../../training-context";
import type { BaseDay } from "./base";
import { explainRede, learnedRede, OTHER, screenInputs } from "./explain";
import { REDE_COLUMNS, REDE_GENERAL, redeVector, type RedeFeatureRow } from "./features";
import { FRASE } from "./frases";
import { baseTerms, porqueOf } from "./predict";
import type { ScreenPrediction } from "./screen";
import { attribute, type RedeModel } from "./trees";

const terms = { structural: Math.log(30), form: 0.03, returnDeficit: 0, day: -0.004, session: 0.02, set: 0.002 };
const base: BaseDay = { mean: 30 * Math.exp(0.03 - 0.004 + 0.02 + 0.002), lo: 29, hi: 33, terms, logSd: 0.02 };
const LEVEL = 30;

const rep = (id: string, date: string, timeS = 31): TrainingRep => ({ log: { id }, date, timeS, distanceM: 50 }) as unknown as TrainingRep;
/** Every input defined (0), except the named columns, which are missing (NaN). */
const row = (...missing: string[]): RedeFeatureRow => {
  const x = REDE_COLUMNS.map((name) => (missing.includes(name) ? Number.NaN : 0));
  return { general: Float32Array.from(x.slice(0, REDE_GENERAL.length)), health: Float32Array.from(x.slice(REDE_GENERAL.length)) };
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const sum = (rep: { levelS: number; factors: { seconds: number }[] }) => rep.levelS + rep.factors.reduce((s, f) => s + f.seconds, 0);

/** 10 earlier days (one rep each, every input defined) and the rep explained, on day 11. */
const days = Array.from({ length: 11 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const earlier = days.slice(0, 10).map((date, i) => rep(`e${i}`, date));
const target = rep("t", days[10], 31.4);
function explainOne(p: ScreenPrediction, features = new Map(earlier.map((r) => [r.log.id, row()]))) {
  features.set("t", row());
  return explainRede([...earlier, target], new Map([["t", p]]), new Map([["t", base]]), features).get("t");
}

describe("explicação da rede: repartição exata", () => {
  it("previsão de recurso com correção: nível + Σ segundos = esperado (1e-9); margem = meia-largura do intervalo", () => {
    const mean = base.mean * Math.exp(0.02);
    const p: ScreenPrediction = { mean, lo: mean - 1.2, hi: mean + 1.6, source: "recurso", revistaCom: [], porque: porqueOf(mean, [...baseTerms(base), ["sleepDelta", -0.01], ["weeklyKm", 0.005]]) };
    const e = explainOne(p)!;
    close(e.levelS, LEVEL);
    close(e.expectedS, mean);
    close(sum(e), e.expectedS);
    close(e.marginS, 1.4);
    assert.equal(e.actualS, 31.4);
    // Every base term is named (the session's too); the rede's top-3 key named; the rest of the correction neutral.
    const keys = e.factors.map((f) => f.key);
    for (const key of [FRASE.f_form, FRASE.f_day, FRASE.f_session, FRASE.f_set, FRASE.sleepDelta, OTHER]) assert.ok(keys.includes(key), `${key}: ${keys}`);
    assert.ok(e.factors.find((f) => f.key === FRASE.sleepDelta)!.seconds < 0);
  });

  it("previsão do ledger diferente da base de hoje: a identidade mantém-se e nada fica num fator nomeado por inventar", () => {
    const p: ScreenPrediction = { mean: 33.5, lo: 32, hi: 35, source: "ledger", revistaCom: [], porque: [{ key: "form", seconds: 0.9 }, { key: "weeklyKm", seconds: 0.4 }] };
    const e = explainOne(p)!;
    close(sum(e), 33.5);
    close(e.marginS, 1.5);
    // weeklyKm: exactly the ledger's own log contribution, split like the others.
    const shares = e.factors.reduce((s, f) => s + f.seconds, 0);
    const total = Math.log(33.5 / LEVEL);
    close(e.factors.find((f) => f.key === FRASE.weeklyKm)!.seconds, (shares * -Math.log1p(-0.4 / 33.5)) / total);
  });

  it("base sozinha (sem correção nem ledger): só os termos da base", () => {
    const p: ScreenPrediction = { mean: base.mean, lo: base.lo, hi: base.hi, source: "recurso", revistaCom: [], porque: porqueOf(base.mean, baseTerms(base)) };
    const e = explainOne(p)!;
    close(sum(e), base.mean);
    assert.ok(!e.factors.some((f) => f.key === OTHER));
  });

  it("sem previsão do ecrã, sem intervalo ou sem base: a rep não é explicada (nada inventado)", () => {
    const p: ScreenPrediction = { mean: 31, lo: null, hi: null, source: "recurso", revistaCom: [], porque: [] };
    assert.equal(explainOne(p), undefined);
    const features = new Map([["t", row()]]);
    assert.equal(explainRede([target], new Map(), new Map([["t", base]]), features).size, 0);
    const ok: ScreenPrediction = { mean: 31, lo: 30, hi: 32, source: "ledger", revistaCom: [], porque: [] };
    assert.equal(explainRede([target], new Map([["t", ok]]), new Map(), features).size, 0);
  });
});

describe("entradas do job do ecrã", () => {
  it("base e linha de features de cada rep (valores pela ordem de REDE_COLUMNS, NaN mantido), uma vez por resultado", () => {
    const valores = REDE_COLUMNS.map((_, i) => (i === 3 ? Number.NaN : i));
    const reps = { a: { base, entradas: [], valores }, b: { entradas: [] } };
    const inputs = screenInputs(reps);
    assert.equal(inputs.base.get("a"), base);
    assert.equal(inputs.base.has("b") || inputs.features.has("b"), false);
    assert.deepEqual(Array.from(redeVector(inputs.features.get("a")!)), valores);
    assert.equal(screenInputs(reps), inputs);
  });
});

describe("explicação da rede: suporte", () => {
  const p = (): ScreenPrediction => {
    const mean = base.mean * Math.exp(0.02);
    return { mean, lo: mean - 1, hi: mean + 1, source: "recurso", revistaCom: [], porque: porqueOf(mean, [["weeklyKm", 0.012], ["sleepDelta", -0.003]]) };
  };
  it("um fator com 7 reps anteriores de suporte não é nomeado; vai para a parcela neutra", () => {
    // weeklyKm defined in 7 of the 10 earlier reps.
    const features = new Map(earlier.map((r, i) => [r.log.id, i < 3 ? row("weeklyKm") : row()]));
    const e = explainOne(p(), features)!;
    assert.ok(!e.factors.some((f) => f.key === FRASE.weeklyKm));
    assert.ok(e.factors.some((f) => f.key === OTHER));
    close(sum(e), e.expectedS);
    for (const f of e.factors) if (f.key !== OTHER) assert.ok(f.support >= 8, `${f.key} ${f.support}`);
  });

  it("com 8 é nomeado, com o suporte contado só em reps de dias anteriores", () => {
    const features = new Map(earlier.map((r, i) => [r.log.id, i < 2 ? row("weeklyKm") : row()]));
    const e = explainOne(p(), features)!;
    assert.equal(e.factors.find((f) => f.key === FRASE.weeklyKm)?.support, 8);
    assert.equal(e.factors.find((f) => f.key === FRASE.f_form)?.support, 10);
  });
});

// Synthetic data (ml/scripts/rede_trees_fixture.py): a 40-tree LightGBM dump over the 34 rede columns.
const F = JSON.parse(readFileSync(join(__dirname, "trees.fixture.json"), "utf8")) as { columns: string[]; categorical: string[]; dump: RedeModel["dump"]; X: (number | null)[][] };
const model: RedeModel = { modelo: "t", featureVersion: "1", baseVersion: "1.0.1+p1", columns: F.columns, categorical: F.categorical, dump: F.dump, conformal: 1 };

describe("o que a rede aprendeu do atleta", () => {
  const xs = F.X.map((r) => Float32Array.from(r, (v) => (v === null ? Number.NaN : v)));
  const rows = xs.map((_, i) => rep(`r${i}`, "2026-11-01"));
  const features = new Map(xs.map((x, i) => [`r${i}`, { general: x.slice(0, REDE_GENERAL.length), health: x.slice(REDE_GENERAL.length) }]));

  it("média de attribute por coluna nas reps com a feature definida, em %; nunca com menos de 8 reps", () => {
    const { effects, n } = learnedRede(rows, model, features);
    assert.equal(n, xs.length);
    assert.ok(effects.length > 0);
    for (const effect of effects) {
      assert.ok(effect.support >= 8, `${effect.key} ${effect.support}`);
      // The columns that read the same phrase (with 8+ reps), each its mean over the reps where it is defined.
      let log = 0;
      REDE_COLUMNS.forEach((name, j) => {
        const defined = xs.filter((x) => Number.isFinite(x[j]));
        if (FRASE[name] === effect.key && defined.length >= 8) log += defined.reduce((s, x) => s + attribute(model, x)[j], 0) / defined.length;
      });
      close(effect.pct, Math.expm1(log) * 100);
    }
  });

  it("uma coluna definida em só 7 reps não é nomeada", () => {
    // A column the trees use, with a phrase of its own.
    const used = REDE_COLUMNS.findIndex((name, c) => REDE_COLUMNS.filter((o) => FRASE[o] === FRASE[name]).length === 1 && xs.some((x) => attribute(model, x)[c] !== 0));
    assert.ok(used >= 0);
    const name = REDE_COLUMNS[used];
    assert.ok(learnedRede(rows, model, features).effects.some((e) => e.key === FRASE[name]), name);
    const sparse = new Map(
      xs.map((x, i) => {
        const y = Float32Array.from(x);
        if (i >= 7) y[used] = Number.NaN;
        return [`r${i}`, { general: y.slice(0, REDE_GENERAL.length), health: y.slice(REDE_GENERAL.length) }];
      }),
    );
    assert.ok(!learnedRede(rows, model, sparse).effects.some((e) => e.key === FRASE[name]), name);
  });
});

describe("os componentes já não dependem do modelo antigo", () => {
  it("tempos explicados, história da prova e explained-times compilam sem importar training-prediction", () => {
    const files = ["../../../components/analise/tempos-explicados.tsx", "../../../components/competicoes/race-story.tsx", "../../explained-times.ts", "./explain.ts"];
    for (const file of files) assert.doesNotMatch(readFileSync(join(__dirname, file), "utf8"), /training-prediction/, file);
  });
});
