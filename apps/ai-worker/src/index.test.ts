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
