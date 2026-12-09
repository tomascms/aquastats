import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../dates";
import type { Intensity, SetSegment, TimeLog } from "../types";
import type { LedgerEntry } from "./ledger";
import { translate } from "@/i18n";
import { PILOT, PILOT_DOC, pilotHeadline, pilotReport, type PilotInput, type PilotReport } from "./pilot-report";

// The rede@1.0 series alone. D0 is a Monday; E0 = D0 + 14; looks on E0 + 44 and E0 + 72.
const D0 = "2027-01-04";
const E0 = addDays(D0, 14);
const LOOK1 = addDays(E0, 44);
const LOOK2 = addDays(E0, 72);
const ACTUAL = 60;

type Athlete = PilotInput["athletes"][number];
type Rep = { athlete: string; week: number; err: number; camada?: "rede" | "base"; inside?: boolean; sd?: number | null; interval?: boolean };

const athlete = (id: string, extra: Partial<Athlete> = {}): Athlete => ({ id, gender: "M", primaryStroke: "free", ...extra });
const team = (count: number, extra: Partial<Athlete> = {}) => Array.from({ length: count }, (_, index) => athlete(`a${index}`, extra));

/** One rep: a time of 60 s, the prediction error in %, the prediction recorded before. */
function build(reps: Rep[], athletes: Athlete[], today: string, more: Partial<PilotInput> = {}, zoneOf: (repNumber: number) => Intensity = () => "A2"): PilotInput {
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
    // Signs alternate so no bias alert comes from the fixture itself.
    const mean = ACTUAL * (1 + ((index % 2 ? -1 : 1) * rep.err) / 100);
    const inside = rep.inside ?? index % 5 !== 0;
    entries.push({
      id: `e${index}`,
      athleteId: rep.athlete,
      workoutId,
      blockId: "b",
      repNumber,
      targetDate: date,
      model: "rede",
      modelVersion: "1.0",
      role: "champion",
      horizon: "day",
      meanS: mean,
      loS: rep.interval === false ? null : inside ? mean - 2 : ACTUAL + 1,
      hiS: rep.interval === false ? null : inside ? mean + 2 : ACTUAL + 2,
      nominal: 0.8,
      sdS: rep.sd === undefined ? 1 : rep.sd,
      confidence: null,
      details: { camada: rep.camada ?? "rede" },
      predictedAt: `${date}T08:00:00Z`,
    });
    timeLogs.push({ id: `l${index}`, workoutId, blockId: "b", athleteId: rep.athlete, repNumber, mm: 1, ss: 0, cc: 0, splits: [], stroke: "", pending: false, recordedAt: `${date}T09:00:00Z` });
  });
  // One block per workout; its rep `n` (1-based, rounds = 1) has the zone `zoneOf(n)`, as the planned detail of the segment.
  const blocks = (reps: number) => [{ id: "b", noSendOff: false, segments: [segment(Array.from({ length: reps }, (_, index) => zoneOf(index + 1)))] }];
  const maxRep = Math.max(1, ...counters.values());
  return { d0: D0, today, athletes, workouts: [...workouts].map(([id, date]) => ({ id, date, blocks: blocks(maxRep) })), timeLogs, entries, ...more };
}

const segment = (zones: Intensity[]): SetSegment => ({
  reps: zones.length,
  distanceM: 100,
  intensity: zones[0],
  sendOffSeconds: 90,
  fromBlock: false,
  gear: [],
  details: zones.map((intensity) => ({ intensity, sendOffSeconds: 90, fromBlock: false, gear: [] })),
  splitMarks: [],
});

/** `perWeek` reps per athlete in each of the given weeks. */
function grid(athletes: Athlete[], weeks: number[], perWeek: number, rep: Omit<Rep, "athlete" | "week">): Rep[] {
  return weeks.flatMap((week) => athletes.flatMap((item) => Array.from({ length: perWeek }, () => ({ athlete: item.id, week, ...rep }))));
}

const EVAL1 = [3, 4, 5, 6, 7, 8];
const GOOD = { err: 2 };

