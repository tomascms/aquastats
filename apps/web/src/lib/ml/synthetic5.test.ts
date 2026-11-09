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

  it("is the frozen file the datasheet names", () => {
    const sheet = readFileSync(join(process.cwd(), "..", "..", "docs", "ml", "datasheet-gerador.md"), "utf8");
    const named = /SHA-256 synthetic5\.ts: `([0-9a-f]{64})`/.exec(sheet)?.[1];
    const actual = createHash("sha256").update(readFileSync(join(process.cwd(), "src", "lib", "ml", "synthetic5.ts"))).digest("hex");
    assert.equal(named, actual);
  });
});
