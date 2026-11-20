import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../dates";
import type { TimeLog } from "../types";
import type { LedgerEntry } from "./ledger";
import { pilotReport, type PilotInput, type PilotReport } from "./pilot-report";

// Pre-registration §2–§4 on synthetic rows. D0 is a Monday; E0 = D0 + 14; looks on E0 + 44 and E0 + 72.
const D0 = "2027-01-04";
const E0 = addDays(D0, 14);
const LOOK1 = addDays(E0, 44);
const LOOK2 = addDays(E0, 72);
const ACTUAL = 60;

type Athlete = PilotInput["athletes"][number];
type Rep = { athlete: string; week: number; atual: number; v3: number; v3Inside?: boolean; atualSd?: number | null; v3Interval?: boolean };

const athlete = (id: string, extra: Partial<Athlete> = {}): Athlete => ({ id, gender: "M", primaryStroke: "free", ...extra });
const team = (count: number, extra: Partial<Athlete> = {}) => Array.from({ length: count }, (_, index) => athlete(`a${index}`, extra));

/** One rep: a time of 60 s, the atual and v3 errors in %, both predictions recorded before. */
function build(reps: Rep[], athletes: Athlete[], today: string, more: Partial<PilotInput> = {}): PilotInput {
  const entries: LedgerEntry[] = [];
  const timeLogs: TimeLog[] = [];
  const workouts = new Map<string, string>();
  const counters = new Map<string, number>();
  reps.forEach((rep, index) => {
    const date = addDays(D0, 7 * (rep.week - 1) + 2);
    const workoutId = `w${rep.week}`;
    workouts.set(workoutId, date);
    const repNumber = (counters.get(`${workoutId}|${rep.athlete}`) ?? 0) + 1;
    counters.set(`${workoutId}|${rep.athlete}`, repNumber);
    const common = { athleteId: rep.athlete, workoutId, blockId: "b", repNumber, targetDate: date, horizon: "day", confidence: null, details: {}, predictedAt: `${date}T08:00:00Z` };
    // Signs alternate so no bias alert comes from the fixture itself.
    const sign = index % 2 ? -1 : 1;
    const atualMean = ACTUAL * (1 + (sign * rep.atual) / 100);
    const v3Mean = ACTUAL * (1 + (sign * rep.v3) / 100);
    const v3Inside = rep.v3Inside ?? index % 5 !== 0;
    entries.push({
      ...common,
      id: `e${index}a`,
      model: "atual",
      modelVersion: "1",
      role: "champion",
      meanS: atualMean,
      loS: atualMean - 2,
      hiS: atualMean + 2,
      nominal: 0.6826894921370859,
      sdS: rep.atualSd === undefined ? 1 : rep.atualSd,
    });
    entries.push({
      ...common,
      id: `e${index}v`,
      model: "v3",
      modelVersion: "3.0",
      role: "challenger",
      meanS: v3Mean,
      loS: rep.v3Interval === false ? null : v3Inside ? v3Mean - 2 : ACTUAL + 1,
      hiS: rep.v3Interval === false ? null : v3Inside ? v3Mean + 2 : ACTUAL + 2,
      nominal: 0.8,
      sdS: 1,
    });
    timeLogs.push({ id: `l${index}`, workoutId, blockId: "b", athleteId: rep.athlete, repNumber, mm: 1, ss: 0, cc: 0, splits: [], stroke: "", pending: false, recordedAt: `${date}T09:00:00Z` });
  });
  return { d0: D0, today, athletes, workouts: [...workouts].map(([id, date]) => ({ id, date })), timeLogs, entries, ...more };
}

/** `perWeek` reps per athlete in each of the given weeks. */
function grid(athletes: Athlete[], weeks: number[], perWeek: number, rep: Omit<Rep, "athlete" | "week">): Rep[] {
  return weeks.flatMap((week) => athletes.flatMap((item) => Array.from({ length: perWeek }, () => ({ athlete: item.id, week, ...rep }))));
}

const EVAL1 = [3, 4, 5, 6, 7, 8];
const GOOD = { atual: 2, v3: 1.5 };

