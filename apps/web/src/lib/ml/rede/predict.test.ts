import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { habitualLevel } from "../../habitual";
import type { TrainingRep } from "../../training-context";
import type { WellnessEntry } from "../../types";
import { dayNumber, isoDay, isPlanned, type AthleteInfo, type DayLoad, type TeamData } from "../backtest";
import { withFallbacks } from "../production";
import type { BaseDay } from "./base";
import { REDE_GENERAL, redeFeatures, redeVector, type RedeInput } from "./features";
import { predictRede, withGroupPrev } from "./predict";
import { attribute, evaluate, type RedeModel } from "./trees";

// The trees of trees.fixture.json (synthetic) on a small hand-made team: only the TrainingRep fields that are read.
const F = JSON.parse(readFileSync(join(__dirname, "trees.fixture.json"), "utf8")) as Pick<RedeModel, "columns" | "categorical" | "dump">;
const model: RedeModel = { modelo: "2026-12-08T03:30:00+00:00", featureVersion: "1", baseVersion: "1.0.1+p1", columns: F.columns, categorical: F.categorical, dump: F.dump, conformal: 1.5 };

const D0 = dayNumber("2026-01-05");
const day = (i: number) => isoDay(D0 + i);
let next = 0;

function rep(athleteId: string, i: number, timeS = 30): TrainingRep {
  const workoutId = `w${i}`;
  return {
    log: { id: `r${next++}`, athleteId, workoutId, blockId: "b", repNumber: 1, mm: 0, ss: 30, cc: 0, splits: [], stroke: "free", pending: false, recordedAt: "" },
    timeS,
    lowS: timeS,
    precisionS: 0,
    workoutId,
    blockId: "b",
    date: day(i),
    shift: "morning",
    distanceM: 50,
    stroke: "free",
    course: "scm",
    gear: [],
    repInSegment: 1,
    restSeconds: 60,
    intensity: "A1",
    loadBeforeM: 0,
    weeklyLoadM: 0,
    trainedEarlierToday: false,
  } as unknown as TrainingRep;
}

const terms = { structural: 0.1, form: 0.03, returnDeficit: 0, day: -0.004, session: 0.02, set: 0.002 };
const baseOf = (mean: number): BaseDay => ({ mean, lo: mean * 0.97, hi: mean * 1.04, terms, logSd: 0.02 });

function team(rows: TrainingRep[], athletes: AthleteInfo[]): TeamData {
  const byAthlete = new Map<string, TrainingRep[]>();
  for (const row of rows) byAthlete.set(row.log.athleteId, [...(byAthlete.get(row.log.athleteId) ?? []), row]);
  const load = new Map<string, Map<string, DayLoad>>();
  for (const row of rows) {
    const days = load.get(row.log.athleteId) ?? new Map<string, DayLoad>();
    load.set(row.log.athleteId, days);
    days.set(row.date, { meters: 2000, load: 1, sessions: 1 });
  }
  return { rows: byAthlete, athletes: new Map(athletes.map((a) => [a.id, a])), load, anchorDay: D0 - 1 };
}

