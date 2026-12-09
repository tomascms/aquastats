import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TrainingRep } from "../../training-context";
import type { RaceSession, SeasonPlan, WellnessEntry } from "../../types";
import { dayNumber, isoDay, type AthleteInfo, type DayLoad, type TeamData } from "../backtest";
import type { BaseDay } from "./base";
import { REDE_COLUMNS, REDE_GENERAL, REDE_HEALTH, redeFeatures, redeVector, type RedeInput } from "./features";

// Equipa pequena feita à mão: só os campos de TrainingRep que as features leem.
const D0 = dayNumber("2026-01-05");
const day = (i: number) => isoDay(D0 + i);
let next = 0;

function rep(athleteId: string, i: number, over: Partial<TrainingRep> = {}): TrainingRep {
  const shift = over.shift ?? "morning";
  const workoutId = over.workoutId ?? `w${i}${shift}`;
  return {
    log: { id: `r${next++}`, athleteId, workoutId, blockId: "b", repNumber: 1, mm: 0, ss: 30, cc: 0, splits: [], stroke: "free", pending: false, recordedAt: "" },
    timeS: 30,
    lowS: 30,
    precisionS: 0,
    workoutId,
    date: day(i),
    shift,
    distanceM: 50,
    stroke: "free",
    course: "scm",
    repInSegment: 1,
    restSeconds: 60,
    intensity: "A1",
    loadBeforeM: 0,
    weeklyLoadM: 0,
    trainedEarlierToday: false,
    ...over,
  } as TrainingRep;
}

const terms = { structural: 0.1, form: 0.01, returnDeficit: 0, day: 0, session: 0, set: 0.002 };
const baseOf = (mean: number): BaseDay => ({ mean, lo: mean * 0.97, hi: mean * 1.03, terms, logSd: 0.02 });

function input(rows: TrainingRep[], athletes: AthleteInfo[], extra: Partial<RedeInput> = {}): RedeInput {
  const byAthlete = new Map<string, TrainingRep[]>();
  for (const row of rows) byAthlete.set(row.log.athleteId, [...(byAthlete.get(row.log.athleteId) ?? []), row]);
  const load = new Map<string, Map<string, DayLoad>>();
  for (const row of rows) {
    const days = load.get(row.log.athleteId) ?? new Map<string, DayLoad>();
    load.set(row.log.athleteId, days);
    days.set(row.date, { meters: 2000, load: 1, sessions: 1 });
  }
  const team: TeamData = { rows: byAthlete, athletes: new Map(athletes.map((a) => [a.id, a])), load, anchorDay: D0 - 1 };
  return { team, plans: [], races: [], base: new Map(rows.map((row) => [row.log.id, baseOf(30)])), ...extra };
}

const athlete = (id: string, group = "A", wellness: WellnessEntry[] = []): AthleteInfo => ({ id, group, wellness, dateOfBirth: "2010-03-01", gender: "F" });
const at = (name: (typeof REDE_GENERAL)[number]) => REDE_GENERAL.indexOf(name);
const all = () => true;

