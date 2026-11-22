import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SCM_TO_LCM } from "./indicators";
import { rep } from "./test-reps";
import { costLevel, costPoints, thresholdSpeed } from "./training-cost";
import type { TrainingRep } from "./training-context";

const DAY = "2026-11-20";
const near = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

/** 4 reps of 100 free A3 in each workout (dates in the 42 days before DAY): 12 reps in 3 workouts by default. */
function a3(dates = ["2026-11-02", "2026-11-09", "2026-11-16"], timeS = 80, over: Partial<TrainingRep> = {}): TrainingRep[] {
  return dates.flatMap((date, i) => [1, 2, 3, 4].map((k) => rep({ date, timeS, workoutId: `w${i}`, repInSegment: k, ...over })));
}

describe("escala de 0 a 10", () => {
  it("1 ponto = 500 m-L e o nível sobe de 2 em 2 pontos, até máximo", () => {
    assert.equal(costPoints(3850), 7.7);
    assert.deepEqual([0, 1.99, 2, 7.7, 8, 12].map(costLevel), [0, 0, 1, 3, 4, 4]);
  });
});

describe("velocidade de limiar (vL), só de treino e só antes do dia", () => {
  it("é a mediana das reps A3 de livres sem material, dividida por 0,975", () => {
    near(thresholdSpeed(a3(), DAY), 100 / 80 / 0.975);
  });

  it("sem 3 treinos não há vL", () => {
    assert.equal(thresholdSpeed(a3(["2026-11-02", "2026-11-09"]).concat(a3(["2026-11-09"])), DAY), null);
  });

  it("ignora o próprio dia e o que tem mais de 42 dias", () => {
    assert.equal(thresholdSpeed(a3(["2026-11-02", "2026-11-09", DAY]), DAY), null);
    assert.equal(thresholdSpeed(a3(["2026-10-08", "2026-11-09", "2026-11-16"]), DAY), null);
    near(thresholdSpeed(a3(["2026-10-09", "2026-11-09", "2026-11-16"]), DAY), 100 / 80 / 0.975);
  });

  it("piscina curta converte para longa", () => {
    near(thresholdSpeed(a3(undefined, 80, { course: "scm" }), DAY), 100 / (80 * SCM_TO_LCM) / 0.975);
  });

  it("material, outros estilos, 50 m e aquecimento não contam", () => {
    const two = a3(["2026-11-02", "2026-11-09"]);
    near(thresholdSpeed(two.concat(a3(["2026-11-16"], 80, { workoutId: "w2" })), DAY), 100 / 80 / 0.975);
    for (const over of [{ gear: ["fins"] }, { stroke: "back" }, { distanceM: 50 }, { blockType: "warmup" }] as Partial<TrainingRep>[]) {
      assert.equal(thresholdSpeed(two.concat(a3(["2026-11-16"], 80, { workoutId: "w2", ...over })), DAY), null);
    }
  });

  it("uma série longa com pouco descanso só pode subir a vL", () => {
    const long = (timeS: number) =>
      [1, 2, 3, 4, 5, 6, 7, 8].map((k) => rep({ date: "2026-11-18", timeS, workoutId: "long", repInSegment: k, intensity: "A2", restSeconds: 80 }));
    near(thresholdSpeed(a3().concat(long(76)), DAY), 100 / 76);
    near(thresholdSpeed(a3().concat(long(84)), DAY), 100 / 80 / 0.975);
  });
});
