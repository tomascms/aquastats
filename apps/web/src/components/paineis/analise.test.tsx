import assert from "node:assert/strict";
import { clock } from "@/lib/race-story";
import { describe, it } from "node:test";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import { addDays } from "@/lib/dates";
import type { Flag } from "@/lib/normal-band";
import type { SetTrend } from "@/lib/set-evolution";
import type { Dashboard, RepCell, Session, SetRead } from "@/lib/training-dashboard";
import type { WorkoutCost } from "@/lib/training-cost";
import type { Athlete, Workout } from "@/lib/types";
import { AnaliseView } from "./analise";
import { Evolucao } from "./evolucao";
import { Filtros } from "./filtros";
import { ForaNormal } from "./fora-normal";
import { Resumo } from "./resumo";
import { Series } from "./series";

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
const workout = (id: string, date: string) => ({ id, date, shift: "morning", athleteIds: ["a1", "a2"], blocks: [] }) as unknown as Workout;
// 17 and 18 Nov 2026 are in the same week (Monday 16).
const w1 = workout("w1", "2026-11-17");
const w2 = workout("w2", "2026-11-18");
const cost = (ml: number): WorkoutCost => ({ ml, byGroup: { leve: ml / 2, A2: ml / 2, A3: 0, alta: 0 }, extraMl: 0, gymMl: 0, metres: 4000, source: "times" });
const session = (w: Workout, athleteId: string, ml: number | null): Session => ({
  workout: w,
  athleteId,
  present: ml != null,
  metres: ml == null ? 0 : 4000,
  cost: ml == null ? null : cost(ml),
  sets: [],
  sleep: null,
  recovery: null,
  slowPct: null,
});

function dashboard(extra: Partial<Dashboard> = {}): Dashboard {
  const sessions = new Map<string, Session>([
    ["a1|w1", session(w1, "a1", 3850)],
    ["a2|w1", session(w1, "a2", 2000)],
    ["a1|w2", session(w2, "a1", 1000)],
    ["a2|w2", session(w2, "a2", null)],
  ]);
  return {
    athletes: [ana, bruno],
    workouts: [w1, w2],
    sessions,
    trends: new Map(),
    flags: new Map(),
    judged: new Map([["a1", ["cost"]], ["a2", ["cost"]]]),
    costBand: new Map(),
    loading: false,
    ...extra,
  };
}

const view = (props: Partial<ComponentProps<typeof AnaliseView>>) =>
  html(createElement(AnaliseView, { dashboard: dashboard(), role: "coach", view: null, weekly: false, costVisible: true, ...props }));

describe("Análise", () => {
  it("sem custo: só metros, sem o mosaico do custo", () => {
    const out = view({ view: "a1", costVisible: false });
    assert.ok(!out.includes("Custo (0 a 10)"));
    assert.ok(!out.includes("custo mais alto"));
    assert.ok(out.includes("Metros"));
  });

  it("sem custo: o título pergunta pelos metros, não pelo custo", () => {
    const one = view({ view: "a1", costVisible: false });
    assert.ok(!one.includes("Quanto custou cada treino"));
    assert.ok(one.includes("Quantos metros nadou Ana em cada treino?"));
    assert.ok(view({ costVisible: false }).includes("Quantos metros nadou cada atleta em cada treino?"));
  });

  it("vista Equipa com custo: grelha numa casa decimal e a escala", () => {
    const out = view({});
    assert.ok(out.includes(">7,7<"));
    assert.ok(out.includes("0 a 2</b>leve"));
    assert.ok(out.includes("Quem esteve e quem faltou?"));
  });

  it("conta do nadador: sem presenças e sem outros atletas", () => {
    const out = view({ role: "swimmer", view: "a1" });
    assert.ok(!out.includes("Quem esteve e quem faltou?"));
    assert.ok(!out.includes("Bruno"));
    assert.ok(out.includes("km nadados"));
  });

  it("conta do nadador: sem seletor de grupo nem de atleta", () => {
    const out = html(
      createElement(Filtros, { role: "swimmer", period: 4, weekly: false, group: "", groups: ["A"], view: "a1", athletes: [ana, bruno], onChange: () => {} }),
    );
    assert.ok(!out.includes("Todos os grupos"));
    assert.ok(!out.includes("Bruno"));
    assert.ok(out.includes("4 semanas"));
  });

  it("vista de um atleta (treinador): sem presenças e sem treinos feitos", () => {
    const out = view({ view: "a1" });
    assert.ok(!out.includes("Quem esteve e quem faltou?"));
    assert.ok(!out.includes("treinos feitos"));
    assert.ok(out.includes("custo mais alto (0 a 10)"));
    assert.ok(out.includes("Quanto custou cada treino a Ana?"));
  });

  it("por semana: o custo da semana é a soma dos treinos", () => {
    const out = view({ weekly: true });
    assert.ok(out.includes(">9,7<"));
  });

  it("enquanto o histórico carrega, diz porquê", () => {
    const out = view({ dashboard: dashboard({ loading: true }) });
    assert.ok(out.includes("A carregar o histórico"));
  });
});

