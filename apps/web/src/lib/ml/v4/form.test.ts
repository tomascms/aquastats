import { test } from "node:test";
import assert from "node:assert/strict";
import { formInit, formPredict, formUpdate, robustWeight, type FormParams } from "./form";

const p: FormParams = { qLevel: 1e-6, qTrend: 1e-7, phi: 0.98, p0Level: 1, p0Trend: 1e-2 };

test("nível constante converge", () => {
  let s = formInit(0.2, 0, p);
  for (let d = 1; d <= 60; d++) s = formUpdate(s, { day: d, value: 0, var: 1e-4 }, p);
  assert.ok(Math.abs(s.level) < 1e-3);
  assert.ok(formPredict(s, 61, p).var < 1e-3);
});

test("tendência linear é seguida", () => {
  let s = formInit(0, 0, p);
  for (let d = 1; d <= 200; d++) s = formUpdate(s, { day: d, value: -0.001 * d, var: 1e-4 }, p);
  assert.ok(Math.abs(s.trend - -0.001) < 2e-4);
});

test("variância cresce com o horizonte", () => {
  const s = formUpdate(formInit(0, 0, p), { day: 1, value: 0, var: 1e-2 }, p);
  assert.ok(formPredict(s, s.day + 28, p).var > formPredict(s, s.day + 1, p).var);
});

test("erro de digitação não move a forma", () => {
  const base = 1e-2;
  let s = formInit(0, 0, p);
  for (let d = 1; d <= 30; d++) s = formUpdate(s, { day: d, value: 0, var: base }, p);
  const day = 31;
  const pr = formPredict(s, day, p);
  const r = Math.log(10) - pr.mean;
  const w = robustWeight(r, Math.sqrt(pr.var + base), 4);
  s = formUpdate(s, { day, value: Math.log(10), var: base / w }, p);
  assert.ok(Math.abs(s.level) < 0.01);
});
