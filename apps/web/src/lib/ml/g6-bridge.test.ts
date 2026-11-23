import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HORIZONS, teamData } from "./backtest";
import { G6_FIXTURE } from "./g6-bridge.fixture";
import { EXPORT_PREDICTORS, mlTables } from "./ml-export";

describe("ponte gerador 6 → v1.0.1 (export6.py, pré-registo v3 Adenda A1)", () => {
  it("cada TimeLog do export entra no mlTables com o seu id, e as provas ficam fora", () => {
    const { reps, predictions } = mlTables(G6_FIXTURE, [HORIZONS.day], EXPORT_PREDICTORS.slice(0, 1));
    assert.deepEqual(reps.map((r) => r.id).sort(), G6_FIXTURE.timeLogs.map((l) => l.id).sort());
    assert.ok(G6_FIXTURE.races!.length > 0);
    assert.ok(predictions.length > 0 && predictions.every((p) => p.preditor === EXPORT_PREDICTORS[0].label));
  });

  it("o ciclo planeado chega ao v1 como restSeconds (nulo com noSendOff)", () => {
    const blocks = new Map(G6_FIXTURE.workouts.flatMap((w) => w.blocks.map((b) => [`${w.id}:${b.id}`, b] as const)));
    for (const rows of teamData(G6_FIXTURE).rows.values())
      for (const row of rows) {
        const block = blocks.get(`${row.workoutId}:${row.blockId}`)!;
        assert.equal(row.restSeconds, block.noSendOff ? null : block.segments[0].sendOffSeconds);
      }
  });
});
