import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { NextRequest } from "next/server";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("o proxy devolve etag, cache-control e clear-site-data da API", async () => {
  process.env.API_URL = "https://api.test";
  let forwarded: string | null = null;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    forwarded = new Headers(init.headers).get("if-none-match");
    return new Response(null, {
      status: 304,
      headers: { etag: 'W/"abc"', "cache-control": "private, no-cache", "clear-site-data": '"cache"' },
    });
  }) as typeof fetch;
  const { GET } = await import("@/app/api/v1/[...path]/route");
  const request = new NextRequest("https://aquastats.test/api/v1/snapshot", { headers: { "if-none-match": 'W/"abc"' } });
  const response = await GET(request, { params: Promise.resolve({ path: ["snapshot"] }) });
  assert.equal(forwarded, 'W/"abc"');
  assert.equal(response.status, 304);
  assert.equal(response.body, null); // 304 reaches the browser without a body (the model stays the cached one)
  assert.equal(response.headers.get("etag"), 'W/"abc"');
  assert.equal(response.headers.get("cache-control"), "private, no-cache");
  assert.equal(response.headers.get("clear-site-data"), '"cache"');
});
