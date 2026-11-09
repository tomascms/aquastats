import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertSeedsAllowed, runRecord } from "./runs";

describe("runs", () => {
  it("refuses spent seeds without a recorded reason", () => {
    assert.throws(() => assertSeedsAllowed("confirm", null), /gastas/);
    assert.throws(() => assertSeedsAllowed("g4confirm", "x"), /motivo/);
    assert.throws(() => assertSeedsAllowed("fatigue", null), /gastas/);
    assert.throws(() => assertSeedsAllowed("confirm", "           "), /motivo/);
    assert.doesNotThrow(() => assertSeedsAllowed("confirm", "reproduzir o card v1.0, sem decidir nada"));
    assert.doesNotThrow(() => assertSeedsAllowed("tune", null));
  });
  it("a run record carries what reproduces it", () => {
    const r = runRecord({ commit: "abc", dirty: false, generator: "4.0", generatorSha256: "f".repeat(64), seedSet: "tune", seeds: [1, 2], node: "v24.0.0", args: ["--save", "x"], save: "x" }, new Date("2026-11-09T10:00:00Z"));
    assert.equal(r.date, "2026-11-09T10:00:00.000Z");
    assert.equal(r.commit, "abc");
    assert.equal(r.dirty, false);
  });
  it("keeps the dirty flag it is given", () => {
    const r = runRecord({ commit: "abc", dirty: true, generator: "4.0", generatorSha256: "f".repeat(64), seedSet: "tune", seeds: [1], node: "v24", args: [], save: "x" });
    assert.equal(r.dirty, true);
  });
});
