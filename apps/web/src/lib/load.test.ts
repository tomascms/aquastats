import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { athleteMetersBetween, loadChangePct, loadVsUsual, weeklyMeters } from "./load";
import type { AttendanceSession, Workout } from "./types";

const w = (id: string, date: string, reps: number): Workout =>
  ({ id, title: id, date, shift: "morning", athleteIds: ["A"], blocks: [{ id: "b", title: "x", rounds: 1, segments: [{ id: "s", reps, distanceM: 100, stroke: "free", intensity: "A1" }] }] }) as unknown as Workout;
const att = (workoutId: string, status: "absent" | "present", volumeM: number): AttendanceSession =>
  ({ id: `s-${workoutId}`, workoutId, date: "", groupName: "g", createdAt: "", marks: [{ athleteId: "A", status, volumeM }] }) as AttendanceSession;

// w1 3000 m, A absent; w2 4000 m, A marked 2500; w3 2000 m, no mark.
const ws = [w("w1", "2026-11-02", 30), w("w2", "2026-11-04", 40), w("w3", "2026-11-06", 20)];
const marks = [att("w1", "absent", 0), att("w2", "present", 2500)];

describe("load", () => {
  it("counts only metres really swum: absent 0, marked volume, else prescribed", () => {
    assert.equal(athleteMetersBetween(ws, "A", marks, "2026-11-02", "2026-11-08"), 4500);
  });
  it("weeks are calendar weeks (Monday) and empty weeks are 0", () => {
    assert.deepEqual(weeklyMeters(ws, "A", marks, ["2026-10-26", "2026-11-02"]), [0, 4500]);
  });
  it("loadVsUsual compares the last complete week with the 4 before", () => {
    assert.equal(loadVsUsual([10, 10, 11, 9, 20]), "muito-acima");
    assert.equal(loadVsUsual([10, 10, 20]), null);
  });
  it("loadChangePct ignores sessions the athlete missed", () => {
    const wsMissed = [w("p", "2026-10-20", 30), w("m", "2026-11-05", 30)];
    assert.equal(loadChangePct(wsMissed, "A", "2026-11-08", [att("m", "absent", 0)]), -100);
    assert.equal(loadChangePct(wsMissed, "A", "2026-11-08"), 200);
  });
});
