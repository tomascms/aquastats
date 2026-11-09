import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attendanceCsv, csvCell, resultsCsv, toCsv, workoutsCsv } from "./csv";
import type { AppState } from "./types";

const athletes = [
  { id: "a1", name: "Ana" },
  { id: "a2", name: "=Rui" },
] as AppState["athletes"];

const workouts = [
  {
    id: "w1",
    title: "Treino A",
    date: "2026-03-02",
    shift: "morning",
    athleteIds: ["a1", "a2"],
    blocks: [{ id: "b", type: "main", rounds: 1, segments: [{ reps: 4, distanceM: 100 }] }],
  },
] as unknown as AppState["workouts"];

const attendance = [
  {
    id: "s1",
    workoutId: "w1",
    date: "2026-03-02",
    groupName: "fundo",
    createdAt: "",
    marks: [
      { athleteId: "a1", status: "present", volumeM: 350 },
      { athleteId: "a2", status: "absent", volumeM: 0 },
    ],
  },
] as AppState["attendance"];

describe("csv", () => {
  it("neutralises formula injection", () => {
    for (const v of ["=1+1", "+SUM(A1)", "-2", "@cmd", "\tx", "\rx"]) assert.ok(csvCell(v).replace(/^"/, "").startsWith("'"));
    assert.equal(csvCell(-2), "-2");
  });
  it("quotes ; \" and newlines", () => assert.equal(csvCell('a;"b"\nc'), '"a;""b""\nc"'));
  it("handles null and undefined", () => assert.equal(csvCell(null) + csvCell(undefined), ""));
  it("starts with a BOM and uses ; and CRLF", () => assert.equal(toCsv([["a", 1], ["b", 2]]), "﻿a;1\r\nb;2"));
  it("exports one workout row per athlete with real metres", () => {
    const lines = workoutsCsv({ workouts, athletes, attendance }).split("\r\n");
    assert.equal(lines.length, 3);
    assert.ok(lines[1].includes(";Ana;400;350;"));
    assert.ok(lines[2].includes(";'=Rui;400;0;"));
  });
  it("exports results with time and attendance with metres", () => {
    const csv = resultsCsv({
      competitions: [{ id: "c1", title: "Open", date: "2026-04-01", course: "lcm" }],
      meetEntries: [{ id: "e1", competitionId: "c1", athleteId: "a1", stroke: "free", distanceM: 100 }],
      meetResults: [{ id: "r1", entryId: "e1", mm: 1, ss: 2, cc: 3 }],
      athletes,
    } as unknown as Pick<AppState, "competitions" | "meetEntries" | "meetResults" | "athletes">);
    assert.ok(csv.includes("Open;2026-04-01;50 m;Ana;"));
    assert.ok(csv.includes(`"01'02""03"`));
    const att = attendanceCsv({ attendance, athletes }).split("\r\n");
    assert.equal(att.length, 3);
    assert.ok(att[1].endsWith(";350"));
  });
});