test("olhar 1 com suficiências cumpridas: contagens e medidas da série única", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1));
  assert.equal(report.look, 1);
  assert.deepEqual([report.sufficiency.reps, report.sufficiency.validWeeks, report.sufficiency.athletes], [240, 6, 8]);
  assert.equal(report.sufficiency.from, E0);
  assert.equal(report.sufficiency.to, addDays(D0, 55));
  assert.ok(report.measures);
  assert.equal(report.measures.total.n, 240);
  assert.ok(Math.abs(report.measures.total.mapePct - 2) < 1e-9);
  assert.equal(report.verdict, "PASSA");
  assert.deepEqual(report.measures.criteria.map((item) => [item.id, item.met]), [["D1", true], ["D2", true], ["D3", true], ["D4", true], ["D5", true]]);
});

test("só as previsões da rede (camada) entram na segunda medida; o total tem todas", () => {
  const athletes = team(8);
  const reps = [...grid(athletes, EVAL1, 4, { err: 2 }), ...grid(athletes, EVAL1, 1, { err: 5, camada: "base" })];
  const report = pilotReport(build(reps, athletes, LOOK1));
  assert.deepEqual([report.measures!.total.n, report.measures!.camadaRede.n], [240, 192]);
  assert.ok(Math.abs(report.measures!.camadaRede.mapePct - 2) < 1e-9);
  assert.ok(Math.abs(report.measures!.total.mapePct - (192 * 2 + 48 * 5) / 240) < 1e-9);
});

test("às cegas antes do olhar: só contagens, nenhuma métrica", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, addDays(LOOK1, -1)));
  assert.equal(report.look, 0);
  assert.equal(report.nextLook, LOOK1);
  assert.equal(report.measures, null);
  assert.equal(report.verdict, null);
  assert.equal(report.sufficiency.reps, 240);
  assert.doesNotMatch(JSON.stringify(report), /mape|crps|coverage|alert/i);
});

test("rodagem (semanas 1–2) não entra; semana com < 30 reps não é válida", () => {
  const athletes = team(8);
  const reps = [...grid(athletes, [1, 2], 5, GOOD), ...grid(athletes, EVAL1, 5, GOOD)];
  const week8Short = reps.filter((rep) => rep.week !== 8 || ["a0", "a1", "a2"].includes(rep.athlete)); // 15 reps na semana 8
  const report = pilotReport(build(week8Short, athletes, addDays(LOOK1, -1)));
  assert.deepEqual(report.weeks.slice(0, 2).map((week) => [week.reps, week.valid]), [[40, false], [40, false]]);
  assert.deepEqual([report.weeks[7].reps, report.weeks[7].valid], [15, false]);
  assert.deepEqual([report.sufficiency.reps, report.sufficiency.validWeeks], [200, 5]);
  assert.equal(report.weeks[0].timedReps, 40);
});

test("previsões gravadas por semana, da camada rede e da base, já às cegas (uma camada morta vê-se na semana 1)", () => {
  const athletes = team(4);
  const reps = [...grid(athletes, [1], 3, { err: 2, camada: "base" }), ...grid(athletes, [3], 2, { err: 2 }), ...grid(athletes, [3], 1, { err: 2, camada: "base" })];
  const input = build(reps, athletes, addDays(LOOK1, -1));
  // Week 3's times are not in yet: the counts are of the ledger's predictions, not of the reps reconciled.
  const report = pilotReport({ ...input, timeLogs: input.timeLogs.filter((log) => log.workoutId !== "w3") });
  assert.deepEqual(report.weeks.map((week) => [week.week, week.rede, week.base]).slice(0, 3), [[1, 0, 12], [2, 0, 0], [3, 8, 4]]);
  assert.equal(report.weeks[2].reps, 0);
  assert.equal(report.measures, null);
});

test("semana com exatamente 30 reps é válida", () => {
  const athletes = team(6);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, addDays(LOOK1, -1)));
  assert.ok(report.weeks.slice(2, 8).every((week) => week.reps === 30 && week.valid));
});

