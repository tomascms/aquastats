import assert from "node:assert/strict";
import { test } from "node:test";
import type { MlJob } from "./ml-jobs";

// A browser with a Worker that fails: the Worker posts the error back, then dies (onerror).
let mode: "error" | "crash" = "error";
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(message: { id: number }) {
    setTimeout(() => (mode === "error" ? this.onmessage?.({ data: { id: message.id, error: "out of memory" } }) : this.onerror?.()), 0);
  }
}
const g = globalThis as { window?: unknown; Worker?: unknown };
g.window = {};
g.Worker = FakeWorker;

const rows: MlJob = { kind: "rows", sent: {}, athletes: [], workouts: [], timeLogs: [] };
const screen: MlJob = { kind: "screen", repIds: [], athletes: [], workouts: [], timeLogs: [] };
const hints: MlJob = { kind: "hints", limit: 1, athletes: [], workouts: [], timeLogs: [], workoutId: "w" };

test("the rows and screen jobs never fall back to the main thread (the whole history's base would freeze the UI)", async () => {
  const { runMlJob } = await import("./ml-client");
  const warn = console.warn;
  const warnings: unknown[] = [];
  console.warn = (...args: unknown[]) => void warnings.push(args[0]);
  try {
    await assert.rejects(runMlJob(rows), /out of memory/); // the error the Worker posts back
    await assert.rejects(runMlJob(screen), /out of memory/);
    mode = "crash";
    await assert.rejects(runMlJob(screen)); // the Worker dies (onerror)
    await assert.rejects(runMlJob(rows)); // no Worker any more
    await assert.rejects(runMlJob(screen));
    assert.deepEqual(warnings, []);
    assert.equal((await runMlJob(hints)).kind, "hints"); // the screens' jobs still run inline
    assert.deepEqual(warnings, ["[ml] inline"]);
  } finally {
    console.warn = warn;
  }
});
