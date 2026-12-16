import assert from "node:assert/strict";
import { clock } from "@/lib/race-story";
import { describe, it } from "node:test";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import { buildDashboard, type Dashboard, type RepCell, type Session, type SetRead } from "@/lib/training-dashboard";
import type { WorkoutCost } from "@/lib/training-cost";
import type { Athlete, AttendanceSession, TimeLog, Workout } from "@/lib/types";
import { PdfBotoes } from "./pdf-botoes";
import { TreinoView } from "./treino";

const html = (element: ReactElement) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(LocaleProvider, { initialLocale: "pt" } as ComponentProps<typeof LocaleProvider>, element),
    ),
  );

const ana = { id: "a1", name: "Ana", groupName: "A" } as Athlete;
const bruno = { id: "a2", name: "Bruno", groupName: "A" } as Athlete;
const workout = (id: string, date: string) => ({ id, title: id, date, shift: "morning", athleteIds: ["a1", "a2"], blocks: [] }) as unknown as Workout;
const w0 = workout("w0", "2026-11-16");
const w1 = workout("w1", "2026-11-17");
const w2 = workout("w2", "2026-11-19");
const cost = (ml: number): WorkoutCost => ({ ml, byGroup: { leve: ml / 2, A2: ml / 2, A3: 0, alta: 0 }, extraMl: 0, gymMl: 0, metres: 4000, source: "times" });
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
const mainSet = (cells: RepCell[], last: SetRead["last"]): SetRead => ({
  key: "m|0|1",
  typeKey: "t",
  blockId: "m",
  segmentIndex: 0,
  round: 1,
  reps: cells.length,
  distanceM: 100,
  intensity: "A2",
  restSeconds: 90,
  cells,
  state: "normal",
  last,
});
const session = (athleteId: string, ml: number, sets: SetRead[]): Session => ({
  workout: w1,
  athleteId,
  present: true,
  metres: 4000,
  cost: cost(ml),
  sets,
  sleep: null,
  recovery: null,
  slowPct: null,
});

function dashboard(): Dashboard {
  return {
    athletes: [ana, bruno],
    workouts: [w1],
    sessions: new Map([
      [
        "a1|w1",
        session("a1", 3850, [
          mainSet([rep(70, 0), rep(92.3, 3, true, 2)], {
            date: "2026-11-10",
            pairs: [
              { rep: 1, before: 71, today: 70, beforeWritten: clock(71), todayWritten: clock(70), state: "faster" },
              { rep: 2, before: 91, today: 92.3, beforeWritten: clock(91), todayWritten: clock(92.3), state: "slower" },
            ],
          }),
        ]),
      ],
      ["a2|w1", session("a2", 2000, [mainSet([rep(75, -2), rep(76, -3, false, 3)], null)])],
    ]),
    trends: new Map(),
    flags: new Map(),
    judged: new Map(),
    costBand: new Map(),
    loading: false,
  };
}

const view = (props: Partial<ComponentProps<typeof TreinoView>>) =>
  html(createElement(TreinoView, { workout: w1, dashboard: dashboard(), role: "coach", athleteId: null, costVisible: false, ...props }));
const count = (out: string, text: string) => out.split(text).length - 1;

