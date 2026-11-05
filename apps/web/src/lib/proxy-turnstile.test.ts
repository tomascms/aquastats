import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { NextRequest } from "next/server";

const env = process.env as Record<string, string | undefined>;
const saved = { NODE_ENV: env.NODE_ENV, TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY };
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
});

async function login() {
  process.env.API_URL = "https://api.test";
  const { POST } = await import("@/app/api/v1/[...path]/route");
  const request = new NextRequest("https://aquastats.test/api/v1/auth/login", { method: "POST", body: "{}" });
  return POST(request, { params: Promise.resolve({ path: ["auth", "login"] }) });
}

test("em produção sem TURNSTILE_SECRET_KEY recusa login", async () => {
  env.NODE_ENV = "production";
  delete env.TURNSTILE_SECRET_KEY;
  assert.equal((await login()).status, 503);
});

test("fora de produção sem segredo o login segue para a API", async () => {
  env.NODE_ENV = "development";
  delete env.TURNSTILE_SECRET_KEY;
  assert.notEqual((await login()).status, 503);
});

test("proxy não expõe health/ready", async () => {
  process.env.API_URL = "https://api.test";
  const { GET } = await import("@/app/api/v1/[...path]/route");
  const res = await GET(new NextRequest("https://aquastats.test/api/v1/health/ready"), { params: Promise.resolve({ path: ["health", "ready"] }) });
  assert.equal(res.status, 404);
});
