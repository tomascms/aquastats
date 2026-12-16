import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays } from "./dates";
import { annotateTrainingReps, isPlausibleRep } from "./training-context";
import { adjacentWorkouts, buildDashboard, sessionId, type DashboardInput } from "./training-dashboard";
import type { ScreenPrediction } from "./ml/rede/screen";
import { habitualLevel } from "./habitual";
import type { Athlete, AttendanceSession, AttendanceStatus, Intensity, Shift, TimeLog, WellnessEntry, Workout } from "./types";

const FROM = "2026-11-01";
const TO = "2026-11-30";

const athlete = (id: string, wellness: WellnessEntry[] = []): Athlete => ({ id, name: id, isPlaceholder: false, primaryStroke: "", teamId: "t", wellness });
const workout = (id: string, date: string, shift: Shift = "morning", over: Partial<Workout> = {}, reps = 4, distanceM = 100, intensity: Intensity = "A3"): Workout => ({
  id,
  title: id,
  date,
  shift,
  course: "lcm",
  athleteIds: ["a"],
  blocks: [
    {
      id: "m",
      type: "main",
      rounds: 1,
      noSendOff: false,
      betweenRounds: null,
      segments: [{ reps, distanceM, intensity, sendOffSeconds: 90, fromBlock: false, gear: [], details: [], splitMarks: [] }],
    },
  ],
  ...over,
});
const log = (workoutId: string, repNumber: number, timeS: number, athleteId = "a"): TimeLog => ({
  id: `${workoutId}-${athleteId}-${repNumber}`,
  workoutId,
  blockId: "m",
  athleteId,
  repNumber,
  mm: Math.floor(timeS / 60),
  ss: Math.floor(timeS % 60),
  cc: Math.round((timeS % 1) * 100),
  splits: [],
  stroke: "free",
  pending: false,
  recordedAt: "",
});
describe("precisão do tempo nas reps", () => {
  it("\"31\" em segundos inteiros é o intervalo [31, 32): ponto médio 31,5; sem precisão é exato", () => {
    const w = workout("w1", "2026-11-02", "morning", {}, 2, 50);
    const [whole, exact] = annotateTrainingReps([w], [{ ...log("w1", 1, 31), precisionCs: 100 }, log("w1", 2, 31)], "a");
    assert.equal(whole.timeS, 31.5);
    assert.equal(whole.lowS, 31);
    assert.equal(whole.precisionS, 1);
    assert.equal(exact.timeS, 31);
    assert.equal(exact.lowS, 31);
    assert.equal(exact.precisionS, 0);
  });
});

const mark = (w: Workout, status: AttendanceStatus = "present", athleteId = "a"): AttendanceSession => ({
  id: `att-${w.id}`,
  workoutId: w.id,
  date: w.date,
  groupName: "",
  marks: [{ athleteId, status, volumeM: 0 }],
  createdAt: "",
});
const input = (over: Partial<DashboardInput>): DashboardInput => ({
  athletes: [athlete("a")],
  workouts: [],
  timeLogs: [],
  attendance: [],
  from: FROM,
  to: TO,
  group: "",
  historyLoaded: true,
  ...over,
});

