import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HORIZONS, teamData, type Dataset } from "./backtest";
import { runStateModel } from "./forecaster";
import { generateDataset } from "./synthetic";
import { V1_OPTIONS } from "./v1";

const team = teamData(generateDataset("arranque", 3) as unknown as Dataset);

describe("v1 explanation", () => {
  it("v1 contributions add up to its forecast", () => {
    let n = 0;
    for (const f of runStateModel(team, HORIZONS.day, V1_OPTIONS).values()) {
      const t = f.terms;
      assert.ok(Math.abs(t.structural + t.form + t.returnDeficit + t.day + t.session + t.set - f.logMean) < 1e-9);
      n += 1;
    }
    assert.ok(n > 0);
  });
});
