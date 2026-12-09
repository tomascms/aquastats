import assert from "node:assert/strict";
import { clock } from "@/lib/race-story";
import { describe, it } from "node:test";
import { buildDashboard, type RepCell, type Session, type SetRead } from "@/lib/training-dashboard";
import type { Athlete, AttendanceSession, TimeLog, Workout } from "@/lib/types";
import { workoutMeters } from "@/lib/rankings";
import { planFileName, planPdf, planRows } from "./plan-pdf";
import { timesFileName, timesPdf, timesTables } from "./times-pdf";

const segment = { reps: 2, distanceM: 100, intensity: "A3", sendOffSeconds: 90, fromBlock: false, gear: [], details: [], splitMarks: [] };
const block = (id: string, type: "warmup" | "main") => ({ id, type, rounds: 1, noSendOff: false, betweenRounds: null, segments: [segment] });
const workout = {
  id: "w",
  title: "Limiar curto",
  date: "2026-11-20",
  shift: "morning",
  course: "lcm",
  groups: ["Fundo"],
  athleteIds: ["a1", "a2"],
  blocks: [block("wu", "warmup"), block("m", "main")],
} as unknown as Workout;
const ana = { id: "a1", name: "Ana", isPlaceholder: false, primaryStroke: "", teamId: "t", wellness: [] } as unknown as Athlete;
const bruno = { id: "a2", name: "Bruno", isPlaceholder: false, primaryStroke: "", teamId: "t", wellness: [] } as unknown as Athlete;

const rep = (timeS: number, pct: number, late = false, k = 1): RepCell => ({
  logId: `l${timeS}`,
  rep: k,
  timeS,
  written: clock(timeS),
  lowS: timeS,
  widthS: 0,
  pct,
  state: pct < -1 ? "faster" : pct > 1 ? "slower" : "normal",
  late,
});
const set = (cells: RepCell[]): SetRead => ({
  key: "m|0|1",
  typeKey: "t",
  blockId: "m",
  segmentIndex: 0,
  round: 1,
  reps: cells.length,
  distanceM: 100,
  intensity: "A3",
  restSeconds: 90,
  cells,
  state: "normal",
  last: null,
});
const session = (athleteId: string, cells: RepCell[]): Session => ({
  workout,
  athleteId,
  present: true,
  metres: 400,
  cost: null,
  sets: [set(cells)],
  sleep: null,
  recovery: null,
  slowPct: null,
});
const sessions = [session("a1", [rep(70, -2), rep(92.3, 3, true, 2)]), session("a2", [rep(75, 0), rep(76, 0, false, 2)])];

