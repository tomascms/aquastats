import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classify, habitualBand } from "./compare";

describe("comparação com o intervalo", () => {
  it("classify: o intervalo escrito contra a faixa do habitual", () => {
    assert.equal(classify(31, 1, { lo: 31.5, hi: 32.5 }), "normal");
    assert.equal(classify(31, 1, { lo: 32, hi: 33 }), "faster");
    assert.equal(classify(31, 0, { lo: 30, hi: 30.9 }), "slower");
  });
  it("habitualBand: habitual ±1 %", () => {
    const band = habitualBand(100);
    assert.ok(Math.abs(band.lo - 99) < 1e-9 && Math.abs(band.hi - 101) < 1e-9);
  });
});