const rep = (pct: number): RepCell => ({ logId: `l${pct}`, rep: 1, timeS: 70, written: clock(70), lowS: 70, widthS: 0, pct, state: pct < -1 ? "faster" : pct > 1 ? "slower" : "normal", late: false });
const mainSet = (pcts: number[], state: SetRead["state"]): SetRead => ({
  key: "k",
  typeKey: "t",
  blockId: "b",
  segmentIndex: 0,
  round: 1,
  reps: pcts.length,
  distanceM: 100,
  intensity: "A2",
  restSeconds: 90,
  cells: pcts.map(rep),
  state,
  last: null,
});
/** Ana swam w1 (one rep at +3 %) and w2 (both reps faster). */
function withSets(): Dashboard {
  const d = dashboard();
  d.sessions.get("a1|w1")!.sets = [mainSet([0, 3], "slower")];
  d.sessions.get("a1|w2")!.sets = [mainSet([-2, -3], "faster")];
  return d;
}

describe("Séries principais", () => {
  it("uma rep a +3 % aparece como mais lenta", () => {
    const out = html(createElement(Series, { dashboard: withSets(), athletes: [ana], team: false, weekly: false }));
    assert.ok(out.includes("+3,0 % · mais lento do que costuma"));
    assert.ok(out.includes("1 de 2 mais lentas do que costuma"));
    assert.ok(out.includes("1 série mais rápida do que costuma, 0 dentro do habitual e 1 mais lenta."));
  });

  it("Últimos treinos: uma frase por treino, o mais recente primeiro", () => {
    const out = html(createElement(Series, { dashboard: withSets(), athletes: [ana], team: false, weekly: false, onWorkout: () => {} }));
    assert.equal(out.split("abrir treino").length - 1, 2);
    assert.ok(out.indexOf("2 de 2 mais rápidas") < out.indexOf("1 de 2 mais lentas"));
  });

  it("série sem habitual: diz que ainda não dá para comparar, nunca '0 … 0 … 0' nem 'Sem tempos'", () => {
    const d = dashboard();
    const fresh: SetRead = { ...mainSet([0, 0], null), cells: mainSet([0, 0], null).cells.map((cell) => ({ ...cell, pct: null, state: null })) };
    d.sessions.get("a1|w1")!.sets = [fresh];
    const out = html(createElement(Series, { dashboard: d, athletes: [ana], team: false, weekly: false }));
    assert.ok(out.includes("Ainda não dá para dizer: sem habitual para comparar."));
    assert.ok(out.includes("ainda sem habitual para comparar"));
    assert.ok(!out.includes("0 dentro do habitual"));
    const team = html(createElement(Series, { dashboard: d, athletes: [ana], team: true, weekly: false }));
    assert.ok(team.includes("Ainda não dá para dizer: sem habitual para comparar."));
    assert.ok(!team.includes("Sem tempos"));
    assert.ok(!team.includes("dentro do habitual</td>"));
    d.sessions.get("a1|w2")!.sets = [mainSet([-2, -3], "faster")];
    const mixed = html(createElement(Series, { dashboard: d, athletes: [ana], team: false, weekly: false }));
    assert.ok(mixed.includes("1 série mais rápida do que costuma, 0 dentro do habitual e 0 mais lentas. 1 ainda sem habitual para comparar."));
  });

  it("equipa com 40 treinos: os nomes das colunas não se sobrepõem", () => {
    const many = Array.from({ length: 40 }, (_, i) => workout(`m${i}`, addDays("2026-10-01", i)));
    const sessions = new Map(many.map((w) => [`a1|${w.id}`, { ...session(w, "a1", 1000), sets: [mainSet([0, 3], "slower")] }]));
    const out = html(createElement(Series, { dashboard: dashboard({ workouts: many, sessions }), athletes: [ana], team: true, weekly: false }));
    const xs = [...out.matchAll(/<text x="([\d.]+)" y="13"/g)].map((m) => Number(m[1]));
    assert.ok(xs.length > 1 && xs.length < 40, `${xs.length}`);
    assert.ok(xs.every((x, i) => i === 0 || x - xs[i - 1] >= 34), xs.join(" "));
  });
});

