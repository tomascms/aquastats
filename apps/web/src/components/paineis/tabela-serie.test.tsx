import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { type Locale, translate } from "@/i18n";
import { en } from "@/i18n/en";
import { LocaleProvider } from "@/i18n/provider";
import { REDE_COLUMNS } from "@/lib/ml/rede/features";
import { FRASE } from "@/lib/ml/rede/frases";
import type { ScreenPrediction } from "@/lib/ml/rede/screen";
import { writtenTime } from "@/lib/swim-time";
import type { Dashboard, RepCell, Session, SetRead } from "@/lib/training-dashboard";
import type { Athlete, Workout } from "@/lib/types";
import { modoOf, Series } from "./series";
import { TabelaSerie } from "./tabela-serie";
import { readSet } from "./texto";

const html = (element: ReactElement, locale: Locale = "pt") =>
  renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: {} as never }, createElement(LocaleProvider, { initialLocale: locale } as ComponentProps<typeof LocaleProvider>, element)),
  );

const w1 = { id: "w1", date: "2026-11-17", shift: "morning", athleteIds: ["a1"], blocks: [] } as unknown as Workout;
const previsto = (lo: number, hi: number, extra: Partial<ScreenPrediction> = {}): ScreenPrediction => ({ mean: (lo + hi) / 2, lo, hi, source: "ledger", porque: [], revistaCom: [], ...extra });
/** 1:13 written in whole seconds: [73, 74). */
const cell = (k: number, extra: Partial<RepCell> = {}): RepCell => ({
  logId: `l${k}`,
  rep: k,
  timeS: 73.5,
  written: writtenTime({ mm: 1, ss: 13, cc: 0, precisionCs: 100 }),
  lowS: 73,
  widthS: 1,
  pct: null,
  state: null,
  late: false,
  previsto: null,
  vsPrevisto: null,
  ...extra,
});
const set = (cells: RepCell[]): SetRead => ({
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
  state: null,
  statePrevisto: null,
  last: null,
});
const session = (sets: SetRead[], extra: Partial<Session> = {}): Session => ({
  workout: w1,
  athleteId: "a1",
  present: true,
  metres: 4000,
  cost: null,
  sets,
  sleep: null,
  recovery: null,
  slowPct: null,
  ...extra,
});
const tabela = (cells: RepCell[], extra: Partial<Session> = {}, locale: Locale = "pt") => {
  const s = set(cells);
  return html(createElement(TabelaSerie, { set: s, session: session([s], extra) }), locale);
};

