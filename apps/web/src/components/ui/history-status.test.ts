import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// T13: a screen that waits for the older history must also show its failure and the retry (HistoryStatus),
// never a bare "A carregar…" that stays forever when the load fails.
const src = join(__dirname, "..", "..");

test("todos os ecrãs que esperam pelo histórico mostram a falha e o tentar de novo", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
    (f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && !f.endsWith("history-status.tsx"),
  );
  const waiting = files.filter((f) => /historyLoaded/.test(readFileSync(join(src, f), "utf8")));
  assert.ok(waiting.length >= 4, waiting.join(", "));
  const bare = waiting.filter((f) => !/<HistoryStatus\b/.test(readFileSync(join(src, f), "utf8")));
  assert.deepEqual(bare, []);
});