const trend = (key: string, window: 1 | 2, pct: number, state: SetTrend["state"]): SetTrend => ({
  key,
  reps: 4,
  distanceM: 100,
  intensity: window === 2 ? "A2" : "A3",
  restSeconds: 90,
  visits: [
    { date: "2026-11-17", workoutId: "w1", bestS: 70, worstS: 72, bestWritten: "1:10,0", worstWritten: "1:12,0" },
    { date: "2026-11-18", workoutId: "w2", bestS: 69, worstS: 71, bestWritten: "1:09,0", worstWritten: "1:11,0" },
  ],
  window,
  firstBestS: 70,
  lastBestS: 70 * (1 + pct / 100),
  firstBestWritten: clock(70),
  lastBestWritten: clock(70 * (1 + pct / 100)),
  pct,
  state,
});
const trends = () => new Map([["a1", [trend("x", 2, -2.1, "faster"), trend("y", 1, 0.5, "normal")]]]);

describe("Evolução", () => {
  it("diz que janela comparou e nunca fala em média", () => {
    const out = html(createElement(Evolucao, { dashboard: dashboard({ trends: trends() }), athletes: [ana], team: false }));
    assert.ok(out.includes("das 2 primeiras vezes"));
    assert.ok(out.includes("da primeira vez"));
    assert.ok(!out.toLowerCase().includes("média"));
    assert.ok(out.includes("1:10,0"), "tempos em décimas, com vírgula");
    assert.ok(!/\d:\d\d\.\d/.test(out));
  });

  it("vista Equipa: a diferença em % e a palavra", () => {
    const out = html(createElement(Evolucao, { dashboard: dashboard({ trends: trends() }), athletes: [ana, bruno], team: true }));
    assert.ok(out.includes("▲ −2,1 % mais rápido"));
    assert.ok(out.includes("Quem está a ficar mais rápido?"));
  });

  it("vista Equipa: metade mais rápido e metade mais lento conta só nos mais rápidos", () => {
    const out = html(createElement(Evolucao, { dashboard: dashboard({ trends: tie() }), athletes: [ana, bruno], team: true }));
    assert.ok(!out.includes("Mais lentos:"));
  });
});

const tie = () => new Map([["a1", [trend("x", 2, -2.1, "faster"), trend("y", 1, 3, "slower")]]]);
const costFlag = (date: string, workoutId: string): Flag => ({ metric: "cost", date, workoutId, value: 5850, band: { lo: 0, hi: 1500, mid: 700 } });
const resumo = (d: Dashboard, athletes: Athlete[] = [ana, bruno]) =>
  html(createElement(Resumo, { dashboard: d, athletes, team: athletes.length > 1, weeks: 4, costVisible: true }));

