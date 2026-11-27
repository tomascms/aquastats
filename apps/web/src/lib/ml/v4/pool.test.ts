import { test } from "node:test";
import assert from "node:assert/strict";
import { createRng } from "../rng";
import { ebTau2, shrink } from "./pool";

test("shrink sem dados devolve o prior", () => {
  assert.equal(shrink(0, 0, 1, 0.3, 0.1).mean, 0.3);
});

test("shrink com muitos dados aproxima a média", () => {
  const n = 1e4;
  const sum = 0.7 * n;
  assert.ok(Math.abs(shrink(sum, n, 1, 0.3, 0.1).mean - sum / n) < 1e-3);
});

test("ebTau2 recupera a variância entre grupos", () => {
  const rng = createRng(7);
  const sigma2 = 0.1;
  const n = 50;
  const groups = Array.from({ length: 200 }, () => ({
    mean: rng.normal(0, 0.1) + rng.normal(0, Math.sqrt(sigma2 / n)),
    n,
  }));
  const t = ebTau2(groups, sigma2);
  assert.ok(Math.abs(t - 0.01) < 0.003, `tau2=${t}`);
});

test("ebTau2 nunca desce do chão", () => {
  assert.equal(ebTau2([{ mean: 0, n: 5 }, { mean: 0, n: 5 }], 1), 1e-8);
});