const athlete = (id: string, group = "A", wellness: WellnessEntry[] = []): AthleteInfo => ({ id, group, wellness, dateOfBirth: "2010-03-01", gender: "F" });
// "a" logs sleep and recovery every day and a gym on day 3; "c" logs the same with no gym; "b" logs nothing.
const wellnessOf = (gym: WellnessEntry["gym"]): WellnessEntry[] => [0, 1, 2, 3].map((i) => ({ date: day(i), sleepHours: [8, 7, 9, 6][i], recovery: [3, 4, 3, 2][i], gym: i === 3 ? gym : null }));
const NaNTime = Number.NaN;
const rows = [rep("a", 0, 30), rep("a", 1, 31), rep("a", 2, 32), rep("a", 3, NaNTime), rep("b", 0), rep("b", 1), rep("b", 2), rep("b", 3, NaNTime), rep("c", 0), rep("c", 1), rep("c", 2), rep("c", 3, NaNTime)];
const [planA, planB, planC] = [rows[3], rows[7], rows[11]];
const input = (base = new Map(rows.map((row) => [row.log.id, baseOf(30)]))): RedeInput => ({
  team: team(rows, [athlete("a", "A", wellnessOf("strength")), athlete("b"), athlete("c", "A", wellnessOf(null))]),
  plans: [],
  races: [],
  base,
});
const close = (a: number | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

describe("previsão da rede no aparelho", () => {
  it("média = base·exp(soma das folhas); intervalo = o da base com as meias-larguras log × conformal, recentrado", () => {
    const out = predictRede(input(), model, true, isPlanned);
    const features = redeFeatures(input(), isPlanned);
    let moved = 0;
    for (const row of [planA, planB]) {
      const p = out.get(row.log.id)!;
      const b = baseOf(30);
      const x = redeVector(features.get(row.log.id)!);
      assert.equal(p.camada, "rede");
      assert.equal(p.modelo, model.modelo);
      assert.equal(p.model, "rede");
      close(p.mean, b.mean * Math.exp(evaluate(model, x)));
      close(p.lo, p.mean * Math.exp(-Math.log(b.mean / b.lo) * model.conformal));
      close(p.hi, p.mean * Math.exp(Math.log(b.hi / b.mean) * model.conformal));
      if (Math.abs(p.mean - b.mean) > 1e-6) moved += 1;
    }
    assert.ok(moved > 0, "as árvores não mexeram em nenhuma rep");
  });

  it("interruptor desligado ou sem modelo: a base, com camada 'base', sem exceção", () => {
    for (const [m, enabled] of [[model, false], [null, true]] as const) {
      const p = predictRede(input(), m, enabled, isPlanned).get(planA.log.id)!;
      assert.equal(p.camada, "base");
      assert.equal(p.modelo, null);
      assert.equal(p.mean, 30);
      assert.equal(p.lo, baseOf(30).lo);
      assert.equal(p.hi, baseOf(30).hi);
    }
  });

  it("entradas: só o que o atleta tinha nesse dia (sem sono registado, sem 'sono'; ginásio só se registado)", () => {
    const out = predictRede(input(), model, true, isPlanned);
    assert.deepEqual(out.get(planA.log.id)!.entradas, ["sono", "recuperacao", "ginasio"]);
    assert.deepEqual(out.get(planB.log.id)!.entradas, []);
    // A wellness entry with gym: null is no gym logged: adding the gym later must be able to revise the prediction (§6.7).
    assert.deepEqual(out.get(planC.log.id)!.entradas, ["sono", "recuperacao"]);
  });

  it("porquê: até 3, termos da base e colunas da rede por |c|, segundos = média·(1 − exp(−c))", () => {
    const p = predictRede(input(), model, true, isPlanned).get(planA.log.id)!;
    const x = redeVector(redeFeatures(input(), isPlanned).get(planA.log.id)!);
    const contrib = attribute(model, x);
    const all: [string, number][] = [["form", terms.form], ["returnDeficit", terms.returnDeficit], ["day", terms.day], ["set", terms.set], ...model.columns.map((key, i): [string, number] => [key, contrib[i]])];
    const top = all.filter(([, c]) => c !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
    assert.deepEqual(p.porque.map((item) => item.key), top.map(([key]) => key));
    p.porque.forEach((item, i) => close(item.seconds, p.mean * (1 - Math.exp(-top[i][1]))));
    // Without the network layer: only the base's terms, never structural or session.
    const base = predictRede(input(), null, true, isPlanned).get(planA.log.id)!;
    assert.deepEqual(base.porque.map((item) => item.key), ["form", "day", "set"]);
    close(base.porque[0].seconds, 30 * (1 - Math.exp(-terms.form)));
  });

  it("rep sem base: o habitual sem intervalo (withFallbacks), com camada 'base'", () => {
    const athleteRows = input().team.rows.get("a")!;
    const usual = habitualLevel(athleteRows, planA)!;
    assert.equal(usual.levelS, 31);
    const fallback = withFallbacks(input().team, new Map(), isPlanned).get(planA.log.id)!;
    assert.equal(fallback.mean, usual.levelS);
    assert.equal(fallback.lo, undefined);
    assert.equal(fallback.hi, undefined);
    const base = new Map(rows.filter((row) => row !== planA).map((row) => [row.log.id, baseOf(30)]));
    const p = predictRede(input(base), model, true, isPlanned).get(planA.log.id)!;
    assert.equal(p.camada, "base");
    assert.equal(p.mean, usual.levelS);
    assert.equal(p.lo, undefined);
    assert.deepEqual(p.entradas, ["sono", "recuperacao", "ginasio"]);
  });
});

describe("base pedida para a previsão (Ruling 12)", () => {
  // Group A swam on days 0, 1 and 2 and plans day 4; group B swam on day 3 only and plans nothing.
  const rowsA = [0, 1, 2].flatMap((i) => [rep("a", i), rep("b", i)]);
  const rowB = rep("c", 3);
  const plannedA = rep("a", 4, NaNTime);
  const all = [...rowsA, rowB, plannedA];
  const data = team(all, [athlete("a"), athlete("b"), athlete("c", "B")]);
  const want = withGroupPrev(data, isPlanned);

  it("as reps pedidas e as da última sessão anterior de cada grupo pedido, e só essas", () => {
    assert.ok(want(plannedA));
    assert.deepEqual(rowsA.filter(want).map((row) => row.date), [day(2), day(2)]);
    assert.equal(want(rowB), false);
  });

  it("com essa base, grpPrev tem valor; só com a das reps pedidas é NaN", () => {
    const GRP = REDE_GENERAL.indexOf("grpPrev");
    const grpPrev = (pick: (row: TrainingRep) => boolean) => {
      const base = new Map(all.filter(pick).map((row) => [row.log.id, baseOf(30)]));
      return redeFeatures({ team: data, plans: [], races: [], base }, isPlanned).get(plannedA.log.id)!.general[GRP];
    };
    close(grpPrev(want), 0);
    assert.ok(Number.isNaN(grpPrev(isPlanned)));
  });
});