test("S1, S2 e S3 falham cada uma por si; o olhar 1 fica insuficiente, sem medidas, até ao olhar 2", () => {
  const eight = team(8);
  const s1 = pilotReport(build(grid(eight, EVAL1, 4, GOOD), eight, LOOK1)); // 6 × 32 = 192 reps
  assert.deepEqual([s1.sufficiency.s1, s1.sufficiency.s2, s1.sufficiency.s3], [false, true, true]);
  const s2 = pilotReport(build(grid(eight, [3, 4, 5, 6, 7], 6, GOOD), eight, LOOK1)); // 5 semanas válidas
  assert.deepEqual([s2.sufficiency.s1, s2.sufficiency.s2, s2.sufficiency.s3], [true, false, true]);
  const five = team(5);
  const s3 = pilotReport(build(grid(five, EVAL1, 7, GOOD), five, LOOK1)); // 5 atletas com ≥ 20 reps
  assert.deepEqual([s3.sufficiency.s1, s3.sufficiency.s2, s3.sufficiency.s3], [true, true, false]);
  for (const report of [s1, s2, s3]) {
    assert.equal(report.look, 1);
    assert.equal(report.nextLook, LOOK2);
    assert.equal(report.measures, null);
    assert.equal(report.verdict, null);
  }
});

test("olhar 2: semanas 3–12; suficiente dá medidas, insuficiente dá INCONCLUSIVO sem medidas", () => {
  const eight = team(8);
  const short = pilotReport(build(grid(eight, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 3, GOOD), eight, LOOK2)); // 24 < 30 reps: semanas inválidas
  assert.equal(short.verdict, "INCONCLUSIVO");
  assert.equal(short.look, 2);
  assert.equal(short.measures, null);
  const later = pilotReport(build(grid(eight, [3, 4, 5, 9, 10, 11], 5, GOOD), eight, LOOK2));
  assert.equal(later.look, 2);
  assert.equal(later.sufficiency.to, addDays(D0, 83));
  assert.ok(later.measures);
  assert.equal(later.verdict, "PASSA");
});

/** Times of the given weeks written at `at` (recordedAt), not on the day they were swum. */
const writtenAt = (input: PilotInput, weeks: number[], at: string): PilotInput => ({
  ...input,
  timeLogs: input.timeLogs.map((log) => (weeks.includes(Number(log.workoutId.slice(1))) ? { ...log, recordedAt: at } : log)),
});
const look = (report: PilotReport) => {
  const { look: number, nextLook, verdict, measures, sufficiency } = report;
  return [number, nextLook, verdict, measures, sufficiency.to, sufficiency.reps, sufficiency.validWeeks, sufficiency.athletes];
};

test("tempos escritos no dia do olhar 1 não entram: olhar 1 insuficiente igual em todas as corridas; o olhar 2 avalia as semanas 3–12", () => {
  const eight = team(8);
  const reps = grid(eight, EVAL1, 5, GOOD);
  // The owner runs look 1 at 10:00 and at 18:00 the coach writes weeks 7–8: on the eve there were 160 reps in 4 weeks.
  const late = (today: string) => pilotReport(writtenAt(build(reps, eight, today), [7, 8], `${LOOK1}T18:00:00Z`));
  const look1 = [1, LOOK2, null, null, addDays(D0, 55), 160, 4, 8];
  assert.deepEqual(look(late(LOOK1)), look1);
  assert.deepEqual(look(late(addDays(LOOK1, 2))), look1);
  const look2 = late(LOOK2);
  assert.deepEqual(look(look2).slice(0, 2), [2, null]);
  assert.deepEqual([look2.sufficiency.to, look2.sufficiency.reps, look2.sufficiency.validWeeks], [addDays(D0, 83), 240, 6]);
  assert.ok(look2.measures);
});

test("um olhar lê só o que existia no fim da véspera (dia UTC): tempos escritos depois não o mudam", () => {
  const eight = team(8);
  // Week 8 gets 40 more reps, far worse, written at 23:30 of the eve at UTC−1, already the look day in UTC.
  const reps = [...grid(eight, EVAL1, 5, GOOD), ...grid(eight, [8], 5, { err: 9 })];
  const input = build(reps, eight, addDays(LOOK1, 10));
  const lateIds = new Set(input.timeLogs.slice(240).map((log) => log.id));
  const at = `${addDays(LOOK1, -1)}T23:30:00-01:00`;
  const report = pilotReport({ ...input, timeLogs: input.timeLogs.map((log) => (lateIds.has(log.id) ? { ...log, recordedAt: at } : log)) });
  assert.deepEqual([report.look, report.sufficiency.reps], [1, 240]);
  assert.ok(Math.abs(report.measures!.total.mapePct - 2) < 1e-9);
  assert.equal(pilotReport(input).sufficiency.reps, 280);
});