test("passa: suficiências e C1–C8 cumpridos no olhar 1", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1));
  assert.equal(report.look, 1);
  assert.deepEqual([report.sufficiency.pairs, report.sufficiency.validWeeks, report.sufficiency.athletes], [240, 6, 8]);
  assert.equal(report.sufficiency.from, E0);
  assert.equal(report.sufficiency.to, addDays(D0, 55));
  assert.ok(report.criteria);
  for (const [key, value] of Object.entries(report.criteria)) assert.ok(value.pass, key);
  assert.equal(report.verdict, "PASSA");
});

test("às cegas antes do olhar: só contagens, nenhuma métrica do v3", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, addDays(LOOK1, -1)));
  assert.equal(report.look, 0);
  assert.equal(report.nextLook, LOOK1);
  assert.equal(report.criteria, null);
  assert.equal(report.verdict, null);
  assert.equal(report.sufficiency.pairs, 240);
  assert.doesNotMatch(JSON.stringify(report), /mape|crps|coverage|alert|dMape|hiPp|meanPp/i);
});

test("rodagem (semanas 1–2) não entra; semana com < 30 pares não é válida", () => {
  const athletes = team(8);
  const reps = [...grid(athletes, [1, 2], 5, GOOD), ...grid(athletes, EVAL1, 5, GOOD)];
  const week8Short = reps.filter((rep) => rep.week !== 8 || ["a0", "a1", "a2"].includes(rep.athlete)); // 15 pares na semana 8
  const report = pilotReport(build(week8Short, athletes, addDays(LOOK1, -1)));
  assert.deepEqual(report.weeks.slice(0, 2).map((week) => [week.pairs, week.valid]), [[40, false], [40, false]]);
  assert.deepEqual([report.weeks[7].pairs, report.weeks[7].valid], [15, false]);
  assert.deepEqual([report.sufficiency.pairs, report.sufficiency.validWeeks], [200, 5]);
  assert.equal(report.weeks[0].timedReps, 40);
});

test("semana com exatamente 30 pares é válida", () => {
  const athletes = team(6);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, addDays(LOOK1, -1)));
  assert.ok(report.weeks.slice(2, 8).every((week) => week.pairs === 30 && week.valid));
});

test("S1, S2 e S3 falham cada uma por si; o olhar 1 fica insuficiente, sem critérios, até ao olhar 2", () => {
  const eight = team(8);
  const s1 = pilotReport(build(grid(eight, EVAL1, 4, GOOD), eight, LOOK1)); // 6 × 32 = 192 pares
  assert.deepEqual([s1.sufficiency.s1, s1.sufficiency.s2, s1.sufficiency.s3], [false, true, true]);
  const s2 = pilotReport(build(grid(eight, [3, 4, 5, 6, 7], 6, GOOD), eight, LOOK1)); // 5 semanas válidas
  assert.deepEqual([s2.sufficiency.s1, s2.sufficiency.s2, s2.sufficiency.s3], [true, false, true]);
  const five = team(5);
  const s3 = pilotReport(build(grid(five, EVAL1, 7, GOOD), five, LOOK1)); // 5 atletas com ≥ 20 pares
  assert.deepEqual([s3.sufficiency.s1, s3.sufficiency.s2, s3.sufficiency.s3], [true, true, false]);
  for (const report of [s1, s2, s3]) {
    assert.equal(report.look, 1);
    assert.equal(report.nextLook, LOOK2);
    assert.equal(report.criteria, null);
    assert.equal(report.verdict, null);
  }
});

test("olhar 2: semanas 3–12; suficiente decide, insuficiente dá INCONCLUSIVO sem critérios", () => {
  const eight = team(8);
  const short = pilotReport(build(grid(eight, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 3, GOOD), eight, LOOK2)); // 24 < 30 pares: semanas inválidas
  assert.equal(short.verdict, "INCONCLUSIVO");
  assert.equal(short.look, 2);
  assert.equal(short.criteria, null);
  const later = pilotReport(build(grid(eight, [3, 4, 5, 9, 10, 11], 5, GOOD), eight, LOOK2));
  assert.equal(later.look, 2);
  assert.equal(later.sufficiency.to, addDays(D0, 83));
  assert.equal(later.verdict, "PASSA");
});