describe("Resumo", () => {
  it("equipa: metade mais rápido e metade mais lento conta só nos mais rápidos", () => {
    assert.ok(!resumo(dashboard({ trends: tie() })).includes("Mais lentos:"));
  });

  it("enquanto o histórico carrega, 'fora do seu normal' fica em — e não em 0", () => {
    for (const athletes of [[ana, bruno], [ana]]) {
      assert.match(resumo(dashboard({ loading: true }), athletes), />—<\/div><div[^>]*>fora do seu normal/);
      assert.match(resumo(dashboard(), athletes), />0<\/div><div[^>]*>fora do seu normal/);
    }
  });

  it("sem dados para haver um normal, não diz que esteve dentro do normal", () => {
    const d = dashboard({ judged: new Map() });
    for (const athletes of [[ana, bruno], [ana]]) {
      assert.match(resumo(d, athletes), />—<\/div><div[^>]*>fora do seu normal/);
      assert.match(resumo(d, athletes), /Ainda não dá para dizer: sem habitual para comparar\./);
      assert.doesNotMatch(resumo(d, athletes), /dentro do seu normal|Ninguém fora do seu normal/);
      const panel = html(createElement(ForaNormal, { dashboard: d, athletes, team: athletes.length > 1, costVisible: true }));
      assert.match(panel, /Ainda não dá para dizer: sem habitual para comparar\./);
      assert.doesNotMatch(panel, /esteve dentro do seu normal|Ninguém fora do seu normal/);
    }
    assert.match(resumo(dashboard(), [ana]), /esteve dentro do seu normal/);
  });

  it("um normal só de custo não conta para quem não vê o custo", () => {
    const out = html(createElement(Resumo, { dashboard: dashboard(), athletes: [ana], team: false, weeks: 4, costVisible: false }));
    assert.doesNotMatch(out, /esteve dentro do seu normal/);
  });

  it("dois sinais do mesmo tipo levam a data de cada treino", () => {
    const d = dashboard({ flags: new Map([["a2", [costFlag("2026-11-17", "w1"), costFlag("2026-11-18", "w2")]]]) });
    assert.ok(resumo(d).includes("custo 11,7 (17/11); custo 11,7 (18/11)"));
    assert.ok(resumo(d, [bruno]).includes("custo 11,7 (17/11); custo 11,7 (18/11)."));
  });
});

const band = { lo: 6.5, hi: 9.5, mid: 8 };
function withSignals(): Dashboard {
  const d = dashboard({
    flags: new Map<string, Flag[]>([
      ["a1", [{ metric: "sleep", date: "2026-11-18", workoutId: null, value: 6, band }]],
      ["a2", [{ metric: "cost", date: "2026-11-17", workoutId: "w1", value: 2000, band: { lo: 0, hi: 1500, mid: 700 } }]],
    ]),
  });
  d.sessions.get("a1|w1")!.sleep = 8;
  d.sessions.get("a1|w2")!.sleep = 6;
  return d;
}
const fora = (props: Partial<ComponentProps<typeof ForaNormal>>) =>
  html(createElement(ForaNormal, { dashboard: withSignals(), athletes: [ana, bruno], team: true, costVisible: false, ...props }));

describe("Fora do normal", () => {
  it("com sinal: a linha tem ! e o último valor", () => {
    const out = fora({});
    assert.ok(out.includes(">!<"));
    assert.ok(out.includes("6,0 h"));
  });

  it("sono e recuperação são do dia (sem treino): o ponto desse dia fica marcado", () => {
    assert.match(fora({}), /<circle[^>]*fill="var\(--slower\)"/);
  });

  it("vista de um atleta: a data do sinal aparece uma vez", () => {
    const out = fora({ athletes: [ana], team: false });
    assert.equal(out.split("sono 6,0 h (18/11)").length - 1, 1);
    assert.ok(!out.includes("(18/11) (18/11)"));
  });

  it("só quem tem sinais vem ligado e o custo só conta com o custo visível", () => {
    const off = fora({});
    assert.ok(off.includes("Ana"));
    assert.ok(!off.includes("Bruno"));
    assert.ok(!off.includes("Custo do treino"));
    const on = fora({ costVisible: true });
    assert.ok(on.includes("Bruno"));
    assert.ok(on.includes("Custo do treino"));
  });
});
