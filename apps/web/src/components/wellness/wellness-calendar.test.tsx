import assert from "node:assert/strict";
import { test } from "node:test";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import { todayIso } from "@/lib/dates";
import type { Athlete, WellnessEntry } from "@/lib/types";
import { dayEntry, WellnessCalendar } from "./wellness-calendar";

// The editable calendar opens today's form, so today's entry drives what the form shows.
const form = (entry: WellnessEntry | null) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(
        LocaleProvider,
        { initialLocale: "pt" } as ComponentProps<typeof LocaleProvider>,
        createElement(WellnessCalendar, { athlete: { id: "a1", wellness: entry ? [entry] : [] } as unknown as Athlete, editable: true }),
      ),
    ),
  );

test("ginásio antes/depois só aparece com um tipo de ginásio marcado", () => {
  assert.doesNotMatch(form(null), /Antes do treino/);
  assert.doesNotMatch(form({ date: todayIso(), sleepHours: 8, gym: null }), /Depois do treino/);
  const html = form({ date: todayIso(), sleepHours: 8, gym: "strength" });
  assert.match(html, /Antes do treino/);
  assert.match(html, /Depois do treino/);
  assert.doesNotMatch(html, /aria-pressed="true"[^>]*>Antes do treino/);
});

test("o gymWhen gravado vem marcado no formulário", () => {
  const html = form({ date: todayIso(), sleepHours: null, gym: "mobility", gymWhen: "after" });
  assert.match(html, /aria-pressed="true"[^>]*>Depois do treino/);
  assert.match(html, /aria-pressed="false"[^>]*>Antes do treino/);
});

test("limpar o tipo de ginásio limpa o antes/depois que ficou escolhido", () => {
  const fields = { sleep: "7,5", gym: "strength" as const, gymWhen: "after" as const, recovery: 4, rpe: 6 };
  assert.deepEqual(dayEntry("2026-11-19", fields), { date: "2026-11-19", sleepHours: 7.5, gym: "strength", gymWhen: "after", recovery: 4, rpe: 6 });
  assert.equal(dayEntry("2026-11-19", { ...fields, gym: null }).gymWhen, null);
});
