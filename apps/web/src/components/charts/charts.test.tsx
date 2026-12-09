import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ComponentProps, createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import { COST_LEVELS } from "@/lib/training-cost";
import { ChartFrame, TipTarget } from "./chart-tip";
import { CostScale } from "./cost-scale";
import { HeatGrid } from "./heat-grid";
import { RepDots } from "./rep-dots";
import { Sparkline } from "./sparkline";
import { StackedBars } from "./stacked-bars";
import { VisitRange } from "./visit-range";

const html = (element: ReactElement) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(LocaleProvider, { initialLocale: "pt" } as ComponentProps<typeof LocaleProvider>, element),
    ),
  );
const numbers = (out: string, re: RegExp) => [...out.matchAll(re)].map((m) => Number(m[1]));
/** Marks only: the transparent touch areas carry class="hit". */
const marks = (out: string) => out.replace(/<rect class="hit"[^>]*>/g, "");

describe("peças de gráfico", () => {
  it("HeatGrid desenha uma célula por valor e nada nas células vazias", () => {
    const out = html(
      createElement(HeatGrid, {
        label: "Custo",
        rows: [
          { id: "a", label: "Ana" },
          { id: "b", label: "Rui" },
        ],
        cols: ["1", "2", "3"].map((id) => ({ id, label: `d${id}` })),
        cell: (row, col) => (row === "b" && col === "3" ? null : { text: `${row}${col}`, fill: "var(--cost-1)", light: false, tip: [`${row}${col}`] }),
      }),
    );
    assert.equal((marks(out).match(/rx="5"/g) ?? []).length, 5);
    for (const text of ["a1", "a2", "a3", "b1", "b2"]) assert.match(out, new RegExp(`>${text}</text>`));
    assert.doesNotMatch(out, />b3<\/text>/);
  });

  it("HeatGrid não sobrepõe os nomes das colunas estreitas (a tooltip diz cada uma)", () => {
    const grid = (n: number) =>
      html(
        createElement(HeatGrid, {
          label: "Custo",
          rows: [{ id: "a", label: "Ana" }],
          cols: Array.from({ length: n }, (_, i) => ({ id: `${i}`, label: `${10 + i}/10`, sub: i % 2 ? "tarde" : "manhã" })),
          cell: () => null,
        }),
      );
    const xs = numbers(grid(40), /<text x="([\d.]+)" y="13"/g);
    assert.ok(xs.length > 1 && xs.length < 40, `${xs.length}`);
    assert.ok(xs.every((x, i) => i === 0 || x - xs[i - 1] >= 34), xs.join(" "));
    assert.doesNotMatch(grid(40), />manhã<\/text>/);
    const wide = grid(6);
    assert.equal(numbers(wide, /<text x="([\d.]+)" y="13"/g).length, 6);
    assert.equal((wide.match(/>manhã<\/text>/g) ?? []).length, 3);
  });

  it("TipTarget é focável e diz as linhas da tooltip", () => {
    const out = html(createElement(ChartFrame, { width: 10, height: 10, label: "x", table: null }, createElement(TipTarget, { tip: ["7,7", "Ana"] }, createElement("circle"))));
    assert.match(out, /tabindex="0"/);
    assert.match(out, /aria-label="7,7 · Ana"/);
  });

  it("StackedBars: barras com 26 px no máximo e topo arredondado de 4 px", () => {
    const out = html(
      createElement(StackedBars, {
        label: "Custo",
        cols: [{ id: "1", label: "seg" }],
        stack: () => [
          { key: "A2", value: 3, fill: "var(--zone-a2)" },
          { key: "A3", value: 4, fill: "var(--zone-a3)" },
        ],
        yMax: 10,
        yTicks: [0, 5, 10],
        yFormat: String,
        tip: () => ["7"],
      }),
    );
    const widths = numbers(marks(out), /<rect[^>]* width="([\d.]+)"/g);
    assert.ok(widths.length > 0 && widths.every((w) => w <= 26), `${widths}`);
    const top = /<path d="M([\d.]+),[\d.]+V[\d.]+Q[\d.]+,[\d.]+ ([\d.]+),/.exec(out);
    assert.ok(top && Math.abs(Number(top[2]) - Number(top[1]) - 4) < 1e-9);
  });

  it("RepDots: valores além do limite ficam no limite", () => {
    const point = (pct: number) => ({ pct, state: "slower" as const, late: false, tip: [`${pct}`] });
    const at = (pct: number) => numbers(html(createElement(RepDots, { label: "x", rows: [{ id: "a", label: "Ana", points: [point(pct)] }], limit: 5 })), /<circle cx="([\d.]+)"/g)[0];
    assert.equal(at(9), at(5));
    assert.ok(at(4) < at(5));
    const out = html(createElement(RepDots, { label: "x", rows: [], limit: 5 }));
    assert.match(out, /mais rápido/);
    assert.match(out, /mais lento/);
  });

  it("CostScale mostra os 5 níveis de 2 em 2 pontos", () => {
    const out = html(createElement(CostScale, { coloured: true }));
    for (let i = 0; i < 5; i += 1) assert.match(out, new RegExp(`${i * 2} a ${i * 2 + 2}</b>${COST_LEVELS[i]}`));
  });

  it("ChartFrame tem a tabela com os mesmos valores, só para leitores de ecrã", () => {
    const out = html(createElement(ChartFrame, { width: 10, height: 10, label: "x", table: createElement("tbody") }, null));
    assert.match(out, /<table class="sr-only">/);
  });

  it("VisitRange: mais rápido em cima", () => {
    const out = html(
      createElement(VisitRange, {
        label: "x",
        visits: [
          { label: "1/10", bestS: 70, worstS: 72, bestWritten: "1:10,0", worstWritten: "1:12,0", tip: ["70"] },
          { label: "8/10", bestS: 68, worstS: 71, bestWritten: "1:08,0", worstWritten: "1:11,0", tip: ["68"] },
        ],
      }),
    );
    const [first, second] = numbers(out, /<circle cx="[\d.]+" cy="([\d.]+)"/g);
    assert.ok(second < first);
    // Training times in tenths, with a comma (spec, Global Constraint).
    assert.ok(out.includes("<td>1:10,0</td>") && out.includes("1:08,0"), out);
    assert.ok(!/\d\.\d s|\d:\d\d\.\d/.test(out));
  });

  it("Sparkline: faixa só com faixa; o ponto fora do normal fica marcado", () => {
    const values = [8, 8, 6, 8];
    const bare = html(createElement(Sparkline, { label: "Sono", values, band: null, flagged: [] }));
    assert.doesNotMatch(bare, /var\(--pool-soft\)/);
    assert.doesNotMatch(bare, /var\(--slower\)/);
    const out = html(createElement(Sparkline, { label: "Sono", values, band: { lo: 7, hi: 9 }, flagged: [2] }));
    assert.match(out, /var\(--pool-soft\)/);
    const cx = numbers(out, /<circle cx="([\d.]+)"/g);
    const flagged = numbers(out, /<circle cx="([\d.]+)"[^>]*fill="var\(--slower\)"/g);
    assert.deepEqual(flagged, [cx[2]]);
  });
});
