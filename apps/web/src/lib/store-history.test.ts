import assert from "node:assert/strict";
import { it } from "node:test";
import { todayIso } from "./dates";
import { actions, getSnapshot, loadOlderHistory } from "./store";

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

it("older attendance is merged once, like the older workouts", async () => {
  const old = { id: "a-old", workoutId: null, date: "2024-01-10", groupName: "", marks: [], createdAt: "" };
  const withAttendance = async () => ({ ...emptySnapshot(), attendance: [old] });
  await loadOlderHistory("2026-09-01", withAttendance);
  await loadOlderHistory("2026-09-01", withAttendance);
  assert.deepEqual(getSnapshot().attendance.map((session) => session.id), ["a-old"]);
});

it("refreshing the recent weeks keeps the older attendance already merged", async () => {
  const old = { id: "a-old", workoutId: null, date: "2024-01-10", groupName: "", marks: [], createdAt: "" };
  await loadOlderHistory("2026-09-01", async () => ({ ...emptySnapshot(), attendance: [old] }));
  const recent = { ...old, id: "a-recent", date: todayIso() };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ ...emptySnapshot(), attendance: [recent] })) as typeof fetch;
  try {
    await actions.refresh();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(getSnapshot().attendance.map((session) => session.id).sort(), ["a-old", "a-recent"]);
});