describe("Tabela A1", () => {
  it("uma rep \"1:13\" aparece como \"1:13\"", () => {
    assert.match(tabela([cell(1)]), /<td[^>]*>1:13<\/td>/);
  });

  it("vsPrevisto: null → \"—\" e a linha de total explica", () => {
    const out = tabela([cell(1)]);
    assert.match(out, /<td[^>]*>—<\/td><td[^>]*>—<\/td><\/tr>/);
    assert.ok(out.includes("ainda sem habitual para comparar"));
    assert.ok(out.includes("ainda sem previsão"));
    assert.ok(out.includes("previsto hoje —"));
  });

  it("cabeçalho com o habitual e o intervalo previsto; cada célula com ponto e palavra; total com média e contagens", () => {
    const out = tabela([
      cell(1, { pct: -2, state: "faster", previsto: previsto(72, 75), vsPrevisto: "normal" }),
      cell(2, { pct: 0, state: "normal", previsto: previsto(72.5, 75.5), vsPrevisto: "normal" }),
      cell(3, { pct: 2, state: "slower", previsto: previsto(71, 72.5), vsPrevisto: "slower" }),
    ]);
    // habitual = 73,5 / 0,98
    assert.ok(out.includes("habitual 1:15,0"), out);
    assert.ok(out.includes("previsto hoje 1:11,0 – 1:15,5"));
    for (const word of ["mais rápido", "dentro", "mais lento"]) assert.match(out, new RegExp(`<i[^>]*aria-hidden="true"[^>]*></i> ?${word}<`));
    assert.ok(out.includes("Média"));
    assert.ok(out.includes("1:13,5"));
    assert.ok(out.includes("1 mais rápida · 1 dentro · 1 mais lenta"));
    assert.ok(out.includes("2 dentro · 1 mais lenta"));
  });

  it("revistaCom: [\"sono\"] → \"previsão revista com o sono desse dia\"; vários itens numa frase; EN", () => {
    const one = previsto(72, 75, { source: "atualizada", revistaCom: ["sono"] });
    assert.ok(tabela([cell(1, { previsto: one, vsPrevisto: "normal" })]).includes("previsão revista com o sono desse dia"));
    const all = previsto(72, 75, { source: "atualizada", revistaCom: ["sono", "recuperacao", "ginasio"] });
    assert.ok(tabela([cell(1, { previsto: all, vsPrevisto: "normal" })]).includes("previsão revista com o sono, a recuperação e o ginásio desse dia"));
    const two = previsto(72, 75, { source: "atualizada", revistaCom: ["sono", "ginasio"] });
    assert.ok(tabela([cell(1, { previsto: two, vsPrevisto: "normal" })]).includes("previsão revista com o sono e o ginásio desse dia"));
    assert.ok(tabela([cell(1, { previsto: all, vsPrevisto: "normal" })], {}, "en").includes("prediction revised with that day&#x27;s sleep, recovery and gym"));
    assert.ok(!tabela([cell(1, { previsto: previsto(72, 75), vsPrevisto: "normal" })]).includes("revista"));
  });

  it("porquê: até 3 frases pela ordem do porque, o efeito só dos segundos do previsto; sem valor (NaN), o nome da entrada", () => {
    const porque = [
      { key: "sleepDelta", seconds: 0.41 },
      { key: "weeklyKm", seconds: -0.3 },
      { key: "repInSet", seconds: 0.12 },
      { key: "ageYears", seconds: 0.05 },
    ];
    const valores = { sleepDelta: -1.5, weeklyKm: Number.NaN, repInSet: 1, ageYears: 15.2 };
    const out = tabela([cell(2, { previsto: previsto(72, 75, { porque, valores }), vsPrevisto: "normal" })]);
    assert.ok(out.includes("dormiu 1,5 h menos do que costuma (+0,4 s) · carga da semana (−0,3 s) · 2.ª repetição da série (+0,1 s)"), out);
    assert.ok(!out.includes("15 anos"));
    const none = tabela([cell(1, { previsto: previsto(72, 75, { porque: [{ key: "sleepDelta", seconds: 0.2 }] }), vsPrevisto: "normal" })]);
    assert.ok(none.includes("sono da noite face ao costume (+0,2 s)"));
  });

  it("porquê com os valores da própria rep (unidades de features.ts, convertidas para mostrar)", () => {
    const why = (porque: { key: string; seconds: number }[], valores: Record<string, number>, locale: Locale = "pt") =>
      tabela([cell(1, { previsto: previsto(72, 75, { porque, valores }), vsPrevisto: "normal" })], {}, locale);
    const out = why(
      [
        { key: "weeklyKm", seconds: 0.31 },
        { key: "secondSession", seconds: 0.2 },
        { key: "gymBefore", seconds: -0.1 },
      ],
      { weeklyKm: 42.3, secondSession: 1, gymBefore: 1, gymType: 0 },
    );
    assert.ok(out.includes("semana de 42 km (+0,3 s) · 2.ª sessão do dia (+0,2 s) · ginásio antes (força) (−0,1 s)"), out);
    assert.ok(why([{ key: "loadBeforeKm", seconds: 0.2 }], { loadBeforeKm: 1.2 }).includes("1200 m antes da série (+0,2 s)"));
    assert.ok(why([{ key: "consecutiveDays", seconds: 0.2 }], { consecutiveDays: 2 }).includes("3.º dia seguido de treino (+0,2 s)"));
    assert.ok(why([{ key: "daysToNextCompetition", seconds: 0.2 }], { daysToNextCompetition: 1 }).includes("1 dia até à próxima competição"));
    assert.ok(why([{ key: "weeklyKm", seconds: 0.31 }], { weeklyKm: 42.3 }, "en").includes("42 km week (+0.3 s)"));
  });

  it("a mesma frase duas vezes (termo da base e a sua coluna na rede) aparece uma vez, com os segundos somados", () => {
    const porque = [
      { key: "form", seconds: 0.3 },
      { key: "f_form", seconds: -0.1 },
    ];
    const out = tabela([cell(1, { previsto: previsto(72, 75, { porque }), vsPrevisto: "normal" })]);
    assert.ok(out.includes("forma do momento (+0,2 s)"), out);
    assert.equal(out.split("forma do momento").length - 1, 1);
  });

  it("toda a frase nova existe em en.ts: uma por coluna da rede e por termo da base, e todos os textos dos ficheiros novos", () => {
    const dict = en as Record<string, string>;
    for (const key of [...REDE_COLUMNS, "form", "returnDeficit", "day", "set"]) {
      const pt = (FRASE as Record<string, string>)[key];
      assert.ok(pt, `sem frase: ${key}`);
      assert.ok(dict[pt], `sem EN: ${pt}`);
    }
    const src = ["tabela-serie.tsx", "series.tsx", "treino-atleta.tsx", "texto.tsx"].map((f) => readFileSync(join(__dirname, f), "utf8")).join("\n");
    const keys = [...src.matchAll(/\bt\(\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g)].map((m) => m[1]);
    assert.ok(keys.includes("vs previsto") && keys.includes("previsão revista com {itens} desse dia"));
    for (const k of keys) assert.ok(dict[k], `sem EN: ${k}`);
  });
});

const ana = { id: "a1", name: "Ana", groupName: "A" } as Athlete;
const t = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) => translate("pt", key, vars);

