import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import type { Dashboard, Session } from "@/lib/training-dashboard";
import type { WorkoutCost } from "@/lib/training-cost";
import type { Athlete, Workout } from "@/lib/types";
import { AnaliseView } from "./analise";
import { Filtros } from "./filtros";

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
