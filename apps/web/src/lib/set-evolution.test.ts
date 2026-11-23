import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setTrends, setTypeKey } from "./set-evolution";
import { rep } from "./test-reps";
import type { TrainingRep } from "./training-context";

const DATES = ["2026-10-01", "2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29"];
const FROM = "2026-10-01";
const TO = "2026-11-30";

/** One visit per best time, each with its best rep and a slower one. */
const visits = (bests: number[], over: Partial<TrainingRep> = {}) =>
  bests.flatMap((bestS, i) => [bestS, bestS + 1].map((timeS) => rep({ date: DATES[i], workoutId: `w${i}`, timeS, ...over })));

describe("evolução por tipo de série", () => {
  it("melhor das 2 primeiras visitas contra a melhor das 2 últimas", () => {
    const [trend] = setTrends(visits([70, 71, 69.5, 70.2, 68.9]), FROM, TO);
    assert.equal(trend.window, 2);
    assert.equal(trend.firstBestS, 70);
    assert.equal(trend.lastBestS, 68.9);
    assert.equal(trend.state, "faster");
    assert.equal(trend.visits.length, 5);
    assert.deepEqual([trend.visits[0].bestS, trend.visits[0].worstS], [70, 71]);
  });

  it("um dia mau no fim não apaga a tendência", () => {
    const [trend] = setTrends(visits([70, 69, 69, 69.2, 72]), FROM, TO);
    assert.equal(trend.lastBestS, 69.2);
    assert.equal(trend.state, "normal");
  });

  it("com 3 visitas compara a primeira com a última", () => {
    const [trend] = setTrends(visits([70, 70.5, 71.5]), FROM, TO);
    assert.equal(trend.window, 1);
    assert.ok(Math.abs(trend.pct - 2.142857) < 1e-6);
    assert.equal(trend.state, "slower");
  });

  it("uma visita não tem tendência", () => {
    assert.deepEqual(setTrends(visits([70]), FROM, TO), []);
  });

  it("outro descanso é outra série", () => {
    const rows = [...visits([70, 70], { restSeconds: 90 }), ...visits([71, 71], { restSeconds: 100 })];
    assert.notEqual(setTypeKey(rows[0]), setTypeKey(rows[rows.length - 1]));
    assert.equal(setTrends(rows, FROM, TO).length, 2);
  });

  it("ignora aquecimento e visitas fora do período", () => {
    assert.deepEqual(setTrends(visits([70, 69], { blockType: "warmup" }), FROM, TO), []);
    assert.deepEqual(setTrends(visits([70, 69]), "2026-10-02", TO), []);
    assert.deepEqual(setTrends(visits([70, 69]), FROM, "2026-10-07"), []);
  });
});