describe("painéis: sessões", () => {
  it("o ginásio conta uma vez por dia: antes → no primeiro treino, senão no último", () => {
    const morning = workout("wm", "2026-11-10", "morning");
    const afternoon = workout("wt", "2026-11-10", "afternoon");
    const at = (gymWhen: WellnessEntry["gymWhen"]) =>
      buildDashboard(
        input({
          athletes: [athlete("a", [{ date: "2026-11-10", sleepHours: 8, gym: "strength", gymWhen }])],
          workouts: [afternoon, morning],
          attendance: [mark(morning), mark(afternoon)],
        }),
      );
    const before = at("before");
    assert.deepEqual(before.workouts.map((w) => w.id), ["wm", "wt"]);
    assert.equal(before.sessions.get(sessionId("a", "wm"))!.cost!.gymMl, 150);
    assert.equal(before.sessions.get(sessionId("a", "wt"))!.cost!.gymMl, 0);
    const unknown = at(null);
    assert.equal(unknown.sessions.get(sessionId("a", "wm"))!.cost!.gymMl, 0);
    assert.equal(unknown.sessions.get(sessionId("a", "wt"))!.cost!.gymMl, 150);
    assert.equal(before.sessions.get(sessionId("a", "wm"))!.sleep, 8);
  });

  it("atleta sem histórico: custo pelas zonas, reps sem estado, nunca NaN", () => {
    const w = workout("w1", "2026-11-10");
    const session = buildDashboard(input({ workouts: [w], timeLogs: [1, 2, 3, 4].map((k) => log("w1", k, 80 + k / 10)) })).sessions.get(sessionId("a", "w1"))!;
    assert.ok(session.present);
    assert.ok(session.cost!.source === "times" || session.cost!.source === "plan");
    assert.equal(session.sets.length, 1);
    assert.equal(session.sets[0].cells.length, 4);
    assert.ok(session.sets[0].cells.every((cell) => cell.pct === null && cell.state === null));
    assert.equal(session.slowPct, null);
    const numbers = [session.metres, session.cost!.ml, session.cost!.extraMl, session.cost!.metres, ...Object.values(session.cost!.byGroup)];
    assert.ok(numbers.every(Number.isFinite));
  });

  it("hoje vs a última vez junta a mesma repetição (R3 com R3), mesmo com uma rep sem tempo", () => {
    const before = workout("p1", "2026-11-05");
    const today = workout("w2", "2026-11-10");
    const timeLogs = [...[4, 3, 2, 1].map((k) => log("p1", k, 80 + k)), ...[1, 3, 4].map((k) => log("w2", k, 70 + k))];
    const d = buildDashboard(input({ workouts: [before, today], timeLogs, attendance: [mark(before), mark(today)] }));
    assert.deepEqual(d.sessions.get(sessionId("a", "w2"))!.sets[0].last!.pairs.map(({ rep, before, today }) => ({ rep, before, today })), [
      { rep: 1, before: 81, today: 71 },
      { rep: 3, before: 83, today: 73 },
      { rep: 4, before: 84, today: 74 },
    ]);
  });

  it("uma rep mais lenta do que a saída fica marcada como saída atrasada", () => {
    const w = workout("w1", "2026-11-10");
    const session = buildDashboard(input({ workouts: [w], timeLogs: [log("w1", 1, 80), log("w1", 2, 95)] })).sessions.get(sessionId("a", "w1"))!;
    assert.deepEqual(session.sets[0].cells.map((cell) => cell.late), [false, true]);
  });

  it("funciona com um só atleta (conta do nadador)", () => {
    const d = buildDashboard(input({ workouts: [workout("w1", "2026-11-10")], timeLogs: [log("w1", 1, 80)] }));
    assert.equal(d.athletes.length, 1);
    assert.equal(d.workouts.length, 1);
  });

  it("presença: sem marcação, presente se tiver tempos; com marcação, segue a marcação", () => {
    const w = workout("w1", "2026-11-10");
    const present = (over: Partial<DashboardInput>) => buildDashboard(input({ workouts: [w], ...over })).sessions.get(sessionId("a", "w1"))!;
    assert.equal(present({}).present, false);
    assert.equal(present({}).cost, null);
    assert.equal(present({ timeLogs: [log("w1", 1, 80)] }).present, true);
    assert.equal(present({ timeLogs: [log("w1", 1, 80)], attendance: [mark(w, "absent")] }).present, false);
    assert.equal(present({ attendance: [mark(w, "present")] }).present, true);
  });
});