describe("PDF do treino", () => {
  it("nomes dos ficheiros com data e grupo ou atleta, sem acentos", () => {
    assert.equal(planFileName(workout, "Fundo"), "aquastats-plano-2026-11-20-fundo.pdf");
    assert.equal(timesFileName(workout, "João Ávila"), "aquastats-tempos-2026-11-20-joao-avila.pdf");
  });

  it("o treinador recebe a equipa toda; o atleta só a sua linha", () => {
    const team = timesTables(workout, sessions, [ana, bruno], null);
    assert.equal(team.length, 1);
    assert.deepEqual(
      team[0].rows.map((row) => row.athlete),
      ["Ana", "Bruno"],
    );
    assert.deepEqual(team[0].head, ["Atleta", "R1", "R2", "vs habitual"]);
    assert.deepEqual(team[0].rows[0].cells[1], [{ text: "1:32,3", mark: "slower", late: true }]);
    assert.equal(team[0].rows[0].cells[0][0].mark, "faster");
    assert.deepEqual([team[0].rows[0].faster, team[0].rows[0].slower, team[0].rows[0].compared], [1, 1, 2]);
    const mine = timesTables(workout, sessions, [ana, bruno], "a1");
    assert.deepEqual(
      mine.map((table) => table.rows.map((row) => row.athlete)),
      [["Ana"]],
    );
    assert.ok(!JSON.stringify(mine).includes("Bruno"));
  });

  it("uma rep sem tempo deixa a sua coluna em branco (o R3 fica no R3)", () => {
    const gap = [session("a1", [rep(70, 0), rep(71, 0, false, 2), rep(72, 0, false, 3)]), session("a2", [rep(75, 0), rep(76, 0, false, 3)])];
    const [table] = timesTables(workout, gap, [ana, bruno], null);
    assert.deepEqual(table.head, ["Atleta", "R1", "R2", "R3", "vs habitual"]);
    assert.deepEqual(
      table.rows[1].cells.map((cell) => cell[0]?.text ?? null),
      ["1:15,0", null, "1:16,0"],
    );
  });

  it("série sem habitual: a frase da equipa diz quem ainda não tem com que comparar", () => {
    const fresh = (s: Session): Session => ({ ...s, sets: s.sets.map((x) => ({ ...x, state: null, cells: x.cells.map((cell) => ({ ...cell, pct: null, state: null })) })) });
    const all = timesTables(workout, sessions.map(fresh), [ana, bruno], null)[0].line;
    assert.equal(all, "Ainda sem habitual para comparar. Saídas atrasadas: Ana (1).");
    const mixed = timesTables(workout, [sessions[0], fresh(sessions[1])], [ana, bruno], null)[0].line;
    assert.ok(mixed.includes("mais lentos ninguém; ainda sem habitual: Bruno. Saídas atrasadas: Ana (1)."), mixed);
  });

  it("o aquecimento nunca aparece", () => {
    const log = (blockId: string, repNumber: number, athleteId: string): TimeLog => ({
      id: `${blockId}-${repNumber}-${athleteId}`,
      workoutId: "w",
      blockId,
      athleteId,
      repNumber,
      mm: 1,
      ss: 10,
      cc: 0,
      splits: [],
      stroke: "free",
      pending: false,
      recordedAt: "",
    });
    const attendance: AttendanceSession[] = [
      { id: "x", workoutId: "w", date: workout.date, groupName: "", marks: [{ athleteId: "a1", status: "present", volumeM: 0 }], createdAt: "" },
    ];
    const d = buildDashboard({
      athletes: [ana],
      workouts: [workout],
      timeLogs: [log("wu", 1, "a1"), log("wu", 2, "a1"), log("m", 1, "a1"), log("m", 2, "a1")],
      attendance,
      from: workout.date,
      to: workout.date,
      group: "",
      historyLoaded: true,
    });
    const tables = timesTables(workout, [...d.sessions.values()], [ana], null);
    assert.equal(tables.length, 1);
    assert.ok(tables[0].plan.startsWith("2×100"), tables[0].plan);
  });

  it("o plano é uma tabela: as voltas cobrem as suas séries e os metros somam o total", () => {
    const seg = (reps: number, distanceM: number, sendOffSeconds: number) => ({ ...segment, reps, distanceM, sendOffSeconds });
    const coach = {
      ...workout,
      blocks: [block("wu", "warmup"), { id: "m", type: "main", rounds: 2, noSendOff: false, betweenRounds: { distanceM: 300 }, segments: [seg(3, 100, 90), seg(1, 50, 60)] }],
    } as unknown as Workout;
    const rows = planRows(coach);
    const main = rows.filter((row) => row.block === 1);
    assert.deepEqual(
      main.map((row) => [row.rounds?.text ?? null, row.sendOff, row.metres, row.between]),
      [
        ["2×", "1'30", 600, false],
        [null, "1'", 100, false],
        [null, "", 300, true],
      ],
    );
    assert.deepEqual(main[0].part, { label: "Tarefa", metres: 1000, span: 3 });
    assert.equal(main[0].rounds?.span, 2);
    assert.equal(
      rows.reduce((sum, row) => sum + row.metres, 0),
      workoutMeters(coach),
    );
  });

  it("os tempos de um bloco com voltas e várias séries: uma linha por volta, uma coluna por série", () => {
    const at = (cells: RepCell[], segmentIndex: number, round: number, reps: number, distanceM: number): SetRead => ({
      ...set(cells),
      key: `m|${segmentIndex}|${round}`,
      segmentIndex,
      round,
      reps,
      distanceM,
      intensity: "A1",
    });
    const own = (athleteId: string): Session => ({
      ...session(athleteId, []),
      sets: [1, 2].flatMap((round) => [at([rep(64, -2), rep(61, 0, false, 2), rep(59, 3, false, 3)], 0, round, 3, 100), at([rep(28, 0, true)], 1, round, 1, 50)]),
    });
    const [table] = timesTables(workout, [own("a1"), own("a2")], [ana, bruno], null);
    assert.deepEqual(table.head, ["Atleta", "Volta", "3×100 A1", "1×50 A1", "vs habitual"]);
    assert.deepEqual(
      table.rows.map((row) => [row.athlete, row.round]),
      [
        ["Ana", 1],
        ["Ana", 2],
        ["Bruno", 1],
        ["Bruno", 2],
      ],
    );
    assert.deepEqual(
      table.rows[0].cells.map((reps) => reps.map((r) => r.text)),
      [["1:04,0", "1:01,0", "59,0"], ["28,0"]],
    );
    assert.equal(table.rows[0].cells[1][0].late, true);
  });

  it("o PDF do plano é um PDF com o título do treino", async () => {
    const blob = await planPdf(workout, { team: "Clube", group: "Fundo" });
    const text = await blob.text();
    assert.ok(text.startsWith("%PDF-"));
    assert.ok(text.includes("Limiar curto"));
  });

  it("o PDF dos tempos leva a tabela de cada série", async () => {
    const blob = await timesPdf(workout, timesTables(workout, sessions, [ana, bruno], null), { team: "Clube", group: "Fundo" });
    const text = await blob.text();
    assert.ok(text.startsWith("%PDF-"));
    assert.ok(text.includes("(Bruno)"));
    assert.ok(text.includes("(1:32,3)"));
  });
});
