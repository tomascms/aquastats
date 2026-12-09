/**
 * Aquastats' own document reader, on Workers AI in our Cloudflare account.
 *
 * POST / with header `x-aquastats-key` and JSON { pdf: base64, system: string, schema: JSONSchema }.
 * The PDF is converted to Markdown (tables kept), then an open model fills the schema.
 * Returns { markdown, data } — the API checks every value against the Markdown.
 */

interface Env {
  AI: Ai;
  AI_KEY: string;
  // Daily API jobs and the warm-up ping (wrangler.jsonc triggers); empty = the job is skipped.
  API_URL?: string;
  EDGE_AUTH_TOKEN?: string;
  CRON_SECRET?: string;
}

// Cron expression (UTC) → API job. The ping keeps a Vercel instance warm without touching the database (Neon's
// free compute hours would not last a month awake). `log`: the API's answer goes to the Worker logs (the network
// training's trained/n/seconds, to watch its time against Vercel's 300 s); the others' answers may carry account ids.
export const JOBS: Record<string, { path: string; method: "GET" | "POST"; cron: boolean; log?: true }> = {
  "*/5 * * * *": { path: "/api/v1/health", method: "GET", cron: false },
  "0 2 * * *": { path: "/api/v1/auth/internal/backup-branch", method: "POST", cron: true },
  "0 3 * * *": { path: "/api/v1/auth/internal/retention", method: "POST", cron: true },
  "30 3 * * *": { path: "/api/v1/auth/internal/rede-train", method: "POST", cron: true, log: true },
};

export async function runJob(schedule: string, env: Env, fetcher: typeof fetch = fetch): Promise<number | null> {
  const job = JOBS[schedule];
  const api = (env.API_URL ?? "").replace(/\/$/, "");
  const edge = (env.EDGE_AUTH_TOKEN ?? "").trim();
  const cronKey = (env.CRON_SECRET ?? "").trim();
  if (!job || !api || !edge || (job.cron && !cronKey)) return null;
  const headers: Record<string, string> = { "x-edge-auth": edge, Origin: "https://aquastats.net" };
  if (job.cron) headers["x-cron-key"] = cronKey;
  const response = await fetcher(`${api}${job.path}`, { method: job.method, headers });
  const answer = job.log ? ` ${(await response.text().catch(() => "")).slice(0, 500)}` : "";
  if (!response.ok) console.error(`job ${job.path}: ${response.status}${answer}`);
  else if (job.log) console.log(`job ${job.path}: ${response.status}${answer}`);
  return response.status;
}

const MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/openai/gpt-oss-120b"] as const;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_MARKDOWN = 60_000;

function same(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function parse(output: unknown): Record<string, unknown> | null {
  // Workers AI models answer either { response } or the OpenAI shape { choices: [{ message: { content } }] }.
  const openai = (output as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content;
  const raw = openai ?? (output as { response?: unknown })?.response ?? output;
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw !== "string") return null;
  const match = raw.match(/\{[\s\S]*\}/);
  try {
    return match ? (JSON.parse(match[0]) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runJob(controller.cron, env).then(() => undefined));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "POST") return new Response("Not found", { status: 404 });
    // Fail closed: without a configured AI_KEY nobody gets in.
    const expected = (env.AI_KEY ?? "").trim();
    if (!expected || !same((request.headers.get("x-aquastats-key") ?? "").trim(), expected)) return new Response("Forbidden", { status: 403 });

    let body: { pdf?: string; text?: string; system?: string; schema?: unknown; models?: string[] };
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "bad json" }, { status: 400 });
    }
    if ((!body.pdf && !body.text) || !body.system || !body.schema) return Response.json({ error: "missing fields" }, { status: 400 });
    let markdown = "";
    if (body.pdf) {
      const bytes = Uint8Array.from(atob(body.pdf), (c) => c.charCodeAt(0));
      if (bytes.byteLength > MAX_PDF_BYTES) return Response.json({ error: "too large" }, { status: 413 });
      const converted = await env.AI.toMarkdown([{ name: "document.pdf", blob: new Blob([bytes], { type: "application/pdf" }) }]);
      const first = Array.isArray(converted) ? converted[0] : converted;
      markdown = first && "data" in first && typeof first.data === "string" ? first.data.slice(0, MAX_MARKDOWN) : "";
    }
    // The Markdown keeps tables but can miss whole pages; the caller's plain extraction has every word.
    const plain = (body.text ?? "").slice(0, MAX_MARKDOWN);
    if (!markdown.trim() && !plain.trim()) return Response.json({ error: "no text" }, { status: 422 });

    // Only our own models: the key must not open every Workers AI model (and its cost) to whoever holds it.
    const allowed = (body.models ?? []).filter((m): m is (typeof MODELS)[number] => (MODELS as readonly string[]).includes(m));
    const models = allowed.length ? allowed.slice(0, 3) : [...MODELS];
    for (const model of models) {
      try {
        const output = await env.AI.run(model, {
          messages: [
            { role: "system", content: body.system },
            {
              role: "user",
              content:
                "Fill EVERY field of this JSON schema that the document states (null only when it truly does not say):\n" +
                JSON.stringify((body.schema as { schema?: unknown }).schema ?? body.schema) +
                (markdown ? `\n\nDocument, reading 1 (PDF to Markdown, keeps tables, may miss pages):\n\n${markdown}` : "") +
                `\n\nDocument${markdown ? ", reading 2 (plain text of every page, tables flattened)" : ""}:\n\n${plain}\n\nAnswer with the JSON object only.`,
            },
          ],
          response_format: { type: "json_object" },
          temperature: 0,
          max_tokens: 8000,
        } as never);
        const data = parse(output);
        if (data) return Response.json({ model, markdown, data });
      } catch (error) {
        console.warn(`${model} failed`, String(error).slice(0, 200));
      }
    }
    return Response.json({ error: "models failed", markdown }, { status: 502 });
  },
} satisfies ExportedHandler<Env>;