/** Times of the given weeks written at `at` (recordedAt), not on the day they were swum. */
const writtenAt = (input: PilotInput, weeks: number[], at: string): PilotInput => ({
  ...input,
  timeLogs: input.timeLogs.map((log) => (weeks.includes(Number(log.workoutId.slice(1))) ? { ...log, recordedAt: at } : log)),
});
const look = (report: PilotReport) => {
  const { look: number, nextLook, verdict, criteria, sufficiency } = report;
  return [number, nextLook, verdict, criteria, sufficiency.to, sufficiency.pairs, sufficiency.validWeeks, sufficiency.athletes];
};

test("tempos escritos no dia do olhar 1 não entram: olhar 1 insuficiente igual em todas as corridas, com S1–S3; o olhar 2 avalia as semanas 3–12", () => {
  const eight = team(8);
  const reps = grid(eight, EVAL1, 5, GOOD);
  // The owner runs look 1 at 10:00 and at 18:00 the coach writes weeks 7–8: on the eve there were 160 pairs in 4 weeks.
  const late = (today: string) => pilotReport(writtenAt(build(reps, eight, today), [7, 8], `${LOOK1}T18:00:00Z`));
  const look1 = [1, LOOK2, null, null, addDays(D0, 55), 160, 4, 8];
  assert.deepEqual(look(late(LOOK1)), look1);
  assert.deepEqual(look(late(addDays(LOOK1, 2))), look1);
  const look2 = late(LOOK2);
  assert.deepEqual(look(look2).slice(0, 2), [2, null]);
  assert.deepEqual([look2.sufficiency.to, look2.sufficiency.pairs, look2.sufficiency.validWeeks], [addDays(D0, 83), 240, 6]);
  assert.equal(look2.verdict, "PASSA");
});

test("um olhar lê só o que existia no fim da véspera (dia UTC): tempos escritos depois não o mudam", () => {
  const eight = team(8);
  // Week 8 gets 40 more pairs, v3 far worse, written at 23:30 of the eve at UTC−1, already the look day in UTC.
  const reps = [...grid(eight, EVAL1, 5, GOOD), ...grid(eight, [8], 5, { atual: 1, v3: 9 })];
  const input = build(reps, eight, addDays(LOOK1, 10));
  const lateIds = new Set(input.timeLogs.slice(240).map((log) => log.id));
  const at = `${addDays(LOOK1, -1)}T23:30:00-01:00`;
  const report = pilotReport({ ...input, timeLogs: input.timeLogs.map((log) => (lateIds.has(log.id) ? { ...log, recordedAt: at } : log)) });
  assert.deepEqual([report.look, report.sufficiency.pairs, report.verdict], [1, 240, "PASSA"]);
  assert.equal(pilotReport(input).verdict, "NÃO PASSA");
});

test("só a equipa do piloto, só atual@1 e v3@3.0, só desde D0", () => {
  const athletes = team(8);
  const input = build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1);
  const extra = input.entries
    .filter((entry) => entry.model === "v3")
    .flatMap((entry) => [
      { ...entry, id: `${entry.id}x`, model: "estado", modelVersion: "1.0.1" },
      { ...entry, id: `${entry.id}y`, modelVersion: "3.1" },
    ]);
  const outsider = build(grid([athlete("zz")], EVAL1, 30, GOOD), [athlete("zz")], LOOK1);
  const beforeD0 = build(grid(athletes, [0], 5, GOOD), athletes, LOOK1);
  const report = pilotReport({
    ...input,
    entries: [...input.entries, ...extra, ...outsider.entries, ...beforeD0.entries],
    timeLogs: [...input.timeLogs, ...outsider.timeLogs, ...beforeD0.timeLogs],
  });
  assert.equal(report.sufficiency.pairs, 240);
  assert.equal(report.weeks.reduce((sum, week) => sum + week.pairs, 0), 240);
  assert.equal(report.weeks[2].timedReps, 40);
});

test("C1 e C2: ganho pequeno passa C1 mas não C2 (≤ −0,05 pp)", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { atual: 2, v3: 1.97 }), athletes, LOOK1));
  assert.ok(report.criteria!.c1.pass);
  assert.equal(report.criteria!.c2.pass, false);
  assert.equal(report.verdict, "NÃO PASSA");
  const worse = pilotReport(build(grid(athletes, EVAL1, 5, { atual: 1.5, v3: 2 }), athletes, LOOK1));
  assert.equal(worse.criteria!.c1.pass, false);
});

