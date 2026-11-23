"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";

type Tip = { lines: string[]; x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

const ShowTip = createContext<(tip: Tip | null) => void>(() => {});
const MIN_HIT = 24;
const TIP_W = 300;

/**
 * An SVG chart in its own horizontal scroll, with one tooltip layer and the same values as a table for screen readers
 * (spec 5: the table is the accessible alternative to the chart).
 */
export function ChartFrame({ width, height, label, children, table }: { width: number; height: number; label: string; children?: ReactNode; table: ReactNode }) {
  const [tip, setTip] = useState<Tip | null>(null);
  return (
    <div className="relative">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={label} className="block max-w-none select-none">
          <ShowTip.Provider value={setTip}>{children}</ShowTip.Provider>
        </svg>
      </div>
      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[60] max-w-[300px] rounded-xl border border-line bg-panel px-3 py-2 text-[12.5px] leading-snug text-mute shadow-[var(--shadow-raise)]"
          style={{ left: Math.max(8, Math.min(tip.x + 12, window.innerWidth - TIP_W - 8)), top: tip.y + 12 }}
        >
          {tip.lines.map((line, i) =>
            i === 0 ? (
              <b key={i} className="block text-sm font-semibold text-mist">
                {line}
              </b>
            ) : (
              <span key={i} className="block">
                {line}
              </span>
            ),
          )}
        </div>
      )}
      <table className="sr-only">
        <caption>{label}</caption>
        {table}
      </table>
    </div>
  );
}

/**
 * One mark with a tooltip: on mouse hover, on focus (keyboard) and on touch, where the first tap shows the tooltip and
 * the second opens. Enter or click calls onSelect. `hit` is the mark's box; the touch area grows to at least 24×24.
 */
export function TipTarget({ tip, onSelect, hit, children }: { tip: string[]; onSelect?: () => void; hit?: Box; children?: ReactNode }) {
  const show = useContext(ShowTip);
  const touch = useRef(false);
  const shown = useRef(false);
  const at = (x: number, y: number) => {
    shown.current = true;
    show({ lines: tip, x, y });
  };
  const hide = () => {
    shown.current = false;
    show(null);
  };
  const w = hit ? Math.max(hit.width, MIN_HIT) : 0;
  const h = hit ? Math.max(hit.height, MIN_HIT) : 0;
  return (
    <g
      tabIndex={0}
      role={onSelect ? "button" : "img"}
      aria-label={tip.join(" · ")}
      className={`outline-none focus-visible:[&>.hit]:stroke-aqua ${onSelect ? "cursor-pointer" : ""}`}
      onPointerDown={(event) => (touch.current = event.pointerType !== "mouse")}
      onMouseMove={(event) => !touch.current && at(event.clientX, event.clientY)}
      onMouseLeave={() => !touch.current && hide()}
      onFocus={(event) => {
        if (touch.current) return;
        const box = event.currentTarget.getBoundingClientRect();
        at(box.right, box.top);
      }}
      onBlur={() => {
        touch.current = false;
        hide();
      }}
      onClick={(event) => {
        if (touch.current && !shown.current) return at(event.clientX, event.clientY);
        onSelect?.();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") hide();
        else if (onSelect && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      {children}
      {hit && <rect className="hit" x={hit.x + hit.width / 2 - w / 2} y={hit.y + hit.height / 2 - h / 2} width={w} height={h} rx={4} fill="transparent" strokeWidth={2} />}
    </g>
  );
}
