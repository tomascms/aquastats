import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SCM_TO_LCM } from "./indicators";
import { rep } from "./test-reps";
import { costLevel, costPoints, thresholdSpeed, workoutCost, type CostInput } from "./training-cost";
import type { TrainingRep } from "./training-context";
import type { BlockType, Intensity, SetSegment, Workout, WorkoutBlock } from "./types";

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

const seg = (reps: number, distanceM: number, intensity: Intensity): SetSegment =>
  ({ reps, distanceM, intensity, sendOffSeconds: 0, fromBlock: false, gear: [], details: [], splitMarks: [] });
const block = (id: string, type: BlockType, segments: SetSegment[], over: Partial<WorkoutBlock> = {}): WorkoutBlock =>
  ({ id, type, rounds: 1, noSendOff: false, segments, betweenRounds: null, ...over });
const workout = (blocks: WorkoutBlock[]): Workout => ({ id: "w", title: "T", date: DAY, shift: "morning", course: "lcm", athleteIds: ["a"], blocks });
const plan = () => workout([block("q", "warmup", [seg(1, 400, "SUAVE")]), block("m", "main", [seg(4, 100, "A3")]), block("r", "recovery", [seg(1, 200, "SUAVE")])]);
const main4 = (over: Partial<WorkoutBlock> = {}) => workout([block("m", "main", [seg(4, 100, "A3")], over)]);
const timed = (times: number[], over: Partial<TrainingRep> = {}) =>
  times.map((timeS, i) => rep({ date: DAY, timeS, workoutId: "w", blockId: "m", innerRep: i + 1, repInSegment: i + 1, ...over }));
const VL = 100 / 80 / 0.975;
const usualAt = (rows: TrainingRep[], levelS: number, n = 30) => new Map(rows.map((r) => [r.log.id, { levelS, n }]));
const cost = (input: Partial<CostInput> & { workout: Workout }) => workoutCost({ reps: [], usual: new Map(), vL: null, share: 1, gym: null, ...input });
const base = (d: number, IF: number) => d * IF ** 2 + (IF > 1 ? 3 * d * (1 - 1 / IF) : 0);
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

describe("custo de um treino", () => {
  it("só com o plano escrito: d × IF² da zona, por grupo", () => {
    const c = cost({ workout: plan() });
    close(c.ml, 400 * 0.8 ** 2 + 400 * 0.975 ** 2 + 200 * 0.8 ** 2);
    close(c.ml, 764.25);
    assert.equal(c.source, "plan");
    close(c.byGroup.leve, 384);
    close(c.byGroup.A3, 380.25);
    assert.equal(c.metres, 1000);
  });

  it("mais lento do que costuma nunca baixa o custo, e o extra fica à parte", () => {
    const at = (t: number) => {
      const reps = timed([t, t, t, t], { restSeconds: 100 });
      return cost({ workout: main4(), reps, usual: usualAt(reps, 80), vL: VL });
    };
    assert.ok(at(84).ml >= at(80).ml);
    assert.ok(at(84).extraMl > 0);
    assert.equal(at(80).extraMl, 0);
    assert.ok(at(76).ml > at(80).ml);
  });

  it("dentro de ±1 % do costume conta como o costume", () => {
    const at = (t: number) => {
      const reps = timed([t, t, t, t]);
      return cost({ workout: main4(), reps, usual: usualAt(reps, 80), vL: VL }).ml;
    };
    close(at(80.5), at(80));
  });

  it("menos descanso custa mais; sem saída o fator é 1", () => {
    const at = (restSeconds: number, over: Partial<WorkoutBlock> = {}) => {
      const reps = timed([80, 80, 80, 80], { restSeconds });
      return cost({ workout: main4(over), reps, usual: usualAt(reps, 80), vL: VL }).ml;
    };
    assert.ok(at(90) > at(110));
    close(at(90, { noSendOff: true }), 4 * 100 * 0.975 ** 2);
  });

  it("uma rep sem tempo numa série medida entra com o IF mediano da série", () => {
    const reps = timed([76, 78, 80]);
    const IF = (t: number) => Math.max(100 / t / VL, 0.975);
    const c = cost({ workout: main4(), reps, vL: VL });
    close(c.ml, base(100, IF(76)) + base(100, IF(78)) + base(100, IF(80)) + base(100, IF(78)));
    assert.equal(c.source, "times");
  });

  it("acima do limiar soma 3 × d × (1 − 1/IF)", () => {
    const one = workout([block("m", "main", [seg(1, 100, "A3")])]);
    const IF = 100 / 76 / VL;
    close(cost({ workout: one, reps: timed([76]), vL: VL }).ml, 100 * IF ** 2 + 3 * 100 * (1 - 1 / IF));
  });

  it("ginásio soma ao custo; a parte do treino que não nadou só divide o que não tem tempo", () => {
    const gym = cost({ workout: plan(), gym: "strength" });
    assert.equal(gym.gymMl, 150);
    close(gym.ml, 764.25 + 150);
    close(cost({ workout: plan(), share: 0.5 }).ml, 764.25 / 2);
    const withMain = (share: number) => cost({ workout: plan(), reps: timed([80, 80, 80, 80]), vL: VL, share }).ml;
    close(withMain(1) - withMain(0.5), (400 * 0.8 ** 2 + 200 * 0.8 ** 2) / 2);
  });

  it("um aquecimento cronometrado conta inteiro e não faz do custo 'pelos tempos'", () => {
    const warm = timed([360], { blockId: "q", blockType: "warmup", intensity: "SUAVE", distanceM: 400 });
    const c = cost({ workout: plan(), reps: warm, share: 0.5 });
    close(c.ml, 400 * 0.8 ** 2 + (400 * 0.975 ** 2 + 200 * 0.8 ** 2) / 2);
    assert.equal(c.source, "plan");
  });

  it("atleta sem costume nem vL: IF da zona e nunca NaN", () => {
    const c = cost({ workout: main4(), reps: timed([80, 81, 79, 80]) });
    assert.equal(c.source, "times");
    close(c.ml, 4 * 100 * 0.975 ** 2);
    for (const value of [c.ml, c.extraMl, c.gymMl, c.metres, ...Object.values(c.byGroup)]) assert.ok(Number.isFinite(value));
  });
});
