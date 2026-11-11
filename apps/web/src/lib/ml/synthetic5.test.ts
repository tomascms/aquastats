import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fpnCategory, realismReport } from "./realism";
import * as v4 from "./synthetic";
import { generateDataset, SCENARIOS } from "./synthetic5";

/*
 * Generator 5.0 (docs/ml/datasheet-gerador.md, "Gerador 5.0"). Tuning seeds only (1–5); the full battery on seeds
 * 1–5 is in docs/ml/results/realismo-gerador-5.0.md.
 */

const EARLY = new Set(["cadetes_c", "cadetes_b", "cadetes_a", "infantis_b", "infantis_a"]);
/** Year the season ends: the season starts at the end of August (the August days after the return belong to it). */
const seasonEnd = (iso: string) => Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) >= 8 ? 1 : 0);
const birthYear = (dateOfBirth: string) => Number(dateOfBirth.slice(0, 4));

describe("gerador 5.0", () => {
  const data = generateDataset({ ...SCENARIOS.multiano, athletes: 30, seasons: 4 }, 1);

  it("passes the realism battery R1–R11 on seed 1", () => {
    const failed = realismReport([data]).filter((check) => !check.pass);
    assert.deepEqual(failed, []);
  });

  it("is reproducible from its seed", () => {
    assert.deepEqual(generateDataset("tipico", 3).timeLogs, generateDataset("tipico", 3).timeLogs);
  });

  it("has no athlete-week below the infantis entry age", () => {
    const athletes = new Map(data.athletes.map((a) => [a.id, a]));
    let checked = 0;
    for (const workout of data.workouts)
      for (const id of workout.athleteIds) {
        const athlete = athletes.get(id)!;
        const category = fpnCategory(birthYear(athlete.dateOfBirth), athlete.gender, seasonEnd(workout.date));
        assert.ok(!category.startsWith("cadetes"), `${id} treina em ${workout.date} como ${category}`);
        checked += 1;
      }
    assert.ok(checked > 1000);
  });

  it("never uses a suit before juvenis", () => {
    const athletes = new Map(data.athletes.map((a) => [a.id, a]));
    let suits = 0;
    for (const race of data.races) {
      const athlete = athletes.get(race.athleteId)!;
      const category = fpnCategory(birthYear(athlete.dateOfBirth), athlete.gender, seasonEnd(race.date));
      assert.equal(typeof race.suit, "boolean");
      if (race.suit) {
        assert.ok(!EARLY.has(category), `${race.athleteId} com fato em ${race.date} (${category})`);
        suits += 1;
      }
    }
    assert.ok(suits > 0);
  });

  it("logs timekeeper error apart from the swum time (R9 measures the timekeeper)", () => {
    const clean = [...data.truth.values()].filter((t) => !t.error);
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const vsSwum = mean(clean.map((t) => t.loggedS - t.swumS));
    const vsExpected = mean(clean.map((t) => t.loggedS - t.expectedS));
    assert.ok(Math.abs(vsSwum - mean(clean.map((t) => t.manualBiasS ?? NaN))) < 0.01);
    assert.ok(Math.abs(vsSwum - vsExpected) < 0.02, `swum ${vsSwum} vs expected ${vsExpected}`);
  });

  it("keeps the 4.0 dataset shape", () => {
    const old = v4.generateDataset("arranque", 1);
    const now = generateDataset("arranque", 1);
    for (const key of Object.keys(old)) assert.ok(key in now, `falta ${key}`);
    for (const key of Object.keys(old.athletes[0])) assert.ok(key in now.athletes[0], `atleta sem ${key}`);
    for (const key of Object.keys(old.races[0])) assert.ok(key in now.races[0], `prova sem ${key}`);
    for (const key of Object.keys([...old.truth.values()][0])) assert.ok(key in [...now.truth.values()][0], `verdade sem ${key}`);
  });

  it("has more than one timekeeper (bias differs between sessions)", () => {
    const byWorkout = new Map<string, number[]>();
    for (const log of data.timeLogs) {
      const bias = data.truth.get(log.id)?.manualBiasS;
      if (bias != null) byWorkout.set(log.workoutId, [...(byWorkout.get(log.workoutId) ?? []), bias]);
    }
    // One timekeeper: a session mean of ≥ 20 readings sits within ~0.03 s of the others (spread ≤ 0.12 s). Several: clusters.
    const means = [...byWorkout.values()].filter((list) => list.length >= 20).map((list) => list.reduce((a, b) => a + b, 0) / list.length).sort((a, b) => a - b);
    assert.ok(means.length > 100);
    const median = means[Math.floor(means.length / 2)];
    const far = means.filter((m) => Math.abs(m - median) > 0.08).length / means.length;
    assert.ok(far > 0.05, `sessões com outro cronometrista ${far}`);
  });

  it("gives younger swimmers a larger rep-to-rep spread", () => {
    const athletes = new Map(data.athletes.map((a) => [a.id, a]));
    const date = new Map(data.workouts.map((w) => [w.id, w.date]));
    const sets = new Map<string, { age: number; times: number[] }>();
    for (const log of data.timeLogs) {
      const truth = data.truth.get(log.id)!;
      const age = (Date.parse(date.get(log.workoutId)!) - Date.parse(athletes.get(log.athleteId)!.dateOfBirth)) / 3.15576e10;
      const set = sets.get(truth.setKey!) ?? { age, times: [] };
      set.times.push(truth.swumS! / truth.expectedS);
      sets.set(truth.setKey!, set);
    }
    const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const cv = (times: number[]) => Math.sqrt(times.reduce((sum, t) => sum + (t - 1) ** 2, 0) / times.length);
    const young = median([...sets.values()].filter((s) => s.age < 15 && s.times.length >= 4).map((s) => cv(s.times)));
    const adult = median([...sets.values()].filter((s) => s.age >= 18 && s.times.length >= 4).map((s) => cv(s.times)));
    assert.ok(young > adult * 1.2, `jovens ${young} vs adultos ${adult}`);
  });

  it("matures athletes ±1 year with leaps and plateaus", () => {
    const factors = new Set<number>();
    for (const { profile } of data.athletes) {
      assert.ok(profile.maturation >= -1 && profile.maturation <= 1);
      // Years where the rate is constant (F 0.8 %/year at 18–20, M 0.7 %/year at 20–22): increment ÷ rate = the year's factor.
      const [from, rate] = profile.sex === "F" ? [18, 0.008] : [20, 0.007];
      for (let year = from; year < from + 3; year += 1) factors.add(Math.round(((profile.growthLog[year] - profile.growthLog[year + 1]) / rate) * 10) / 10);
    }
    assert.deepEqual([...factors].sort(), [0.3, 1, 1.7]);
  });

  it("is the frozen file the datasheet names", () => {
    const sheet = readFileSync(join(__dirname, "..", "..", "..", "..", "..", "docs", "ml", "datasheet-gerador.md"), "utf8");
    const named = /SHA-256 synthetic5\.ts: `([0-9a-f]{64})`/.exec(sheet)?.[1];
    const actual = createHash("sha256").update(readFileSync(join(__dirname, "synthetic5.ts"))).digest("hex");
    assert.equal(named, actual);
  });
});