describe("painéis: histórico, faixa do custo e navegação", () => {
  it("sem o histórico todo carregado fica a carregar e sem sinais, mesmo com 6 semanas já na mão", () => {
    // The usual reads every earlier rep and the cost band the 20 workouts before: the 6-week snapshot is not enough.
    const workouts = [workout("w1", FROM)];
    const loading = buildDashboard(input({ workouts, historyLoaded: false }));
    assert.equal(loading.loading, true);
    assert.equal(loading.flags.size, 0);
    assert.equal(buildDashboard(input({ workouts, historyLoaded: true })).loading, false);
    assert.equal(buildDashboard(input({ workouts: [workout("old", addDays(FROM, -42)), ...workouts], historyLoaded: false })).loading, true);
  });

  it("só há normal com valores que cheguem e com treinos no período", () => {
    const w = workout("w", TO);
    const nights = [0, 1, 2, 3, 4].map((i) => ({ date: addDays(TO, -i), sleepHours: 8, gym: null }));
    const judged = (wellness: WellnessEntry[], trained: boolean) =>
      buildDashboard(input({ athletes: [athlete("a", wellness)], workouts: [w], attendance: [mark(w, trained ? "present" : "absent")] })).judged.get("a");
    assert.deepEqual(judged([], true), []);
    assert.deepEqual(judged(nights, false), []);
    assert.deepEqual(judged(nights, true), ["sleep"]);
  });

  it("um valor de antes do período não aparece como fora do normal agora (sono de maio em novembro)", () => {
    const nights = (start: string, last: number): WellnessEntry[] => [
      ...Array.from({ length: 8 }, (_, k) => ({ date: addDays(start, k), sleepHours: 8, gym: null })),
      { date: addDays(start, 8), sleepHours: last, gym: null },
    ];
    const flagged = (wellness: WellnessEntry[]) => buildDashboard(input({ athletes: [athlete("a", wellness)] })).flags.get("a")!.map((flag) => flag.metric);
    assert.deepEqual(flagged(nights("2026-11-05", 4)), ["sleep"]);
    assert.deepEqual(flagged(nights("2026-05-01", 4)), []);
  });

  it("o costume do custo é o intervalo 25–75 % dos 20 treinos presentes antes do período", () => {
    // Workout k: k × 100 m SUAVE (level C) → k × 64 m-L.
    const before = Array.from({ length: 20 }, (_, k) => workout(`p${k}`, addDays(FROM, -20 + k), "morning", {}, 1, (k + 1) * 100, "SUAVE"));
    const band = (list: Workout[]) => buildDashboard(input({ workouts: list, attendance: list.map((w) => mark(w)) })).costBand.get("a");
    const iqr = band(before)!;
    assert.ok(Math.abs(iqr.lo - 64 * 5.75) < 1e-9, `${iqr.lo}`);
    assert.ok(Math.abs(iqr.hi - 64 * 15.25) < 1e-9, `${iqr.hi}`);
    assert.equal(band(before.slice(0, 3)), null);
  });

  it("as faltas não encurtam o costume do custo: conta 20 treinos presentes", () => {
    // 20 present workouts (k × 100 m SUAVE), then 5 missed right before the period.
    const list = Array.from({ length: 25 }, (_, k) => workout(`p${k}`, addDays(FROM, -25 + k), "morning", {}, 1, (k + 1) * 100, "SUAVE"));
    const iqr = buildDashboard(input({ workouts: list, attendance: list.map((w, k) => mark(w, k >= 20 ? "absent" : "present")) })).costBand.get("a")!;
    assert.ok(Math.abs(iqr.lo - 64 * 5.75) < 1e-9, `${iqr.lo}`);
    assert.ok(Math.abs(iqr.hi - 64 * 15.25) < 1e-9, `${iqr.hi}`);
  });

  it("anos de histórico não bloqueiam o painel: o modelo lê só as 6 semanas antes da janela", () => {
    // ~3 years, 6 workouts a week, 10 × 100: the per-date refit over all of it took seconds per athlete.
    const days = Array.from({ length: 1100 }, (_, k) => addDays(FROM, k - 1099)).filter((_, k) => k % 7 !== 6);
    const workouts = days.map((date, k) => workout(`h${k}`, date, "morning", {}, 10));
    const timeLogs = workouts.flatMap((w, k) => Array.from({ length: 10 }, (_, r) => log(w.id, r + 1, 70 + ((k * 7 + r * 3) % 11) * 0.2)));
    const start = performance.now();
    const d = buildDashboard(input({ workouts, timeLogs, attendance: workouts.map((w) => mark(w)) }));
    const ms = performance.now() - start;
    assert.ok(ms < 1500, `${Math.round(ms)} ms`);
    const cells = d.sessions.get(sessionId("a", workouts.at(-1)!.id))!.sets[0].cells;
    assert.ok(cells.every((cell) => cell.state != null));
  });

  it("uma série nadada raramente guarda o habitual (última vez meses antes da janela)", () => {
    // 6 × 50 MAX five months ago, then 35 workouts of 4 × 100 A3 (the window starts 20 of them before FROM).
    const old = workout("r1", addDays(FROM, -150), "morning", {}, 6, 50, "MAX");
    const common = Array.from({ length: 35 }, (_, k) => workout(`c${k}`, addDays(FROM, -105 + k * 3)));
    const again = workout("r2", addDays(FROM, 5), "morning", {}, 6, 50, "MAX");
    const workouts = [old, ...common, again];
    const timeLogs = workouts.flatMap((w) => Array.from({ length: w.blocks[0].segments[0].reps }, (_, r) => log(w.id, r + 1, w.id.startsWith("r") ? 28 + r * 0.1 : 70 + r * 0.2)));
    const d = buildDashboard(input({ workouts, timeLogs, attendance: workouts.map((w) => mark(w)) }));
    const cells = d.sessions.get(sessionId("a", "r2"))!.sets[0].cells;
    assert.equal(cells.length, 6);
    assert.ok(cells.every((cell) => cell.state != null));
  });

  it("um teste nadado de 5 em 5 meses guarda o habitual (todas as vezes anteriores contam)", () => {
    const tests = [-300, -150].map((days, k) => workout(`t${k}`, addDays(FROM, days), "morning", {}, 1, 200, "MAX"));
    const common = Array.from({ length: 35 }, (_, k) => workout(`c${k}`, addDays(FROM, -105 + k * 3)));
    const again = workout("t2", addDays(FROM, 5), "morning", {}, 1, 200, "MAX");
    const workouts = [...tests, ...common, again];
    const timeLogs = workouts.flatMap((w) => Array.from({ length: w.blocks[0].segments[0].reps }, (_, r) => log(w.id, r + 1, w.id.startsWith("t") ? 125 : 70 + r * 0.2)));
    const d = buildDashboard(input({ workouts, timeLogs, attendance: workouts.map((w) => mark(w)) }));
    assert.notEqual(d.sessions.get(sessionId("a", "t2"))!.sets[0].state, null);
  });

  it("o habitual de cada rep é o nível habitual do atleta (habitualLevel)", () => {
    const workouts = Array.from({ length: 12 }, (_, k) => workout(`p${k}`, addDays(FROM, -30 + k * 4)));
    const timeLogs = workouts.flatMap((w, k) => [1, 2, 3, 4].map((r) => log(w.id, r, 70 + ((k * 5 + r * 3) % 7) * 0.3)));
    const d = buildDashboard(input({ workouts, timeLogs, attendance: workouts.map((w) => mark(w)) }));
    const reps = annotateTrainingReps(workouts, timeLogs, "a", [], "").filter(isPlausibleRep);
    const byId = new Map(reps.map((rep) => [rep.log.id, rep]));
    const cells = workouts.filter((w) => w.date >= FROM).flatMap((w) => d.sessions.get(sessionId("a", w.id))!.sets.flatMap((set) => set.cells));
    assert.ok(cells.some((cell) => cell.pct != null));
    for (const cell of cells) {
      const rep = byId.get(cell.logId)!;
      const level = habitualLevel(reps, rep);
      assert.equal(cell.pct, level ? (rep.timeS / level.levelS - 1) * 100 : null);
    }
  });

  it("uma série nadada pela primeira vez não tem estado (não é 'dentro do habitual')", () => {
    const w = workout("f1", addDays(FROM, 5), "morning", {}, 6, 50, "MAX");
    const d = buildDashboard(input({ workouts: [w], timeLogs: Array.from({ length: 6 }, (_, r) => log(w.id, r + 1, 28 + r * 0.1)), attendance: [mark(w)] }));
    assert.equal(d.sessions.get(sessionId("a", "f1"))!.sets[0].state, null);
  });

  it("anterior e seguinte saltam treinos de outro grupo", () => {
    const a1 = workout("a1", "2026-11-01", "morning", { groups: ["A"] });
    const b1 = workout("b1", "2026-11-02", "morning", { groups: ["B"] });
    const a2 = workout("a2", "2026-11-03", "morning", { groups: ["A", "B"] });
    const a3 = workout("a3", "2026-11-04", "morning", { groups: ["A"] });
    const none = workout("n1", "2026-11-05");
    const none2 = workout("n2", "2026-11-06");
    const list = [none2, a3, b1, a1, none, a2];
    assert.deepEqual(adjacentWorkouts(list, a3), { prev: a2, next: null });
    assert.deepEqual(adjacentWorkouts(list, b1), { prev: null, next: a2 });
    assert.deepEqual(adjacentWorkouts(list, a1), { prev: null, next: a2 });
    assert.deepEqual(adjacentWorkouts(list, none2), { prev: none, next: null });
  });
});

