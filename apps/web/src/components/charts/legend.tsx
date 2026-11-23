import type { RepState } from "@/lib/explained-times";
import type { ZoneGroup } from "@/lib/training-cost";

/** Zones in one blue ramp, light to dark (spec 5). Tokens in globals.css. */
export const ZONE_FILL: Record<ZoneGroup, string> = { leve: "var(--zone-leve)", A2: "var(--zone-a2)", A3: "var(--zone-a3)", alta: "var(--zone-alta)" };
export const GYM_FILL = "var(--gym)";
export const EXTRA_FILL = "var(--slower)";
/** Cost levels 0–2 … 8–10. */
export const COST_FILL = ["var(--cost-1)", "var(--cost-2)", "var(--cost-3)", "var(--cost-4)", "var(--cost-5)"];
/** Relative ramp, t in 0–1 (weekly sums and metres, which pass 10): pale to deep blue. */
export function shade(t: number): string {
  const a = [0xee, 0xf4, 0xfb];
  const b = [0x15, 0x48, 0x87];
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * Math.min(1, Math.max(0, t)))).join(",")})`;
}
/** Faster blue, normal grey, slower orange (always with a word next to it). */
export const STATE_FILL: Record<RepState, string> = { faster: "var(--faster)", normal: "var(--line-strong)", slower: "var(--slower)" };

export function Legend({ items }: { items: { label: string; fill: string; shape?: "square" | "dot" }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <i className={`inline-block size-2.5 ${item.shape === "dot" ? "rounded-full" : "rounded-sm"}`} style={{ background: item.fill }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}