test("C3: v3 melhor em menos de ⌈0,75 × W⌉ semanas não passa", () => {
  const athletes = team(8);
  const reps = [...grid(athletes, [3, 4, 5, 6], 5, { atual: 3, v3: 2 }), ...grid(athletes, [7, 8], 5, { atual: 2, v3: 2.2 })];
  const report = pilotReport(build(reps, athletes, LOOK1));
  assert.deepEqual([report.criteria!.c3.better, report.criteria!.c3.needed, report.criteria!.c3.pass], [4, 5, false]);
  assert.ok(report.criteria!.c2.pass);
  assert.equal(report.verdict, "NÃO PASSA");
});

test("C4: CRPS em falta não cumpre", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, atualSd: null }), athletes, LOOK1));
  assert.deepEqual([report.criteria!.c4.atual, report.criteria!.c4.pass], [null, false]);
  assert.equal(report.verdict, "NÃO PASSA");
});

test("C5: cobertura em falta não cumpre", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, v3Interval: false }), athletes, LOOK1));
  assert.deepEqual([report.criteria!.c5.v3, report.criteria!.c5.pass], [null, false]);
  assert.ok(report.criteria!.c4.pass);
  assert.equal(report.verdict, "NÃO PASSA");
});

test("C6: alerta persistente do v3 (cobertura 100 % contra 80 %) não cumpre", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, v3Inside: true }), athletes, LOOK1));
  assert.deepEqual([report.criteria!.c6.alerts, report.criteria!.c6.pass], [["coverage"], false]);
  assert.ok(report.criteria!.c5.pass);
  assert.equal(report.verdict, "NÃO PASSA");
});

test("C7: subgrupo com ≥ 200 pares pior que +0,10 pp não cumpre; com menos só se relata", () => {
  const free = team(4, { primaryStroke: "free" });
  const back = [4, 5, 6, 7].map((index) => athlete(`a${index}`, { primaryStroke: "back" }));
  const reps = [...grid(free, EVAL1, 9, { atual: 2, v3: 2.2 }), ...grid(back, EVAL1, 4, { atual: 5, v3: 2 })];
  const report = pilotReport(build(reps, [...free, ...back], LOOK1));
  const stroke = (value: string) => report.criteria!.c7.subgroups.find((group) => group.dimension === "estilo" && group.value === value)!;
  assert.deepEqual([stroke("free").pairs, stroke("free").judged], [216, true]);
  assert.deepEqual([stroke("back").pairs, stroke("back").judged], [96, false]);
  assert.equal(report.criteria!.c7.pass, false);
  assert.ok(report.criteria!.c8.pass); // 4 de 8 atletas piores: 50 % cumpre
  assert.ok(report.criteria!.c1.pass && report.criteria!.c2.pass && report.criteria!.c3.pass);
  assert.equal(report.verdict, "NÃO PASSA");
});

test("C7: escalão FPN pela época da rep e sexo; valores em falta ficam fora", () => {
  const athletes = [...team(6, { dateOfBirth: "2012-03-01" }), athlete("a6", { gender: "" }), athlete("a7", { primaryStroke: "" })];
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1));
  const dims = report.criteria!.c7.subgroups.map((group) => `${group.dimension}:${group.value}:${group.pairs}`).sort();
  assert.deepEqual(dims, ["escalão:juvenis_b:180", "estilo:free:210", "sexo:M:210"].sort());
});

test("C8: mais de metade dos atletas com ≥ 20 pares pior que +0,10 pp não cumpre", () => {
  const worse = team(5);
  const better = [5, 6, 7].map((index) => athlete(`a${index}`));
  const reps = [...grid(worse, EVAL1, 4, { atual: 2, v3: 2.2 }), ...grid(better, EVAL1, 9, { atual: 5, v3: 2 })];
  const report = pilotReport(build(reps, [...worse, ...better], LOOK1));
  assert.deepEqual([report.criteria!.c8.athletes, report.criteria!.c8.worse, report.criteria!.c8.pass], [8, 5, false]);
  assert.ok(report.criteria!.c7.pass);
  assert.equal(report.verdict, "NÃO PASSA");
});
