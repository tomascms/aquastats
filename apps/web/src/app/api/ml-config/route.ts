/*
 * Runtime switch for the prediction model (no rebuild needed: `wrangler secret put` and the next
 * request sees it).
 *   ML_REDE = "off"  → the network model's layer is off: the screens show the base (spec §6.3).
 */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ rede: process.env.ML_REDE !== "off" }, { headers: { "cache-control": "no-store" } });
}
