import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { athleteVolumeM } from "./athlete-volume";
import type { AttendanceSession, AttendanceStatus, Workout } from "./types";

const workout: Workout = {
  id: "w1", title: "w", date: "2026-10-06", shift: "morning", athleteIds: ["a", "b"],
  blocks: [{ id: "b1", title: "x", rounds: 1, segments: [{ id: "s", reps: 4, distanceM: 100, stroke: "free", intensity: "Z2" }] }] as unknown as Workout["blocks"],
};
const sessionWith = (status: AttendanceStatus, volumeM: number): AttendanceSession[] => [
  { id: "s1", workoutId: "w1", date: workout.date, groupName: "g", createdAt: "", marks: [{ athleteId: "a", status, volumeM }] },
];

describe("athleteVolumeM", () => {
  it("ausente conta 0", () => assert.equal(athleteVolumeM(workout, "a", sessionWith("absent", 300)), 0));
  it("volumeM da presença sobrepõe o prescrito", () => assert.equal(athleteVolumeM(workout, "a", sessionWith("present", 250)), 250));
  it("atrasado conta como presente", () => assert.equal(athleteVolumeM(workout, "a", sessionWith("late", 250)), 250));
  it("presente sem volumeM usa o prescrito", () => assert.equal(athleteVolumeM(workout, "a", sessionWith("present", 0)), 400));
  it("sem marca de presença conta o prescrito", () => {
    assert.equal(athleteVolumeM(workout, "a", []), 400);
    assert.equal(athleteVolumeM(workout, "b", sessionWith("absent", 0)), 400);
  });
  it("marca num segundo grupo da mesma sessão é encontrada", () => {
    const [first] = sessionWith("present", 0);
    const second: AttendanceSession = { ...first, id: "s2", groupName: "h", marks: [{ athleteId: "b", status: "absent", volumeM: 0 }] };
    assert.equal(athleteVolumeM(workout, "b", [first, second]), 0);
  });
  it("atleta fora de athleteIds conta 0", () => assert.equal(athleteVolumeM(workout, "z", []), 0));
});
