import assert from "node:assert/strict";
import { test } from "node:test";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import type { RaceRecord } from "@/lib/rankings";
import { EvolutionChart } from "./evolution-chart";

const rec = (id: string, date: string, timeS: number) => ({ id, date, timeS }) as RaceRecord;

const html = (records: RaceRecord[]) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(
        LocaleProvider,
        { initialLocale: "pt" } as ComponentProps<typeof LocaleProvider>,
        createElement(EvolutionChart, { records, onSelect: () => {} }),
      ),
    ),
  );

test("evolução: eixo X proporcional à data, não ao índice", () => {
  const out = html([rec("a", "2026-01-01", 30), rec("b", "2026-01-08", 29.5), rec("c", "2026-07-01", 29)]);
  const cx = [...out.matchAll(/<circle cx="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.equal(cx.length, 3);
  const ratio = (cx[1] - cx[0]) / (cx[2] - cx[0]);
  assert.ok(Math.abs(ratio - 7 / 181) < 0.001, `ratio ${ratio}`);
});

test("evolução: aria-label com o resumo e legenda visível de mais rápido", () => {
  const out = html([rec("a", "2026-01-01", 30), rec("b", "2026-03-01", 29.5)]);
  const label = /aria-label="([^"]+)"/.exec(out)?.[1] ?? "";
  assert.match(label, /2 provas/);
  assert.match(label, /melhor 29,50 a 01\/03\/2026/);
  assert.match(out, /↑ mais rápido/);
});

test("evolução: uma só data fica ao centro", () => {
  for (const records of [[rec("a", "2026-01-01", 30)], [rec("a", "2026-01-01", 30), rec("b", "2026-01-01", 31)]]) {
    const cx = [...html(records).matchAll(/<circle cx="([\d.]+)"/g)].map((m) => Number(m[1]));
    assert.deepEqual(cx, records.map(() => 62 + (720 - 62 - 22) / 2));
  }
});
