import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { judgedMetrics, normalBand, outsideNormal, type MetricKey, type MetricPoint } from "./normal-band";

const points = (values: (number | null)[]): MetricPoint[] =>
  values.map((value, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, workoutId: null, value }));
const series = (over: Partial<Record<MetricKey, (number | null)[]>>) => ({
  sleep: points(over.sleep ?? []),
  recovery: points(over.recovery ?? []),
  cost: points(over.cost ?? []),
  slowReps: points(over.slowReps ?? []),
});

describe("faixa do normal", () => {
  it("média ± 2 desvios, com desvio mínimo", () => {
    assert.deepEqual(normalBand([8, 8, 8, 8, 8, 8], 0.45), { lo: 8 - 0.9, hi: 8 + 0.9, mid: 8 });
  });

  it("com menos de 4 valores não há faixa", () => {
    assert.equal(normalBand([8, 8, 8], 0.45), null);
    assert.deepEqual(outsideNormal(series({ sleep: [8, 8, 8, 6] })), []);
  });

  it("usa só os últimos 12 valores", () => {
    assert.equal(normalBand([100, ...Array(12).fill(8)], 0.45)?.mid, 8);
  });
});

describe("medidas com normal", () => {
  it("só com 4 valores antes do último, e o último dentro do período", () => {
    const s = series({ sleep: [8, 8, 8, 8], recovery: [4, null, 4, 4, 4, 4] });
    assert.deepEqual(judgedMetrics(s, "2026-11-01"), ["recovery"]);
    assert.deepEqual(judgedMetrics(s, "2026-11-07"), []);
  });
});

describe("sinais fora do normal", () => {
  it("sono abaixo do normal é sinal; sono a mais não", () => {
    const [flag, ...rest] = outsideNormal(series({ sleep: [8, 8, 8, 8, 8, 8, 6] }));
    assert.equal(rest.length, 0);
    assert.equal(flag.metric, "sleep");
    assert.equal(flag.value, 6);
    assert.equal(flag.date, "2026-11-07");
    assert.ok(Math.abs(flag.band.lo - 7.1) < 1e-9);
    assert.deepEqual(outsideNormal(series({ sleep: [8, 8, 8, 8, 8, 8, 9.5] })), []);
  });

  it("custo acima do normal é sinal (σ mínimo 250)", () => {
    const [flag] = outsideNormal(series({ cost: [...Array(6).fill(3000), 3700] }));
    assert.equal(flag.metric, "cost");
    assert.equal(flag.band.hi, 3500);
    assert.deepEqual(outsideNormal(series({ cost: [...Array(6).fill(3000), 3400] })), []);
  });

  it("só as 3 últimas com valor contam", () => {
    assert.deepEqual(outsideNormal(series({ sleep: [8, 8, 8, 8, 8, 6, 8, 8, 8] })), []);
    assert.equal(outsideNormal(series({ sleep: [8, 8, 8, 8, 8, 8, 6, null, null] })).length, 1);
  });
});
