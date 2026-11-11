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

  it("R9 reads each rep's distance from its own workout (block ids repeat across workouts)", () => {
    const block = (distanceM: number) => [{ id: "b2", type: "main", rounds: 1, noSendOff: false, betweenRounds: null, segments: [{ reps: 4, distanceM, intensity: "A2", sendOffSeconds: 180, fromBlock: false, gear: [], details: [], splitMarks: [] }] }];
    const workouts = [
      { id: "w1", title: "t", date: "2025-01-10", shift: "afternoon", athleteIds: ["a"], blocks: block(200) },
      { id: "w2", title: "t", date: "2025-01-11", shift: "afternoon", athleteIds: ["a"], blocks: block(50) },
    ] as Workout[];
    const timeLogs: TimeLog[] = [];
    const truth = new Map<string, RepTruth>();
    for (let rep = 1; rep <= 4; rep += 1) {
      timeLogs.push({ id: `l${rep}`, workoutId: "w1", blockId: "b2", athleteId: "a", repNumber: rep, mm: 2, ss: 30, cc: 20, splits: [], stroke: "free", pending: false, recordedAt: "" });
      truth.set(`l${rep}`, { athleteId: "a", expectedS: 150.3, loggedS: 150.2, error: null } as RepTruth);
    }
    const result = check(dataset({ athletes: [athlete("a", "2010-01-01")], workouts, timeLogs, truth }), "R9");
    assert.match(result.measured, /100\.00 % \(n=4\)/);
  });

  it("R1/R2 pass on weeks inside the source bands and fail outside them", () => {
    // Age on Monday 2025-01-06 = a for a birth on 1 June of 2025 − a − 1.
    const dob = (age: number) => `${2025 - age - 1}-06-01`;
    const weeks: Record<string, [number, number][]> = {
      11: [[5, 22], [6, 24]], 12: [[5, 22], [6, 24]], 13: [[6, 27], [7, 29]], 14: [[7, 32], [8, 34]], 15: [[7, 37], [8, 39]], elite: [[9, 45], [10, 55]],
    };
    const build = (band13: [number, number][] = weeks[13]) => {
      const athletes: SyntheticAthlete[] = [];
      const workouts: Workout[] = [];
      for (const [band, list] of Object.entries({ ...weeks, 13: band13 })) {
        const id = `a${band}`;
        athletes.push(band === "elite" ? athlete(id, dob(20), "elite") : athlete(id, dob(Number(band))));
        list.forEach(([n, km], week) => {
          for (let i = 0; i < n; i += 1) {
            workouts.push({
              id: `${id}-${week}-${i}`, title: "t", date: `2025-01-${String(6 + week * 7 + (i % 7)).padStart(2, "0")}`, shift: "afternoon", athleteIds: [id],
              blocks: [{ id: `${id}-${week}-${i}-b`, type: "main", rounds: 1, noSendOff: false, betweenRounds: null, segments: [{ reps: 1, distanceM: (km * 1000) / n, intensity: "A2", sendOffSeconds: 0, fromBlock: false, gear: [], details: [], splitMarks: [] }] }],
            } as Workout);
          }
        });
      }
      return dataset({ athletes, workouts });
    };
    const good = build();
    assert.equal(check(good, "R1").pass, true, check(good, "R1").measured);
    assert.equal(check(good, "R2").pass, true, check(good, "R2").measured);
    assert.equal(check(build([[5, 27], [5, 29]]), "R1").pass, false); // 13-year-olds at 5 sessions
    assert.equal(check(build([[6, 20], [7, 22]]), "R2").pass, false); // 13-year-olds at 21 km
    assert.equal(check(build([[6, 30], [6, 30]]), "R2").pass, false); // p10 = p90: degenerate
  });

  it("R3 reads the phase from a data field before the title", () => {
    const segment = (intensity: "A1" | "A3", distanceM: number) => ({ reps: 1, distanceM, intensity, sendOffSeconds: 0, fromBlock: false, gear: [], details: [], splitMarks: [] });
    const workout = {
      id: "w", title: "Treino", phase: "general", date: "2025-01-10", shift: "afternoon", athleteIds: [],
      blocks: [{ id: "b", type: "main", rounds: 1, noSendOff: false, betweenRounds: null, segments: [segment("A1", 800), segment("A3", 200)] }],
    } as unknown as Workout;
    const result = check(dataset({ workouts: [workout] }), "R3");
    assert.match(result.measured, /general: 80\/0\/20;/);
    assert.equal(result.pass, false); // the other phases have no data
  });

  it("R6 passes on source-like progression and fails when F 14 drops below 2 %", () => {
    // Age on 1 Jan 2024 (mid 2023/24) = a for a birth on 1 June of 2024 − a − 1; season-best LCM 2023/24 vs 2024/25.
    const build = (f14: number) => {
      const rows: [string, "M" | "F", number, number, string][] = [
        ["f11", "F", 11, 10, "regional"], ["f12", "F", 12, 8, "regional"], ["f13", "F", 13, 6, "regional"], ["f14", "F", 14, f14, "regional"],
        ["f16", "F", 16, 1, "regional"], ["f20", "F", 20, 0.8, "elite"], ["m14", "M", 14, 5, "regional"], ["m17", "M", 17, 3, "regional"], ["m18", "M", 18, 0.5, "regional"],
      ];
      return dataset({
        athletes: rows.map(([id, sex, age, , level]) => athlete(id, `${2024 - age - 1}-06-01`, level, sex)),
        races: rows.flatMap(([id, , , pct]) => [race(id, "2024-05-01", "B", 60 * (1 + pct / 100)), race(id, "2025-05-01", "B", 60)]),
      });
    };
    const good = check(build(4), "R6");
    assert.equal(good.pass, true, good.measured);
    assert.match(good.measured, /M patamar 19 anos/);
    assert.equal(check(build(1), "R6").pass, false);
  });

  it("R7 passes on Pyne-like variability and fails when elite vary too much between meets", () => {
    // Four equally spaced meets: ln-residuals ±d around a flat trend give a pooled SD of √2·d.
    const meets = ["2024-10-01", "2024-10-31", "2024-11-30", "2024-12-30"];
    const signs = [1, -1, -1, 1];
    const build = (eliteD: number) => {
      const races = (id: string, d: number) =>
        meets.map((date, i) => {
          const timeS = 60 * Math.exp(signs[i] * d);
          return { ...race(id, date, "B", timeS), expectedS: timeS / (1 + (i % 2 ? -0.0055 : 0.0055)) };
        });
      return dataset({ athletes: [athlete("e", "2000-01-01", "elite"), athlete("y", "2010-06-01")], races: [...races("e", eliteD), ...races("y", 0.012)] });
    };
    const good = check(build(0.006), "R7");
    assert.equal(good.pass, true, good.measured);
    assert.equal(check(build(0.012), "R7").pass, false);
  });

  it("rejects generator 4.0 where the audit measured it unrealistic", () => {
    const report = realismReport([generateDataset({ ...SCENARIOS.multiano, athletes: 30, seasons: 4 }, 1)]);
    assert.equal(report.length, 11);
    const failed = new Set(report.filter((item) => !item.pass).map((item) => item.id));
    for (const id of ["R1", "R2", "R4", "R5", "R6", "R7", "R9", "R10"]) assert.ok(failed.has(id), `${id} should fail on 4.0`);
  });
});
