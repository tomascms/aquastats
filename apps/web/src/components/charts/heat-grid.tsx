"use client";

import { shortLabel } from "@/lib/labels";
import { ChartFrame, TipTarget } from "./chart-tip";

type Cell = { text: string; fill: string; light: boolean; tip: string[] };

const ML = 92;
const TOP = 32;
const ROW = 28;
/** Room a column name needs ("27/10" at 11 px, "manhã" at 10 px). */
const LABEL_W = 34;
/** Narrow columns: name every step-th one so the names never overlap; the tooltip still names each column. */
export const labelStep = (cw: number) => Math.ceil(LABEL_W / cw);

/** Rows × columns of squares with a value (team cost grid). A null cell draws nothing. */
export function HeatGrid({
  label,
  rows,
  cols,
  cell,
  onRow,
  onCol,
  rowEnd,
  min = 20,
}: {
  label: string;
  rows: { id: string; label: string }[];
  cols: { id: string; label: string; sub?: string }[];
  cell: (rowId: string, colId: string) => Cell | null;
  onRow?: (id: string) => void;
  onCol?: (id: string) => void;
  /** Short text after the last column (e.g. "9 de 10"). */
  rowEnd?: (rowId: string) => string;
  /** Narrowest column. */
  min?: number;
}) {
  const cw = Math.max(min, Math.min(60, 920 / Math.max(cols.length, 1)));
  const step = labelStep(cw);
  const width = ML + cols.length * cw + (rowEnd ? 64 : 8);
  const height = TOP + rows.length * ROW + 4;
  const table = (
    <>
      <thead>
        <tr>
          <th />
          {cols.map((col) => (
            <th key={col.id}>{[col.label, col.sub].filter(Boolean).join(" ")}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <th>{row.label}</th>
            {cols.map((col) => (
              <td key={col.id}>{cell(row.id, col.id)?.text ?? ""}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </>
  );
  return (
    <ChartFrame width={width} height={height} label={label} table={table}>
      {cols.map((col, i) => {
        const x = ML + i * cw + cw / 2;
        return (
          <TipTarget key={col.id} tip={[col.label, ...(col.sub ? [col.sub] : [])]} onSelect={onCol && (() => onCol(col.id))} hit={{ x: x - cw / 2, y: 0, width: cw, height: TOP - 2 }}>
            {i % step === 0 && (
              <text x={x} y={13} textAnchor="middle" fontSize={11} fill="var(--mute)">
                {col.label}
              </text>
            )}
            {col.sub && step === 1 && (
              <text x={x} y={26} textAnchor="middle" fontSize={10} fill="var(--mute)">
                {col.sub}
              </text>
            )}
          </TipTarget>
        );
      })}
      {rows.map((row, r) => {
        const y0 = TOP + r * ROW;
        return (
          <g key={row.id}>
            <TipTarget tip={[row.label]} onSelect={onRow && (() => onRow(row.id))} hit={{ x: 0, y: y0, width: ML - 4, height: ROW }}>
              {/* Long names are shortened on screen; the mark's name is the full one. */}
              <text x={0} y={y0 + ROW / 2 + 4} fontSize={12} fill="var(--mist)" aria-hidden="true">
                {shortLabel(row.label)}
              </text>
            </TipTarget>
            {cols.map((col, i) => {
              const c = cell(row.id, col.id);
              if (!c) return null;
              const x0 = ML + i * cw;
              return (
                <TipTarget key={col.id} tip={c.tip} onSelect={onCol && (() => onCol(col.id))} hit={{ x: x0, y: y0, width: cw, height: ROW }}>
                  <rect x={x0 + 2} y={y0 + 2} width={cw - 4} height={ROW - 4} rx={5} fill={c.fill} />
                  {cw >= 34 && (
                    <text x={x0 + cw / 2} y={y0 + ROW / 2 + 4} textAnchor="middle" fontSize={11} fill={c.light ? "#fff" : "var(--mist)"} pointerEvents="none">
                      {c.text}
                    </text>
                  )}
                </TipTarget>
              );
            })}
            {rowEnd && (
              <text x={ML + cols.length * cw + 6} y={y0 + ROW / 2 + 4} fontSize={11.5} fill="var(--mute)">
                {rowEnd(row.id)}
              </text>
            )}
          </g>
        );
      })}
    </ChartFrame>
  );
}
