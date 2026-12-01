import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertSeedsAllowed, assertSingleConfirmation, runRecord, SPENT_SEED_SETS, V2_SEED_SETS, V3_SEED_SETS, V4_SEED_SETS } from "./runs";

const expand = ([a, b]: readonly [number, number]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

describe("runs", () => {
  it("pins the v3 seed sets, disjoint from v2 and old ranges", () => {
    assert.deepEqual(V3_SEED_SETS, { tune5: [5001, 5005], dev5: [5101, 5115], confirm5: [5201, 5215] });
    const v3 = Object.values(V3_SEED_SETS).flatMap(expand);
    const old = [...Object.values(V2_SEED_SETS).flatMap(expand), ...([[1001, 1015], [2001, 2015], [3001, 3015], [4001, 4015], [6001, 6215]] as const).flatMap(expand)];
    assert.equal(new Set(v3).size, 5 + 15 + 15);
    assert.deepEqual(v3.filter((n) => old.includes(n)), []);
  });
  it("pins the v2 seed sets and keeps them disjoint from spent ones", () => {
    assert.deepEqual(V2_SEED_SETS, { tune: [7001, 7005], dev: [7101, 7115], confirm: [8001, 8015] });
    const used = new Set<number>();
    for (const [k, s] of Object.entries(SPENT_SEED_SETS)) if (k !== "v2confirm") for (const m of s.matchAll(/(\d+)–(\d+)/g)) expand([+m[1], +m[2]]).forEach((n) => used.add(n));
    for (const r of [[1001, 1015], [2001, 2015], [3001, 3015], [6001, 6215]] as const) expand(r).forEach((n) => used.add(n));
    assert.ok(used.has(4001) && used.has(6215));
    const v2 = Object.values(V2_SEED_SETS).flatMap(expand);
    assert.equal(new Set(v2).size, 5 + 15 + 15);
    assert.deepEqual(v2.filter((n) => used.has(n)), []);
  });

  it("refuses spent seeds without a recorded reason", () => {
    assert.throws(() => assertSeedsAllowed("confirm", null), /gastas/);
    assert.throws(() => assertSeedsAllowed("g4confirm", "x"), /motivo/);
    assert.throws(() => assertSeedsAllowed("fatigue", null), /gastas/);
    assert.throws(() => assertSeedsAllowed("confirm", "           "), /motivo/);
    assert.doesNotThrow(() => assertSeedsAllowed("confirm", "reproduzir o card v1.0, sem decidir nada"));
    assert.doesNotThrow(() => assertSeedsAllowed("tune", null));
  });
  it("refuses the v2 confirmation seeds after their single use", () => {
    assert.throws(() => assertSeedsAllowed("v2confirm", null), /gastas/);
  });
  it("refuses the v4 confirm7 seeds after their single use (2026-12-01)", () => {
    assert.throws(() => assertSeedsAllowed("confirm7", null), /gastas/);
  });
  it("refuses the v3 confirmation seeds after their single use", () => {
    assert.throws(() => assertSeedsAllowed("confirm5", null), /gastas/);
    assert.doesNotThrow(() => assertSeedsAllowed("tune5", null));
    assert.doesNotThrow(() => assertSeedsAllowed("dev5", null));
  });
  it("opens the confirmation bridge once, right after the script's inicio with its token", () => {
    const seeds = expand(V3_SEED_SETS.confirm5);
    const inicio = JSON.stringify({ seedSet: "confirm5", seeds, kind: "confirmacao", status: "inicio", token: "t1" });
    const other = JSON.stringify({ seedSet: "dev5", seeds: [5101] });
    assert.doesNotThrow(() => assertSingleConfirmation([other, inicio, ""], "confirm5", seeds, "t1"));
    assert.throws(() => assertSingleConfirmation([other], "confirm5", seeds, "t1"), /uma vez/);
    assert.throws(() => assertSingleConfirmation([inicio], "confirm5", seeds, "t2"), /uma vez/);
    // second bridge run: its own first line now touches the seeds too
    assert.throws(() => assertSingleConfirmation([inicio, JSON.stringify({ seedSet: "confirm5", seeds })], "confirm5", seeds, "t1"), /uma vez/);
    assert.throws(() => assertSingleConfirmation([inicio, JSON.stringify({ seedSet: "x", seeds: [5209] })], "confirm5", seeds, "t1"), /uma vez/);
    assert.throws(() => assertSingleConfirmation([JSON.stringify({ seedSet: "confirm5", seeds, kind: "confirmacao", status: "aborted", token: "t1" })], "confirm5", seeds, "t1"), /uma vez/);
  });
  it("confirm7: the voided 2026-11-30 attempt does not count, any other extra line does", () => {
    const seeds = expand(V4_SEED_SETS.confirm7);
    const base = { experiment: "v4-B", fase: "confirm7", seedSet: "g7confirm7", seeds: [23001], kind: "confirmacao" };
    const voided = [
      JSON.stringify({ ...base, date: "2026-11-30T21:29:31.940Z", status: "inicio", token: "73c10ebfafe812ef76cd3c91bf9c2459" }),
      JSON.stringify({ ...base, date: "2026-11-30T21:29:33.452Z", status: "aborted", token: "73c10ebfafe812ef76cd3c91bf9c2459" }),
    ];
    const inicio = JSON.stringify({ ...base, date: "2026-12-01T10:00:00.000Z", status: "inicio", token: "t1" });
    assert.doesNotThrow(() => assertSingleConfirmation([...voided, inicio], "g7confirm7", seeds, "t1"));
    assert.throws(() => assertSingleConfirmation([...voided, inicio, JSON.stringify({ ...base, date: "2026-12-01T10:00:01.000Z", status: "aborted", token: "t1" })], "g7confirm7", seeds, "t1"), /uma vez/);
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

describe("v4", () => {
  it("pins confirm7", () => {
    assert.deepEqual(V4_SEED_SETS.confirm7, [23001, 24000]);
  });
});
