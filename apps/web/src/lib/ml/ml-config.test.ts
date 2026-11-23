import assert from "node:assert/strict";
import { test } from "node:test";
import { challengersOf } from "./ml-config";

test("sombra (spec v3 §11): com o atual campeão só o v3; com o estado, o atual e o v3", () => {
  assert.deepEqual(challengersOf("atual"), ["v3"]);
  assert.deepEqual(challengersOf("estado"), ["atual", "v3"]);
});
