import assert from "node:assert/strict";
import { test } from "node:test";
import { taperBar } from "./taper-bar";

test("taper: opção pior mostra perda, não ganho", () => {
  const worse = taperBar(8, 10, 4);
  assert.equal(worse.loss, true);
  assert.ok(worse.gain < 0);
  const better = taperBar(12, 10, 4);
  assert.equal(better.loss, false);
  assert.ok(better.gain > 0);
});
