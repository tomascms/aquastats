import assert from "node:assert/strict";
import { test } from "node:test";

import { dropUpload, parkUpload } from "./upload-blob";

const TOKEN = "vercel_blob_rw_AbC123_segredo";

test("guarda o corpo num blob privado e devolve o URL", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({ url: "https://abc123.private.blob.vercel-storage.com/uploads/x-r4nd.json" });
  }) as typeof fetch;
  const url = await parkUpload(new TextEncoder().encode("{}").buffer as ArrayBuffer, TOKEN, fetcher);
  assert.equal(url, "https://abc123.private.blob.vercel-storage.com/uploads/x-r4nd.json");
  assert.match(calls[0].url, /^https:\/\/vercel\.com\/api\/blob\/\?pathname=uploads%2F[0-9a-f-]+\.json$/);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(calls[0].init.method, "PUT");
  assert.equal(headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(headers["x-vercel-blob-store-id"], "AbC123");
  assert.equal(headers["x-vercel-blob-access"], "private");
});

test("falha se o Blob recusar", async () => {
  const fetcher = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(parkUpload(new ArrayBuffer(1), TOKEN, fetcher), /blob put failed: 403/);
});

test("apaga pelo URL", async () => {
  let sent: { url: string; init: RequestInit } | null = null;
  const fetcher = (async (url: string, init: RequestInit) => ((sent = { url, init }), new Response("{}"))) as typeof fetch;
  await dropUpload("https://abc123.private.blob.vercel-storage.com/uploads/x.json", TOKEN, fetcher);
  assert.equal(sent!.url, "https://vercel.com/api/blob/delete");
  assert.deepEqual(JSON.parse(String(sent!.init.body)), { urls: ["https://abc123.private.blob.vercel-storage.com/uploads/x.json"] });
});
