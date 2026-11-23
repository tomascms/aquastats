"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import { ChartFrame, TipTarget } from "./chart-tip";
import { STATE_FILL } from "./legend";

const MAX_W = 900;
const MIN_W = 280;
const ML = 92;
const MR = 16;
const ROW = 26;
const TOP = 32;
const NOISE = 1;

const pctLabel = (value: number) => `${String(Math.abs(value)).replace(".", ",")} %`;

/** One row per athlete, one dot per rep at its % against the reference (faster left); beyond ±limit sits on the limit. */
export function RepDots({
  label,
  rows,
  limit,
}: {
  label: string;
  rows: { id: string; label: string; points: { pct: number; state: RepState; late: boolean; tip: string[] }[] }[];
  limit: number;
}) {
  const t = useT();
  // As wide as the card (a phone shows both sides of "igual" without scrolling); 900 until measured.
  const [W, setW] = useState(MAX_W);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(MIN_W, Math.min(MAX_W, Math.floor(entry.contentRect.width)))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const H = TOP + rows.length * ROW + 4;
  const x = (pct: number) => ML + ((Math.max(-limit, Math.min(limit, pct)) + limit) / (2 * limit)) * (W - ML - MR);
  const ticks = [-limit, -limit / 2, 0, limit / 2, limit];
  const table = (
    <tbody>
      {rows.map((row) => (
        <tr key={row.id}>
          <th>{row.label}</th>
          {row.points.map((point, i) => (
            <td key={i}>{point.tip.join(" · ")}</td>
          ))}
        </tr>
      ))}
    </tbody>
  );
  return (
    <div ref={box}>
      <ChartFrame width={W} height={H} label={label} table={table}>
        <rect x={x(-NOISE)} y={TOP - 4} width={x(NOISE) - x(-NOISE)} height={H - TOP + 4} fill="var(--ink-2)" />
        <line x1={x(0)} x2={x(0)} y1={TOP - 4} y2={H} stroke="var(--line-strong)" />
        <text x={x(-limit)} y={11} fontSize={10.5} fill="var(--mute)">
          ◀ {t("mais rápido")}
        </text>
        <text x={x(limit)} y={11} textAnchor="end" fontSize={10.5} fill="var(--mute)">
          {t("mais lento")} ▶
        </text>
        {ticks.map((tick) => (
          <text key={tick} x={x(tick)} y={25} textAnchor="middle" fontSize={10} fill="var(--mute)">
            {tick ? pctLabel(tick) : t("igual")}
          </text>
        ))}
        {rows.map((row, r) => {
          const cy = TOP + r * ROW + ROW / 2;
          return (
            <g key={row.id}>
              <text x={0} y={cy + 4} fontSize={12} fill="var(--mist)">
                {row.label.length > 14 ? `${row.label.slice(0, 13)}…` : row.label}
              </text>
              {row.points.map((point, i) => (
                <TipTarget key={i} tip={point.tip} hit={{ x: x(point.pct) - 5, y: cy - 5, width: 10, height: 10 }}>
                  <circle cx={x(point.pct)} cy={cy} r={4.5} fill={STATE_FILL[point.state]} stroke={point.late ? "var(--slower)" : "#fff"} strokeWidth={2} />
                </TipTarget>
              ))}
            </g>
          );
        })}
      </ChartFrame>
    </div>
  );
}