describe("features da rede", () => {
  it("34 colunas: 31 gerais e 3 de saúde, e o vetor junta-as por esta ordem", () => {
    assert.equal(REDE_COLUMNS.length, 34);
    assert.equal(REDE_GENERAL.length, 31);
    assert.deepEqual(REDE_HEALTH, ["sleepDelta", "sleepPrevDelta", "recoveryDelta"]);
    const rows = [rep("a", 0)];
    const f = redeFeatures(input(rows, [athlete("a")]), all).get(rows[0].log.id)!;
    const x = redeVector(f);
    assert.equal(x.length, 34);
    assert.deepEqual([...x.subarray(31)], [...f.health]);
  });

  it("atleta sem registo de sono: sleepDelta é NaN (não 0)", () => {
    const rows = [rep("a", 0), rep("a", 1)];
    const f = redeFeatures(input(rows, [athlete("a")]), all).get(rows[1].log.id)!;
    assert.ok(Number.isNaN(f.health[0]));
    assert.ok(Number.isNaN(f.health[1]));
    assert.ok(Number.isNaN(f.health[2]));
  });

  it("sono do dia menos a mediana dos 28 dias anteriores", () => {
    const wellness = [0, 1, 2, 3].map((i) => ({ date: day(i), sleepHours: [8, 7, 9, 6.5][i], gym: null, recovery: [3, 4, 3, 5][i] }));
    const rows = [rep("a", 3)];
    const f = redeFeatures(input(rows, [athlete("a", "A", wellness)]), all).get(rows[0].log.id)!;
    assert.equal(f.health[0], 6.5 - 8); // mediana de 8, 7, 9
    assert.equal(f.health[1], 9 - 7.5); // véspera: 9 − mediana de 8, 7
    assert.equal(f.health[2], 5 - 3);
  });

  it("9 dias seguidos de treino antes da rep: consecutiveDays === 9 (sem limite)", () => {
    const rows = Array.from({ length: 10 }, (_, i) => rep("a", i));
    const f = redeFeatures(input(rows, [athlete("a")]), all).get(rows[9].log.id)!;
    assert.equal(f.general[at("consecutiveDays")], 9);
  });

  it("seasonPhase: sem plano NaN; com macro taper 3", () => {
    const rows = [rep("a", 5)];
    const none = redeFeatures(input(rows, [athlete("a")]), all).get(rows[0].log.id)!;
    assert.ok(Number.isNaN(none.general[at("seasonPhase")]));
    const plan: SeasonPlan = {
      id: "p", name: "", description: "", start: day(0), end: day(30), mesos: [], tests: [], weeklyVolumes: [],
      macros: [{ id: "m1", type: "specific", start: day(0), end: day(3) }, { id: "m2", type: "taper", start: day(4), end: day(10) }],
      competitions: [{ id: "c", name: "", date: day(9) }],
    };
    const f = redeFeatures(input(rows, [athlete("a")], { plans: [plan] }), all).get(rows[0].log.id)!;
    assert.equal(f.general[at("seasonPhase")], 3);
    assert.equal(f.general[at("daysToNextCompetition")], 4);
  });

  it("grpPrev só usa sessões anteriores do mesmo grupo (nada do próprio dia)", () => {
    const a1d1 = rep("a1", 1, { timeS: 30 });
    const a1d2 = rep("a1", 2, { timeS: 33 });
    const a2d2 = rep("a2", 2, { timeS: 30 });
    const b1d2 = rep("b1", 2, { timeS: 27, workoutId: "wB" });
    const a1d3m = rep("a1", 3, { timeS: 36 });
    const a1d3t = rep("a1", 3, { shift: "afternoon", trainedEarlierToday: true });
    const b1d3 = rep("b1", 3, { workoutId: "wB3" });
    const a1d1only = rep("a2", 1, { timeS: 30 });
    const rows = [a1d1, a1d1only, a1d2, a2d2, b1d2, a1d3m, a1d3t, b1d3];
    const f = redeFeatures(input(rows, [athlete("a1"), athlete("a2"), athlete("b1", "B")]), all);
    const g = (row: TrainingRep) => f.get(row.log.id)!.general[at("grpPrev")];
    const expectA = (Math.log(33 / 30) + Math.log(30 / 30)) / 2;
    assert.ok(Math.abs(g(a1d3t) - expectA) < 1e-6, `${g(a1d3t)}`);
    assert.ok(Math.abs(g(a1d3m) - expectA) < 1e-6);
    assert.ok(Math.abs(g(b1d3) - Math.log(27 / 30)) < 1e-6);
    assert.ok(Math.abs(g(a1d2) - 0) < 1e-6);
    assert.ok(Number.isNaN(g(a1d1)));
    assert.ok(Number.isNaN(g(b1d2)));
  });

  it("nenhuma feature de uma rep muda quando se acrescentam reps, bem-estar e provas de dias posteriores", () => {
    const wellness: WellnessEntry[] = Array.from({ length: 14 }, (_, i) => ({ date: day(i), sleepHours: 7 + (i % 3) * 0.5, gym: i % 2 ? "strength" : null, gymWhen: "after", recovery: 3 + (i % 2) }));
    const athletesWith = (w: WellnessEntry[]) => [athlete("a1", "A", w), athlete("a2", "A", w), { ...athlete("b1", "B"), gender: "M" }];
    const race = (i: number) => ({ id: `x${i}`, athleteId: "a1", date: day(i), officialTimeS: 28 }) as RaceSession;
    const plan: SeasonPlan = {
      id: "p", name: "", description: "", start: day(0), end: day(40), mesos: [], tests: [], weeklyVolumes: [],
      macros: [{ id: "m", type: "general", start: day(0), end: day(40) }],
      competitions: [{ id: "c", name: "", date: day(20) }],
    };
    const make = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, k) => from + k).flatMap((i) => [
        rep("a1", i, { timeS: 30 + (i % 3), repInSegment: 1, weeklyLoadM: 1000 * i }),
        rep("a1", i, { timeS: 31 + (i % 2), repInSegment: 2, loadBeforeM: 100, weeklyLoadM: 1000 * i + 100, intensity: i % 2 ? "A3" : "A1" }),
        rep("a2", i, { timeS: 32 - (i % 2) }),
        rep("b1", i, { timeS: 29, workoutId: `wB${i}` }),
      ]);
    const early = make(0, 8);
    const late = make(8, 12);
    // Antes do corte (dia 8) só existe o passado; depois chegam reps, bem-estar e provas a partir do dia 8. Os planos ficam
    // iguais: olham para a frente por desenho.
    const before = redeFeatures(input(early, athletesWith(wellness.filter((e) => e.date < day(8))), { plans: [plan], races: [race(1)] }), all);
    const after = redeFeatures(input([...early, ...late], athletesWith(wellness), { plans: [plan], races: [race(1), race(8), race(9)] }), all);
    for (const row of early) assert.deepEqual(redeVector(after.get(row.log.id)!), redeVector(before.get(row.log.id)!), `${row.log.id} ${row.date}`);
    // O teste não é vazio: na última rep antes do corte as features que olham para trás têm valor.
    const x = redeVector(before.get(early.at(-3)!.log.id)!);
    for (const name of ["grpPrev", "consecutiveDays", "groupHardFrac3", "groupKm7", "daysSinceLastRep", "daysSinceLastRace", "plannedRestS", "clubActiveAthletes"] as const) {
      assert.ok(Number.isFinite(x[at(name)]), name);
    }
    assert.ok(Number.isFinite(x[REDE_GENERAL.length]), "sleepDelta");
    assert.equal(after.size, early.length + late.length);
  });
});
