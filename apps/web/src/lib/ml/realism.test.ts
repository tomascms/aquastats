import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimeLog, Workout } from "../types";
import { easterSunday, fpnCategory, realismReport, REALISM_TARGETS } from "./realism";
import { generateDataset, SCENARIOS, type RepTruth, type SyntheticAthlete, type SyntheticDataset, type SyntheticRace } from "./synthetic";

const athlete = (id: string, dateOfBirth: string, level = "regional", gender: "M" | "F" = "F") =>
  ({ id, gender, dateOfBirth, profile: { level, gearMult: { suit: 0.98 } } }) as unknown as SyntheticAthlete;

const race = (athleteId: string, date: string, priority: "A" | "B", timeS: number, course: "scm" | "lcm" = "lcm", distanceM = 100): SyntheticRace => ({
  athleteId, date, distanceM, stroke: "free", course, priority, expectedS: timeS, timeS, splits: [], reactionS: 0.7,
});

function dataset(parts: Partial<SyntheticDataset>): SyntheticDataset {
  return {
    kind: "synthetic", label: "fixture", scenario: "fixture", variant: { data: "completos", meters: "base", context: "carga" }, seed: 0,
    athletes: [], workouts: [], timeLogs: [], truth: new Map(), races: [], attendance: [], meets: [],
    dataStart: "2024-09-01", dataEnd: "2025-07-31", returns: [], athleteTypes: new Map(), ...parts,
  };
}

const check = (data: SyntheticDataset, id: string) => realismReport([data]).find((item) => item.id === id)!;

describe("realism battery", () => {
  it("every target cites a source or is a declared assumption", () => {
    assert.equal(REALISM_TARGETS.length, 11);
    assert.deepEqual(REALISM_TARGETS.map((target) => target.id), Array.from({ length: 11 }, (_, i) => `R${i + 1}`));
    for (const target of REALISM_TARGETS) {
      assert.ok(target.source.trim().length > 0, target.id);
      assert.ok(target.source.includes("http") || target.assumption, target.id);
    }
    for (const id of ["R3", "R4", "R7", "R8", "R9", "R10", "R11"]) assert.equal(REALISM_TARGETS.find((t) => t.id === id)!.assumption, true, id);
  });

  it("finds Easter Sunday", () => {
    assert.equal(easterSunday(2024), "2024-03-31");
    assert.equal(easterSunday(2025), "2025-04-20");
    assert.equal(easterSunday(2026), "2026-04-05");
  });

  it("assigns FPN categories by birth year and sex", () => {
    // 2025/26 (season ending 2026): same ages for both sexes; age = 2026 − birth year.
    for (const sex of ["M", "F"] as const) {
      assert.equal(fpnCategory(2017, sex, 2026), "cadetes_c");
      assert.equal(fpnCategory(2016, sex, 2026), "cadetes_b");
      assert.equal(fpnCategory(2014, sex, 2026), "cadetes_a");
      assert.equal(fpnCategory(2013, sex, 2026), "infantis_b");
      assert.equal(fpnCategory(2012, sex, 2026), "infantis_a");
      assert.equal(fpnCategory(2011, sex, 2026), "juvenis_b");
      assert.equal(fpnCategory(2010, sex, 2026), "juvenis_a");
      assert.equal(fpnCategory(2008, sex, 2026), "juniores");
      assert.equal(fpnCategory(2007, sex, 2026), "seniores");
    }
  });

  it("R4 fails when the March A meet is short course", () => {
    const data = dataset({
      athletes: [athlete("a", "2010-05-01")],
      meets: [{ date: "2025-03-28", priority: "A" }, { date: "2025-07-20", priority: "A" }],
      races: [race("a", "2025-03-28", "A", 60, "scm"), race("a", "2025-07-20", "A", 60, "lcm")],
    });
    const result = check(data, "R4");
    assert.equal(result.pass, false);
    assert.match(result.measured, /março em PL 0\/1/);
    assert.match(result.measured, /julho em PL 1\/1/);
  });

  it("R5 compares an A race only with earlier B races of the same athlete, event and pool", () => {
    const data = dataset({
      athletes: [athlete("a", "2011-01-01"), athlete("b", "2011-01-01")],
      races: [
        race("a", "2025-03-28", "A", 60),
        race("a", "2025-03-01", "B", 61.2), // counts: +2 %
        race("a", "2025-04-10", "B", 50), // after the A race
        race("a", "2025-03-07", "B", 70, "scm"), // other pool
        race("a", "2025-03-07", "B", 70, "lcm", 200), // other event
        race("a", "2024-12-01", "B", 70), // more than 8 weeks before
        race("b", "2025-03-07", "B", 70), // other athlete
      ],
    });
    const result = check(data, "R5");
    assert.match(result.measured, /jovens 2\.00 %/);
    assert.equal(result.pass, false); // no elite A race to judge
  });

  it("R9 measures manual-timing bias against the truth", () => {
    const workout: Workout = {
      id: "w", title: "t", date: "2025-01-10", shift: "afternoon", athleteIds: ["a"],
      blocks: [{ id: "b", type: "main", rounds: 1, noSendOff: false, betweenRounds: null, segments: [{ reps: 4, distanceM: 200, intensity: "A2", sendOffSeconds: 180, fromBlock: false, gear: [], details: [], splitMarks: [] }] }],
    } as Workout;
    const build = (cc: number) => {
      const timeLogs: TimeLog[] = [];
      const truth = new Map<string, RepTruth>();
      for (let rep = 1; rep <= 4; rep += 1) {
        const loggedS = 150 + cc / 100;
        timeLogs.push({ id: `l${rep}`, workoutId: "w", blockId: "b", athleteId: "a", repNumber: rep, mm: 2, ss: 30, cc, splits: [], stroke: "free", pending: false, recordedAt: "" });
        truth.set(`l${rep}`, { athleteId: "a", expectedS: loggedS + 0.1, loggedS, error: null } as RepTruth);
      }
      return dataset({ athletes: [athlete("a", "2010-01-01")], workouts: [workout], timeLogs, truth });
    };
    const rounded = check(build(20), "R9");
    assert.match(rounded.measured, /viés -0\.10 s/);
    assert.equal(rounded.pass, true);
    assert.equal(check(build(23), "R9").pass, false);
  });

  it("rejects generator 4.0 where the audit measured it unrealistic", () => {
    const report = realismReport([generateDataset({ ...SCENARIOS.multiano, athletes: 30, seasons: 4 }, 1)]);
    assert.equal(report.length, 11);
    const failed = new Set(report.filter((item) => !item.pass).map((item) => item.id));
    for (const id of ["R1", "R2", "R4", "R5", "R6", "R7", "R9", "R10"]) assert.ok(failed.has(id), `${id} should fail on 4.0`);
  });
});