describe("Treino, vista Equipa", () => {
  it("o que aconteceu, hoje vs a última vez e uma tabela de tempos por série", () => {
    const out = view({});
    assert.ok(out.includes("O que aconteceu neste treino?"));
    assert.ok(out.includes("Hoje vs a última vez"));
    assert.ok(out.includes("cada ponto é uma repetição de hoje contra a mesma repetição da última vez"));
    assert.ok(out.includes("azul ou laranja: mais rápido ou mais lento do que o atleta costuma (±1 %) · ● saída atrasada"));
    assert.equal(count(out, ">Tempos<"), 1);
  });

  it("custo por atleta só com o custo visível", () => {
    assert.ok(!view({}).includes("Quanto custou a cada atleta?"));
    const out = view({ costVisible: true });
    assert.ok(out.includes("Quanto custou a cada atleta?"));
    assert.ok(out.includes("de 4,0 a 7,7 em 10"));
  });

  it("custo igual para todos: não diz 'de 7,7 a 7,7'", () => {
    const d = dashboard();
    d.sessions.get("a2|w1")!.cost = cost(3850);
    const out = view({ dashboard: d, costVisible: true });
    assert.ok(!out.includes("de 7,7 a 7,7"));
    assert.ok(out.includes("Mesmo treino, o mesmo custo para todos: 7,7 em 10."));
  });

  it("custo acima de 10: o eixo cresce de 2 em 2 em vez de cortar a barra", () => {
    const d = dashboard();
    d.sessions.get("a1|w1")!.cost = cost(5850);
    assert.equal(count(view({ dashboard: d, costVisible: true }), ">12</text>"), 1);
    assert.equal(count(view({ costVisible: true }), ">12</text>"), 0);
  });

  it("série sem habitual: diz quem ainda não tem com que comparar, nunca 'ninguém; 0 dentro do habitual; ninguém'", () => {
    const fresh = (d: Dashboard, key: string) => {
      const s = d.sessions.get(key)!;
      s.sets = s.sets.map((set) => ({ ...set, state: null, cells: set.cells.map((cell) => ({ ...cell, pct: null, state: null })) }));
    };
    const all = dashboard();
    fresh(all, "a1|w1");
    fresh(all, "a2|w1");
    const out = view({ dashboard: all });
    assert.ok(!out.includes("0 dentro do habitual"));
    assert.ok(out.includes("ainda sem habitual para comparar."));
    const mixed = dashboard();
    fresh(mixed, "a2|w1");
    assert.match(view({ dashboard: mixed }), /1 dentro do habitual; mais lentos ninguém; ainda sem habitual: (<[^>]+>)*Bruno/);
  });

  it("tabela por número da repetição: o R3 do Bruno fica no R3 e o R2 em branco", () => {
    const out = view({});
    assert.equal(count(out, ">R3</th>"), 1);
    assert.match(out, />1:15,0<\/td><td><\/td><td [^>]*>1:16,0/);
    assert.match(out, /R2: 1:32,3 vs 1:31,0/);
  });

  it("PDF dos tempos só depois de carregar o histórico (os estados ainda mudam); o do plano sempre", () => {
    const buttons = (loading: boolean) => html(createElement(PdfBotoes, { workout: w1, dashboard: { ...dashboard(), loading }, team: "", only: null }));
    assert.match(buttons(true), /<button[^>]*disabled=""[^>]*>PDF dos tempos/);
    assert.doesNotMatch(buttons(true), /<button[^>]*disabled=""[^>]*>PDF do plano/);
    assert.doesNotMatch(buttons(false), /disabled/);
  });

  it("rep com saída atrasada leva ● na célula", () => {
    assert.match(view({}), /1:32,3<span[^>]*>●<\/span>/);
    assert.ok(!/\d:\d\d\.\d|\d\.\d s/.test(view({})), "tempos em décimas, com vírgula");
  });

  it("‹ › levam ao treino anterior e ao seguinte", () => {
    const out = view({ nav: { prev: w0, next: w2 } });
    assert.ok(out.includes('href="/coach/workouts/w0"'));
    assert.ok(out.includes('href="/coach/workouts/w2"'));
  });

  it("o aquecimento nunca tem tabela de tempos", () => {
    const block = (id: string, type: "warmup" | "main") => ({
      id,
      type,
      rounds: 1,
      noSendOff: false,
      betweenRounds: null,
      segments: [{ reps: 2, distanceM: 100, intensity: "A3", sendOffSeconds: 90, fromBlock: false, gear: [], details: [], splitMarks: [] }],
    });
    const real = { id: "a", title: "w", date: "2026-11-17", shift: "morning", course: "lcm", athleteIds: ["a"], blocks: [block("wu", "warmup"), block("m", "main")] } as unknown as Workout;
    const log = (blockId: string, repNumber: number): TimeLog => ({
      id: `${blockId}-${repNumber}`,
      workoutId: "a",
      blockId,
      athleteId: "a",
      repNumber,
      mm: 1,
      ss: 10,
      cc: 0,
      splits: [],
      stroke: "free",
      pending: false,
      recordedAt: "",
    });
    const attendance: AttendanceSession[] = [{ id: "x", workoutId: "a", date: real.date, groupName: "", marks: [{ athleteId: "a", status: "present", volumeM: 0 }], createdAt: "" }];
    const d = buildDashboard({
      athletes: [{ id: "a", name: "Ana", isPlaceholder: false, primaryStroke: "", teamId: "t", wellness: [] } as Athlete],
      workouts: [real],
      timeLogs: [log("wu", 1), log("wu", 2), log("m", 1), log("m", 2)],
      attendance,
      from: real.date,
      to: real.date,
      group: "",
      historyLoaded: true,
    });
    const out = html(createElement(TreinoView, { workout: real, dashboard: d, role: "coach", athleteId: null, costVisible: false }));
    assert.equal(count(out, ">Tempos<"), 1);
  });
});

