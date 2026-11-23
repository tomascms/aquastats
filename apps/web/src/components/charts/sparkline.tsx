"use client";

import { ChartFrame, TipTarget } from "./chart-tip";

/** A small line with the athlete's normal shaded and the points outside it marked (Fora do normal). */
export function Sparkline({
  label,
  values,
  band,
  flagged,
  tips,
  small = false,
}: {
  label: string;
  values: (number | null)[];
  band: { lo: number; hi: number } | null;
  flagged: number[];
  tips?: string[][];
  small?: boolean;
}) {
  const W = small ? 88 : 400;
  const H = small ? 28 : 48;
  const known = values.filter((value): value is number => value != null);
  let lo = Math.min(...known, band?.lo ?? Infinity);
  let hi = Math.max(...known, band?.hi ?? -Infinity);
  const pad = (hi - lo) * 0.1 || 1;
  lo -= pad;
  hi += pad;
  const x = (i: number) => 4 + (i * (W - 8)) / Math.max(values.length - 1, 1);
  const y = (v: number) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6);
  const path = values
    .map((value, i) => (value == null ? null : `${x(i)},${y(value)}`))
    .filter(Boolean)
    .map((point, i) => `${i ? "L" : "M"}${point}`)
    .join("");
  const table = (
    <tbody>
      {values.map((value, i) => (
        <tr key={i}>
          <td>{tips?.[i]?.join(" · ") ?? value ?? "—"}</td>
        </tr>
      ))}
    </tbody>
  );
  if (!known.length) return null;
  return (
    <ChartFrame width={W} height={H} label={label} table={table}>
      {band && <rect x={0} width={W} y={y(band.hi)} height={Math.max(y(band.lo) - y(band.hi), 1)} rx={3} fill="var(--pool-soft)" />}
      <path d={path} fill="none" stroke="var(--zone-leve)" strokeWidth={1.5} />
      {values.map((value, i) => {
        if (value == null) return null;
        const out = flagged.includes(i);
        const dot = <circle cx={x(i)} cy={y(value)} r={out ? (small ? 3.5 : 4.5) : small ? 2.3 : 3} fill={out ? "var(--slower)" : "var(--aqua)"} stroke="#fff" strokeWidth={1} />;
        return tips?.[i] ? (
          <TipTarget key={i} tip={tips[i]} hit={{ x: x(i) - 7, y: 0, width: 14, height: H }}>
            {dot}
          </TipTarget>
        ) : (
          <g key={i}>{dot}</g>
        );
      })}
    </ChartFrame>
  );
}