test("só a equipa do piloto, só rede@1.0, só desde D0", () => {
  const athletes = team(8);
  const input = build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1);
  const extra = input.entries.flatMap((entry) => [
    { ...entry, id: `${entry.id}x`, model: "atual", modelVersion: "1" },
    { ...entry, id: `${entry.id}y`, modelVersion: "1.1" },
  ]);
  const outsider = build(grid([athlete("zz")], EVAL1, 30, GOOD), [athlete("zz")], LOOK1);
  const beforeD0 = build(grid(athletes, [0], 5, GOOD), athletes, LOOK1);
  const report = pilotReport({
    ...input,
    entries: [...input.entries, ...extra, ...outsider.entries, ...beforeD0.entries],
    timeLogs: [...input.timeLogs, ...outsider.timeLogs, ...beforeD0.timeLogs],
  });
  assert.equal(report.sufficiency.reps, 240);
  assert.equal(report.weeks.reduce((sum, week) => sum + week.reps, 0), 240);
  assert.equal(report.weeks[2].timedReps, 40);
});

test("CRPS e cobertura em falta ficam null", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, sd: null, interval: false }), athletes, LOOK1));
  assert.deepEqual([report.measures!.total.crpsPct, report.measures!.total.coverage], [null, null]);
});

test("alerta persistente (cobertura 100 % contra 80 %)", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, inside: true }), athletes, LOOK1));
  assert.deepEqual(report.measures!.alerts, ["coverage"]);
});

test("subgrupos: ≥ 200 reps são julgados, com menos só relatados; erro médio do subgrupo", () => {
  const free = team(4, { primaryStroke: "free" });
  const back = [4, 5, 6, 7].map((index) => athlete(`a${index}`, { primaryStroke: "back" }));
  const reps = [...grid(free, EVAL1, 9, { err: 2 }), ...grid(back, EVAL1, 4, { err: 5 })];
  const report = pilotReport(build(reps, [...free, ...back], LOOK1));
  const stroke = (value: string) => report.measures!.subgroups.find((group) => group.dimension === "estilo" && group.value === value)!;
  assert.deepEqual([stroke("free").reps, stroke("free").judged], [216, true]);
  assert.deepEqual([stroke("back").reps, stroke("back").judged], [96, false]);
  assert.ok(Math.abs(stroke("back").mapePct - 5) < 1e-9);
});

test("escalão FPN pela época da rep e sexo; valores em falta ficam fora", () => {
  const athletes = [...team(6, { dateOfBirth: "2012-03-01" }), athlete("a6", { gender: "" }), athlete("a7", { primaryStroke: "" })];
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1));
  const dims = report.measures!.subgroups.map((group) => `${group.dimension}:${group.value}:${group.reps}`).sort();
  assert.deepEqual(dims, ["escalão:juvenis_b:180", "estilo:free:210", "sexo:M:210"].sort());
});

/** The criteria of docs/ml/piloto-rede-pre-registo.md by id. */
const met = (report: PilotReport) => Object.fromEntries(report.measures!.criteria.map((item) => [item.id, item.met]));
/** The same fixture with every prediction shifted by `shift` (fraction of the 60 s time). */
const shifted = (input: PilotInput, shift: number | ((entry: LedgerEntry) => number)): PilotInput => ({
  ...input,
  entries: input.entries.map((entry) => {
    const by = 60 * (typeof shift === "number" ? shift : shift(entry));
    return { ...entry, meanS: entry.meanS + by, loS: entry.loS! + by, hiS: entry.hiS! + by };
  }),
});

test("NÃO PASSA por D1: erro do horizonte dia acima do limite, e só D1 falha", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { err: PILOT.maxMapePct + 1 }), athletes, LOOK1));
  assert.equal(report.verdict, "NÃO PASSA");
  assert.equal(met(report).D1, false);
});

test("NÃO PASSA por D2 e D3: cobertura de 100 % está fora da banda de 80 % ± 12 pp; sem intervalo também não cumpre", () => {
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, inside: true }), athletes, LOOK1));
  assert.equal(report.verdict, "NÃO PASSA");
  assert.deepEqual([met(report).D1, met(report).D2, met(report).D3], [true, false, false]);
  const none = pilotReport(build(grid(athletes, EVAL1, 5, { ...GOOD, sd: null, interval: false }), athletes, LOOK1));
  assert.equal(met(none).D2, false);
});

