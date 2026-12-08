/*
 * Runtime switches for the prediction models (no rebuild needed: `wrangler secret put` and the next
 * request sees it).
 *   ML_CHAMPION = "atual" | "estado"  → which model the coach sees; unset = the build's default.
 *                                      Setting it to "atual" is the kill switch: immediate revert.
 *   ML_SHADOW   = "off"              → stop recording the challengers' predictions in shadow (v3.0 included).
 *   ML_YEAR_ANCHORS = "on"           → year-ahead forecasts use the seasonal anchors (v1.ts, shadow only).
 *   ML_REDE     = "off"              → the network model's layer is off: the screens show the base (spec §6.3).
 */
export const dynamic = "force-dynamic";

export function GET() {
  const value = process.env.ML_CHAMPION;
  const champion = value === "estado" || value === "atual" ? value : null;
  return Response.json({ champion, shadow: process.env.ML_SHADOW !== "off", yearAnchors: process.env.ML_YEAR_ANCHORS === "on", rede: process.env.ML_REDE !== "off" }, { headers: { "cache-control": "no-store" } });
}
