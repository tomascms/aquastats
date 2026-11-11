import assert from "node:assert/strict";
import { it } from "node:test";
import { getSnapshot, loadOlderHistory } from "./store";

const emptySnapshot = () =>
  ({ teamName: "", athletes: [], workouts: [], timeLogs: [], competitions: [], meetEntries: [], meetResults: [] }) as unknown as Awaited<
    ReturnType<NonNullable<Parameters<typeof loadOlderHistory>[1]>>
  >;

it("a failed history load is visible and can be retried", async () => {
  await loadOlderHistory("2026-09-01", () => Promise.reject(new Error("rede")));
  assert.equal(getSnapshot().historyError, true);
  assert.equal(getSnapshot().historyLoaded, false);
  await loadOlderHistory("2026-09-01", async () => emptySnapshot());
  assert.equal(getSnapshot().historyError, false);
  assert.equal(getSnapshot().historyLoaded, true);
});
