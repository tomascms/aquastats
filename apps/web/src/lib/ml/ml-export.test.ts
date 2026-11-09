import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dayNumber, evaluationRows, HORIZONS, teamData, type Dataset } from "./backtest";
import { assertConfirmOnce, mlTables, toCsv } from "./ml-export";
import { fpnCategory } from "./realism";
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

  it("exports the explanation terms of the state model, carried through the calibration", () => {
    const rows = tables.predictions.filter((p) => p.preditor === "v1.0.1");
    assert.ok(rows.every((p) => p.factors !== null));
    const terms = JSON.parse(rows[0].factors!) as Record<string, number>;
    assert.deepEqual(Object.keys(terms), ["structural", "form", "returnDeficit", "day", "session", "set"]);
    assert.ok(Object.values(terms).every(Number.isFinite));
  });

  it("exports the next-rep horizon too", () => {
    const both = mlTables(dataset, [HORIZONS.rep, HORIZONS.day]);
    const count = (name: string) => both.predictions.filter((p) => p.preditor === "v1.0.1" && p.horizonte === name).length;
    assert.ok(count("próxima rep") > 100);
    assert.ok(count("dia") > 100);
  });

  it("derives escalão from the season of the rep and carga7dM from the 7 days before", () => {
    const team = teamData(dataset);
    for (const rep of tables.reps.slice(0, 50)) {
      const athlete = team.athletes.get(rep.atleta)!;
      const end = Number(rep.data.slice(0, 4)) + (Number(rep.data.slice(5, 7)) >= 8 ? 1 : 0);
      assert.equal(rep.escalão, fpnCategory(Number(athlete.dateOfBirth!.slice(0, 4)), athlete.gender as "M" | "F", end));
    }
    let checked = 0;
    for (const rep of tables.reps) {
      const day = dayNumber(rep.data);
      let meters = 0;
      for (const [date, load] of team.load.get(rep.atleta)!) if (dayNumber(date) < day && dayNumber(date) >= day - 7) meters += load.meters;
      assert.equal(rep.carga7dM, meters);
      if ((team.load.get(rep.atleta)!.get(rep.data)?.meters ?? 0) > 0) checked += 1;
    }
    assert.ok(checked > 0);
  });

  it("historicoGrupo and semanasHistorico use only earlier days", () => {
    const dates = [...new Set(tables.reps.map((rep) => rep.data))].sort();
    const cut = dates[Math.floor(dates.length / 2)];
    const dateOf = new Map(dataset.workouts.map((w) => [w.id, w.date]));
    const truncated: Dataset = { ...dataset, timeLogs: dataset.timeLogs.filter((log) => dateOf.get(log.workoutId)! < cut) };
    const early = new Map(mlTables(truncated, []).reps.map((rep) => [rep.id, rep]));
    let compared = 0;
    for (const rep of tables.reps.filter((r) => r.data < cut)) {
      assert.equal(early.get(rep.id)?.historicoGrupo, rep.historicoGrupo);
      assert.equal(early.get(rep.id)?.semanasHistorico, rep.semanasHistorico);
      compared += 1;
    }
    assert.ok(compared > 100);
  });

  it("quotes CSV cells with commas, quotes and newlines", () => {
    assert.equal(toCsv([{ a: 'x,"y"', b: null, c: 1 }]), 'a,b,c\n"x,""y""",,1\n');
  });

  it("writes the header even for an empty table", () => {
    assert.equal(toCsv([], ["a", "b"]), "a,b\n");
  });
});