test("NÃO PASSA por D4: mais de metade dos atletas com |viés| acima do limite", () => {
  const athletes = team(8);
  const report = pilotReport(shifted(build(grid(athletes, EVAL1, 5, { err: 0.5 }), athletes, LOOK1), (PILOT.athleteBiasPct + 0.5) / 100));
  assert.equal(met(report).D4, false);
  assert.equal(report.verdict, "NÃO PASSA");
  const fine = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1));
  assert.equal(met(fine).D4, true);
});

test("NÃO PASSA por D5: viés de uma zona de intensidade com ≥ 200 reps (a média dos blocos esconde-o); com menos só se relata", () => {
  const athletes = team(8);
  const lean = (shift: number, from: number) => (entry: LedgerEntry) => (entry.repNumber > from ? shift : 0);
  // 480 reps: reps 1–5 in A1 without bias, reps 6–10 in P100 leaning +1.5 % (> 1 %). All together the bias is 0.75 %.
  const zones = (n: number): Intensity => (n <= 5 ? "A1" : "P100");
  const input = shifted(build(grid(athletes, EVAL1, 10, { err: 0.5 }), athletes, LOOK1, {}, zones), lean((PILOT.seriesBiasPct + 0.5) / 100, 5));
  const report = pilotReport(input);
  assert.equal(met(report).D5, false);
  assert.equal(report.verdict, "NÃO PASSA");
  assert.deepEqual(report.measures!.series.map((group) => [group.zone, group.reps, group.judged]), [["A1", 240, true], ["P100", 240, true]]);
  assert.ok(report.measures!.series[1].biasPct > PILOT.seriesBiasPct && Math.abs(report.measures!.series[0].biasPct) <= PILOT.seriesBiasPct);
  // two zones of 96 and 144 reps, all leaning: reported, not judged
  const small = shifted(build(grid(athletes, EVAL1, 5, { err: 0.5 }), athletes, LOOK1, {}, (n) => (n <= 2 ? "A1" : "P100")), lean((PILOT.seriesBiasPct + 0.5) / 100, 0));
  const split = pilotReport(small);
  assert.deepEqual(split.measures!.series.map((group) => [group.zone, group.reps, group.judged]), [["A1", 96, false], ["P100", 144, false]]);
  assert.equal(met(split).D5, true);
});

test("o relatório cita o documento do pré-registo e os ids dos critérios", () => {
  assert.equal(PILOT_DOC.path, "docs/ml/piloto-rede-pre-registo.md");
  const athletes = team(8);
  const report = pilotReport(build(grid(athletes, EVAL1, 5, GOOD), athletes, LOOK1));
  assert.deepEqual(report.measures!.criteria.map((item) => item.id), PILOT_DOC.criteria);
});

test("cabeçalho: contagens às cegas, olhar insuficiente, um veredicto por estado, em PT e em EN", () => {
  const t = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) => translate("pt", key, vars);
  const en = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) => translate("en", key, vars);
  const eight = team(8);
  const blind = pilotReport(build(grid(eight, EVAL1, 5, GOOD), eight, addDays(LOOK1, -1)));
  assert.equal(pilotHeadline(blind, t), `Às cegas: só contagens até ao olhar de ${LOOK1}.`);
  const short = pilotReport(build(grid(eight, EVAL1, 4, GOOD), eight, LOOK1));
  assert.equal(pilotHeadline(short, t), `Olhar 1: insuficiente. Às cegas: só contagens até ao olhar de ${LOOK2}.`);
  const passes = pilotReport(build(grid(eight, EVAL1, 5, GOOD), eight, LOOK1));
  assert.equal(pilotHeadline(passes, t), "Olhar 1: PASSA");
  assert.equal(pilotHeadline(passes, en), "Look 1: PASSES");
  const fails = pilotReport(build(grid(eight, EVAL1, 5, { err: 5 }), eight, LOOK1));
  assert.equal(pilotHeadline(fails, t), "Olhar 1: NÃO PASSA");
  assert.equal(pilotHeadline(fails, en), "Look 1: DOES NOT PASS");
  const inconclusive = pilotReport(build(grid(eight, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 3, GOOD), eight, LOOK2));
  assert.equal(pilotHeadline(inconclusive, t), "Olhar 2: INCONCLUSIVO");
  assert.equal(pilotHeadline(inconclusive, en), "Look 2: INCONCLUSIVE");
});
