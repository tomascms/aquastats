"use client";

import { ChartFrame, TipTarget } from "./chart-tip";

const W = 760;
const H = 250;
const ML = 46;
const MT = 12;
const MB = 26;
const MAX_BAR = 26;
const MAX_LABELS = 12;

/** Bars stacked bottom-up per column (cost by zone, gym, extra effort), with an optional "o costume" band. */
export function StackedBars({
  label,
  cols,
  stack,
  yMax,
  yTicks,
  yFormat,
  rightLabels,
  band,
  tip,
  onCol,
}: {
  label: string;
  cols: { id: string; label: string }[];
  stack: (colId: string) => { key: string; value: number; fill: string }[];
  yMax: number;
  yTicks: number[];
  yFormat: (v: number) => string;
  rightLabels?: { at: number; text: string }[];
  band?: { lo: number; hi: number } | null;
  tip: (colId: string) => string[];
  onCol?: (id: string) => void;
}) {
  const mr = rightLabels?.length ? 104 : 8;
  const iw = W - ML - mr;
  const ih = H - MT - MB;
  const step = iw / Math.max(cols.length, 1);
  const bw = Math.min(MAX_BAR, step * 0.62);
  const y = (v: number) => MT + ih - (Math.min(Math.max(v, 0), yMax) / yMax) * ih;
  const every = Math.ceil(cols.length / MAX_LABELS);
  const table = (
    <tbody>
      {cols.map((col) => (
        <tr key={col.id}>
          <th>{col.label}</th>
          <td>{tip(col.id).join(" · ")}</td>
        </tr>
      ))}
    </tbody>
  );
  return (
    <ChartFrame width={W} height={H} label={label} table={table}>
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={ML} x2={W - mr} y1={y(t)} y2={y(t)} stroke="var(--ink-2)" />
          <text x={ML - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--mute)">
            {yFormat(t)}
          </text>
        </g>
      ))}
      {rightLabels?.map((item) => (
        <text key={item.text} x={W - mr + 10} y={y(item.at) + 4} fontSize={11} fill="var(--mute)">
          {item.text}
        </text>
      ))}
      {band && <rect x={ML} y={y(band.hi)} width={iw} height={Math.max(y(band.lo) - y(band.hi), 1)} fill="var(--pool-soft)" />}
      {cols.map((col, i) => {
        const cx = ML + step * i + step / 2;
        const X = cx - bw / 2;
        const parts = stack(col.id).filter((part) => part.value > 0);
        let acc = 0;
        return (
          <TipTarget key={col.id} tip={tip(col.id)} onSelect={onCol && (() => onCol(col.id))} hit={{ x: ML + step * i, y: MT, width: step, height: ih }}>
            {i % every === 0 && (
              <text x={cx} y={H - 7} textAnchor="middle" fontSize={11} fill="var(--mute)">
                {col.label}
              </text>
            )}
            {parts.map((part, j) => {
              const y1 = y(acc + part.value);
              // 2 px gap above the segment below; the bottom one sits on the baseline.
              const g = Math.max(y(acc) - y1 - (j > 0 ? 2 : 0), 1);
              acc += part.value;
              const r = j === parts.length - 1 ? Math.min(4, g) : 0;
              return r ? (
                <path
                  key={part.key}
                  d={`M${X},${y1 + g}V${y1 + r}Q${X},${y1} ${X + r},${y1}H${X + bw - r}Q${X + bw},${y1} ${X + bw},${y1 + r}V${y1 + g}Z`}
                  fill={part.fill}
                />
              ) : (
                <rect key={part.key} x={X} y={y1} width={bw} height={g} fill={part.fill} />
              );
            })}
          </TipTarget>
        );
      })}
    </ChartFrame>
  );
}
