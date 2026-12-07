import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rep } from "../test-reps";
import { precisionVarLog, precisionWeight, precisionWidthS } from "./precision";
import { AthleteFilter, DEFAULT_OPTIONS, IX, N, TeamPool } from "./state-model";

describe("precisão do tempo no modelo", () => {
  it("largura do intervalo: segundo 1 s, décima 0,1 s, centésima (ou sem valor) exata", () => {
    assert.equal(precisionWidthS(100), 1);
    assert.equal(precisionWidthS(10), 0.1);
    assert.equal(precisionWidthS(1), 0);
    assert.equal(precisionWidthS(undefined), 0);
  });

  it("uma rep exata pesa 1; um tempo em segundos pesa menos numa rep de 30 s do que numa de 5 min", () => {
    const s2 = 0.015 ** 2;
    assert.equal(precisionVarLog({ precisionS: 0, timeS: 31 }), 0);
    assert.equal(precisionWeight({ precisionS: 0, timeS: 31 }, s2), 1);
    const short = precisionWeight({ precisionS: 1, timeS: 30.5 }, s2);
    const long = precisionWeight({ precisionS: 1, timeS: 300.5 }, s2);
    assert.ok(short < long && long < 1, `${short} < ${long} < 1`);
    assert.ok(Math.abs(precisionVarLog({ precisionS: 1, timeS: 30.5 }) - (1 / Math.sqrt(12) / 30.5) ** 2) < 1e-15);
  });

  it("no Kalman, uma rep de largura 1 s tem mais ruído de observação: ensina menos do que a mesma rep exata", () => {
    const remaining = (precisionS: number) => {
      const filter = new AthleteFilter({ id: "a" }, DEFAULT_OPTIONS);
      const pool = new TeamPool();
      const prior = (j: number) => pool.prior(j, filter, 0);
      filter.update(rep({ timeS: 31.5, date: "2026-11-02", distanceM: 50, precisionS }), prior);
      return filter.P[IX.engine * N + IX.engine];
    };
    assert.ok(remaining(1) > remaining(0), `${remaining(1)} > ${remaining(0)}`);
  });
});