describe("comparação com o intervalo na célula", () => {
  const setup = (patch: Partial<TimeLog>) => {
    const prior = Array.from({ length: 6 }, (_, k) => workout(`q${k}`, addDays(FROM, -30 + k * 4), "morning", {}, 1, 50));
    const w = workout("t1", addDays(FROM, 5), "morning", {}, 1, 50);
    const timeLogs = [...prior.map((p) => log(p.id, 1, 31.2)), { ...log(w.id, 1, 31), ...patch }];
    const d = buildDashboard(input({ workouts: [...prior, w], timeLogs, attendance: [...prior, w].map((x) => mark(x)) }));
    return d.sessions.get(sessionId("a", "t1"))!.sets[0].cells[0];
  };
  it("\"31\" (segundos inteiros) com habitual 31,2 é normal, mesmo com o ponto médio 31,5 a +1 %", () => {
    const cell = setup({ precisionCs: 100 });
    assert.equal(cell.written, "31");
    assert.equal(cell.state, "normal");
  });
  it("corrigir para \"31,4\" (décimas) recalcula written e state", () => {
    const cell = setup({ precisionCs: 10, cc: 40 });
    assert.equal(cell.written, "31,4");
    assert.equal(cell.state, "normal");
    const slow = setup({ precisionCs: 10, ss: 32, cc: 0 });
    assert.equal(slow.written, "32,0");
    assert.equal(slow.state, "slower");
  });
});