describe("Vista da equipa T2", () => {
  const grid = (): Dashboard => {
    const s = set([cell(1, { pct: 2, state: "slower", vsPrevisto: "normal" }), cell(2, { pct: 0, state: "normal", vsPrevisto: "slower" })]);
    s.state = "slower";
    s.statePrevisto = "slower";
    return { athletes: [ana], workouts: [w1], sessions: new Map([["a1|w1", session([s])]]), trends: new Map(), flags: new Map(), judged: new Map(), costBand: new Map(), loading: false };
  };

  it("botão \"vs habitual | vs previsto\", abre em \"vs habitual\"", () => {
    const out = html(createElement(Series, { dashboard: grid(), athletes: [ana], team: true, weekly: false }));
    assert.match(out, /aria-pressed="true"[^>]*>vs habitual</);
    assert.match(out, /aria-pressed="false"[^>]*>vs previsto</);
  });

  it("a escolha guardada: só \"previsto\" muda; um valor desconhecido volta a \"habitual\"", () => {
    assert.equal(modoOf("previsto"), "previsto");
    assert.equal(modoOf("habitual"), "habitual");
    assert.equal(modoOf("x"), "habitual");
    assert.equal(modoOf(null), "habitual");
  });

  it("a leitura de uma série face ao previsto", () => {
    const s = grid().sessions.get("a1|w1")!.sets[0];
    assert.equal(readSet(s, t), "2×100 A2 a 1'30: 1 de 2 mais lentas do que costuma");
    assert.equal(readSet(s, t, "previsto"), "2×100 A2 a 1'30: 1 de 2 mais lentas do que o previsto");
    assert.equal(readSet({ ...s, statePrevisto: null }, t, "previsto"), "2×100 A2 a 1'30: sem previsão");
  });
});
