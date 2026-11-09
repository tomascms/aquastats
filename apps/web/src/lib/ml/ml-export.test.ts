import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluationRows, HORIZONS, teamData, type Dataset } from "./backtest";
import { assertConfirmOnce, mlTables } from "./ml-export";
import { V1 } from "./registry";
import { generateDataset } from "./synthetic5";

const dataset = generateDataset("arranque", 7001) as unknown as Dataset;
const horizons = [HORIZONS.day];
const tables = mlTables(dataset, horizons);

describe("exportador ML", () => {
  it("exports one row per plausible rep and v1 predictions for each", () => {
    const team = teamData(dataset);
    assert.equal(tables.reps.length, evaluationRows(team, dataset).length);
    assert.ok(tables.reps.every((rep) => rep.plausible));
    const v1 = new Set(tables.predictions.filter((p) => p.preditor === "v1.0.1" && p.horizonte === "dia").map((p) => p.rep));
    for (const rep of tables.reps) assert.ok(v1.has(rep.id), rep.id);
    const names = new Set(tables.predictions.map((p) => p.preditor));
    assert.deepEqual([...names].sort(), ["v1 sem E12", "v1 sem E2", "v1 sem E3", "v1 sem E6", "v1.0.1"]);
  });

  it("computes deviaFazer only from earlier days", () => {
    const dates = [...new Set(tables.reps.map((rep) => rep.data))].sort();
    const cut = dates[Math.floor(dates.length / 2)];
    const before = new Map(tables.reps.filter((rep) => rep.data < cut).map((rep) => [rep.id, rep.deviaFazer]));
    assert.ok([...before.values()].some((v) => v !== null));
    const dateOf = new Map(dataset.workouts.map((w) => [w.id, w.date]));
    const perturbed: Dataset = { ...dataset, timeLogs: dataset.timeLogs.map((log) => (dateOf.get(log.workoutId)! >= cut ? { ...log, mm: log.mm + 1 } : log)) };
    const again = mlTables(perturbed, []);
    for (const rep of again.reps.filter((r) => before.has(r.id))) assert.equal(rep.deviaFazer, before.get(rep.id), rep.id);
  });

  it("matches V1 exactly", () => {
    const out = V1.predict(teamData(dataset), HORIZONS.day);
    const rows = tables.predictions.filter((p) => p.preditor === "v1.0.1");
    assert.ok(rows.length > 100);
    for (const row of rows) assert.equal(row.mean, out.get(row.rep)!.mean);
  });

  it("refuses a second confirmation export", () => {
    assert.doesNotThrow(() => assertConfirmOnce(""));
    assert.doesNotThrow(() => assertConfirmOnce(`${JSON.stringify({ seedSet: "confirm" })}\n${JSON.stringify({ seedSet: "dev" })}\n`));
    assert.throws(() => assertConfirmOnce(`${JSON.stringify({ seedSet: "v2confirm" })}\n`), /confirmação/);
  });
});
