// Run from apps/web: npx tsx --test ../ai-worker/src/index.test.ts (the worker has no package.json of its own).
import assert from "node:assert/strict";
import { test } from "node:test";

import worker from "./index";

const call = (key: string | undefined, sent: string) =>
  worker.fetch(
    new Request("https://ai.test/", { method: "POST", headers: { "x-aquastats-key": sent }, body: "{}" }),
    { AI_KEY: key } as never,
  );

test("recusa quando AI_KEY falta (falha fechado)", async () => {
  for (const missing of [undefined, "", "  "]) {
    assert.equal((await call(missing, "")).status, 403);
    assert.equal((await call(missing, "qualquer")).status, 403);
  }
});

test("com AI_KEY certa passa a autenticação", async () => {
  assert.equal((await call("k".repeat(32), "k".repeat(32))).status, 400); // bad json/missing fields, not 403
});

test("jobs agendados chamam a API com x-edge-auth e, nos diários, x-cron-key", async () => {
  const { runJob } = await import("./index");
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response("{}"))) as typeof fetch;
  const env = { API_URL: "https://api.test/", EDGE_AUTH_TOKEN: "edge", CRON_SECRET: "cron" } as never;
  assert.equal(await runJob("0 3 * * *", env, fetcher), 200);
  assert.equal(await runJob("*/5 * * * *", env, fetcher), 200);
  assert.equal(calls[0].url, "https://api.test/api/v1/auth/internal/retention");
  assert.deepEqual(calls[0].init.headers, { "x-edge-auth": "edge", Origin: "https://aquastats.net", "x-cron-key": "cron" });
  assert.equal(calls[1].url, "https://api.test/api/v1/health");
  assert.equal((calls[1].init.headers as Record<string, string>)["x-cron-key"], undefined);
});

test("treino noturno da rede às 03:30 UTC com x-cron-key", async () => {
  const { runJob } = await import("./index");
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response("{}"))) as typeof fetch;
  const env = { API_URL: "https://api.test", EDGE_AUTH_TOKEN: "edge", CRON_SECRET: "cron" } as never;
  assert.equal(await runJob("30 3 * * *", env, fetcher), 200);
  assert.equal(calls[0].url, "https://api.test/api/v1/auth/internal/rede-train");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(calls[0].init.headers, { "x-edge-auth": "edge", Origin: "https://aquastats.net", "x-cron-key": "cron" });
});

test("o treino da rede deixa nos logs do Worker a resposta da API (trained, n, seconds); os outros jobs não", async () => {
  const { runJob } = await import("./index");
  const body = { trained: true, n: 250, seconds: 12.3 };
  const fetcher = (async () => Response.json(body)) as unknown as typeof fetch;
  const env = { API_URL: "https://api.test", EDGE_AUTH_TOKEN: "edge", CRON_SECRET: "cron" } as never;
  const log = console.log;
  const lines: string[] = [];
  console.log = (line: string) => void lines.push(line);
  try {
    assert.equal(await runJob("30 3 * * *", env, fetcher), 200);
    assert.equal(await runJob("0 3 * * *", env, fetcher), 200);
  } finally {
    console.log = log;
  }
  assert.deepEqual(lines, [`job /api/v1/auth/internal/rede-train: 200 ${JSON.stringify(body)}`]);
});

test("sem configuração ou cron desconhecido não chama nada", async () => {
  const { runJob } = await import("./index");
  const fetcher = (async () => assert.fail("não devia chamar")) as unknown as typeof fetch;
  assert.equal(await runJob("0 3 * * *", { API_URL: "https://api.test", EDGE_AUTH_TOKEN: "edge" } as never, fetcher), null);
  assert.equal(await runJob("1 1 * * *", { API_URL: "https://api.test", EDGE_AUTH_TOKEN: "edge", CRON_SECRET: "c" } as never, fetcher), null);
  assert.equal(await runJob("*/5 * * * *", {} as never, fetcher), null);
});
