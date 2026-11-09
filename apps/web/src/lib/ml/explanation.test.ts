import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HORIZONS, teamData, type Dataset } from "./backtest";
import { runStateModel } from "./forecaster";
import { runV1Pipeline } from "./pipeline";
import { statePredictions } from "./production";
import { generateDataset } from "./synthetic";
import { V1_OPTIONS } from "./v1";

const team = teamData(generateDataset("arranque", 3) as unknown as Dataset);
const pct = (logValue: number) => (Math.exp(logValue) - 1) * 100;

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

  it("the 'form' factor shown is the form term used in the forecast", () => {
    const { raw } = runV1Pipeline(team);
    let shown = 0;
    for (const [id, prediction] of statePredictions(team)) {
      const form = prediction.factors?.find((factor) => factor.key === "form");
      if (!form) continue;
      assert.equal(form.pct, pct(raw.get(id)!.terms.form));
      shown += 1;
    }
    assert.ok(shown > 0);
  });
});
