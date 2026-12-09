import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { HORIZONS, isPlanned, teamData, type Dataset } from "../backtest";
import { clearPipelineCache, runV1Pipeline } from "../pipeline";
import { package1For } from "../production";
import { V3 } from "../registry";
import { baseDay } from "./base";

// Same fixture as production.test.ts: every row at hundredths (precisionCs undefined), so the precision weight is 1.
const DATASET = (JSON.parse(readFileSync(join(__dirname, "..", "v3.fixture.json"), "utf8")) as { dataset: Dataset }).dataset;
const team = teamData(DATASET);
const all = () => true;

describe("base dia para reps já nadadas", () => {
  it("package1For(want = todas) é o package1 congelado do v3 a 1e-9 nas reps passadas", () => {
    clearPipelineCache();
    const { raw, calibrated } = runV1Pipeline(team);
    const got = package1For(team, raw, calibrated, all);
    const expected = V3.predict(team, HORIZONS.day);
    let n = 0;
    let worst = 0;
    for (const [id, e] of expected) {
      const p = got.get(id);
      if (!p || !e.terms) continue;
      n++;
      worst = Math.max(worst, Math.abs(p.mean - e.mean), Math.abs(p.lo! - e.lo!), Math.abs(p.hi! - e.hi!));
    }
    assert.ok(n > 100, `${n} reps comparadas`);
    assert.ok(worst <= 1e-9, `max |Δ| = ${worst}`);
  });

  it("package1For(isPlanned) só devolve reps por nadar", () => {
    clearPipelineCache();
    const { raw, calibrated } = runV1Pipeline(team);
    const planned = new Set([...team.rows.values()].flat().filter(isPlanned).map((row) => row.log.id));
    const got = package1For(team, raw, calibrated, isPlanned);
    assert.ok([...got.keys()].every((id) => planned.has(id)));
  });

  it("baseDay de 10 reps devolve exatamente essas 10 chaves", () => {
    clearPipelineCache();
    const ids = new Set([...team.rows.values()].flat().slice(40, 50).map((row) => row.log.id));
    const got = baseDay(team, (row) => ids.has(row.log.id));
    assert.deepEqual([...got.keys()].sort(), [...ids].sort());
    for (const b of got.values()) assert.ok(b.mean > 0 && b.lo < b.hi && b.logSd > 0 && Number.isFinite(b.terms.set));
  });
});
