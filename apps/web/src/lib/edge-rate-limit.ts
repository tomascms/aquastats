// Per-visitor rate limits at the edge, before a request reaches the API (Cloudflare Rate Limiting bindings in
// wrangler.jsonc). Same tiers and buckets as apps/api core/rate_limit.py, which stays as the second layer: its
// counters live in each serverless instance's memory, these are shared per Cloudflare location.
type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

const BINDINGS: Record<number, string> = {
  10: "RL_10",
  40: "RL_40",
  80: "RL_80",
  120: "RL_120",
  180: "RL_180",
  480: "RL_480",
  600: "RL_600",
  900: "RL_900",
};

export function limitFor(path: string, method: string): number {
  if (path === "/api/v1/auth/refresh") return 180;
  if (path === "/api/v1/client-errors") return 10;
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    if (path.startsWith("/api/v1/auth")) return 80;
    if (path.startsWith("/api/v1/times")) return 900;
    return 480;
  }
  if (path.includes("/auth/join/")) return 40;
  if (path.startsWith("/api/v1/auth")) return 120;
  return 600;
}

export function bucketFor(ip: string, path: string, method: string): string {
  const parts = path.split("/").filter(Boolean);
  const family = parts.length >= 4 ? parts.slice(2, 4).join("/") : (parts[2] ?? "root");
  return `${ip}:${method}:${family}`;
}

/** True when the visitor is over the limit. No binding (local dev, tests) or a limiter error lets the request through. */
export async function overLimit(env: Record<string, unknown>, ip: string, path: string, method: string): Promise<boolean> {
  if (method === "OPTIONS" || path === "/api/v1/health") return false;
  const limiter = env[BINDINGS[limitFor(path, method)]] as Limiter | undefined;
  if (!limiter) return false;
  try {
    return !(await limiter.limit({ key: bucketFor(ip, path, method) })).success;
  } catch {
    return false;
  }
}