describe("comparação com o previsto", () => {
  const w = workout("t1", "2026-11-10", "morning", {}, 3, 50);
  const timeLogs = [log("t1", 1, 30), log("t1", 2, 31), log("t1", 3, 33)];
  const prev = (mean: number, lo: number | null, hi: number | null): ScreenPrediction => ({ mean, lo, hi, source: "ledger", porque: [], revistaCom: [] });
  const setOf = (previsto?: Map<string, ScreenPrediction>) => buildDashboard(input({ workouts: [w], timeLogs, previsto })).sessions.get(sessionId("a", "t1"))!.sets[0];

  it("cada rep contra o seu intervalo previsto; a série segue a mesma regra de maioria", () => {
    const set = setOf(new Map([["t1-a-1", prev(31, 30.5, 31.5)], ["t1-a-2", prev(32, 31.5, 32.5)], ["t1-a-3", prev(31, 30.5, 31.5)]]));
    assert.deepEqual(set.cells.map((cell) => cell.vsPrevisto), ["faster", "faster", "slower"]);
    assert.equal(set.cells[0].previsto!.mean, 31);
    assert.equal(set.statePrevisto, "faster");
  });

  it("sem previsto ou sem intervalo → vsPrevisto null; sem nenhum → statePrevisto null", () => {
    const set = setOf(new Map([["t1-a-1", prev(31, null, null)]]));
    assert.deepEqual(set.cells.map((cell) => cell.vsPrevisto), [null, null, null]);
    assert.equal(set.cells[0].previsto!.mean, 31);
    assert.equal(set.cells[1].previsto, null);
    assert.equal(set.statePrevisto, null);
    assert.equal(setOf().cells[0].vsPrevisto, null);
  });
});
