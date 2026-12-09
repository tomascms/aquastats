"use client";

import { useT } from "@/i18n/provider";
import { clock } from "@/lib/race-story";
import { ChartFrame, TipTarget } from "./chart-tip";

const W = 760;
const H = 200;
const ML = 56;
const MR = 8;
const MT = 22;
const MB = 26;

/** One visit of a kind of set per column: a line from the best rep to the worst, a dot on the best; faster on top. */
export function VisitRange({ label, visits }: { label: string; visits: { label: string; bestS: number; worstS: number; bestWritten: string; worstWritten: string; tip: string[] }[] }) {
  const t = useT();
  const lo = Math.min(...visits.map((visit) => visit.bestS));
  const hi = Math.max(...visits.map((visit) => visit.worstS));
  const pad = (hi - lo) * 0.1 || 0.5;
  const ih = H - MT - MB;
  const y = (s: number) => MT + ((s - lo + pad) / (hi - lo + 2 * pad)) * ih;
  const step = (W - ML - MR) / Math.max(visits.length, 1);
  const table = (
    <tbody>
      {visits.map((visit, i) => (
        <tr key={i}>
          <th>{visit.label}</th>
          <td>{visit.bestWritten}</td>
          <td>{visit.worstWritten}</td>
        </tr>
      ))}
    </tbody>
  );
  return (
    <ChartFrame width={W} height={H} label={label} table={table}>
      <text x={0} y={12} fontSize={10.5} fill="var(--mute)">
        ▲ {t("mais rápido")}
      </text>
      {[lo, (lo + hi) / 2, hi].map((s) => (
        <g key={s}>
          <line x1={ML} x2={W - MR} y1={y(s)} y2={y(s)} stroke="var(--ink-2)" />
          <text x={ML - 6} y={y(s) + 4} textAnchor="end" fontSize={11} fill="var(--mute)">
            {clock(s)}
          </text>
        </g>
      ))}
      {visits.map((visit, i) => {
        const cx = ML + step * i + step / 2;
        return (
          <TipTarget key={i} tip={visit.tip} hit={{ x: cx - step / 2, y: MT, width: step, height: ih }}>
            <text x={cx} y={H - 7} textAnchor="middle" fontSize={11} fill="var(--mute)">
              {visit.label}
            </text>
            <line x1={cx} x2={cx} y1={y(visit.bestS)} y2={y(visit.worstS)} stroke="var(--line-strong)" strokeWidth={2} strokeLinecap="round" />
            <circle cx={cx} cy={y(visit.bestS)} r={4.5} fill="var(--aqua)" stroke="#fff" strokeWidth={2} />
          </TipTarget>
        );
      })}
    </ChartFrame>
  );
}