describe("Treino, vista de um atleta", () => {
  it("X neste treino, com a nota da conta e as séries com tempos", () => {
    const out = view({ athleteId: "a1" });
    assert.ok(out.includes("Ana neste treino"));
    assert.ok(out.includes("Ana vê isto na sua conta, exceto o previsto, que só o treinador vê."));
    assert.ok(out.includes("2×100 A2 a 1&#x27;30: dentro do habitual, 1 saída atrasada"));
    assert.equal(count(out, ">Tempos<"), 1);
    assert.equal(count(out, "Bruno"), 1, "only the chip");
    assert.ok(!out.includes("O que aconteceu neste treino?"));
  });

  it("Quanto custou? com valor, nível, o costume e a barra por zona, só com o custo visível", () => {
    const d = dashboard();
    d.costBand.set("a1", { lo: 2500, hi: 3500 });
    assert.ok(!view({ athleteId: "a1", dashboard: d }).includes("Quanto custou?"));
    const out = view({ athleteId: "a1", dashboard: d, costVisible: true });
    assert.ok(out.includes("Quanto custou?"));
    assert.ok(out.includes("7,7 em 10, muito exigente"));
    assert.ok(out.includes("o costume nos últimos treinos: 5,0 a 7,0"));
    assert.equal(count(out, "width:38.5%"), 2);
    assert.ok(!out.includes("Acima de 10"));
  });

  it("custo acima de 10: a barra do atleta mostra o custo todo e diz que mudou de escala", () => {
    const d = dashboard();
    d.sessions.get("a1|w1")!.cost = cost(5850);
    const out = view({ athleteId: "a1", dashboard: d, costVisible: true });
    assert.equal(count(out, "width:50.0%"), 2);
    assert.ok(out.includes("Acima de 10: a barra mostra o custo todo, à sua própria escala."));
  });

  it("quem faltou vê que faltou", () => {
    const d = dashboard();
    d.sessions.set("a1|w1", { ...d.sessions.get("a1|w1")!, present: false, sets: [], cost: null });
    assert.ok(view({ athleteId: "a1", dashboard: d }).includes("Ana faltou a este treino."));
  });

  it("conta do nadador: sem chip Equipa, sem colegas, sem presenças", () => {
    const out = view({ role: "swimmer", athleteId: "a1" });
    assert.ok(out.includes("Ana neste treino"));
    assert.ok(!out.includes("Equipa"));
    assert.ok(!out.includes("Bruno"));
    assert.ok(!out.includes("Faltaram"));
    assert.ok(!out.includes("vê na sua conta"));
  });
});
