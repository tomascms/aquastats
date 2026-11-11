import assert from "node:assert/strict";
import { test } from "node:test";
import { showsOwnHealthConsent } from "./my-data";

test("caixa de saúde própria: só a partir dos 13, nunca sobre a autorização parental", () => {
  assert.equal(showsOwnHealthConsent("health_missing", false), true);
  assert.equal(showsOwnHealthConsent("granted", true), true);
  assert.equal(showsOwnHealthConsent("granted", false), false); // < 13, autorizado pelo responsável
  for (const state of ["missing", "pending", "withdrawn", "not_required"] as const) {
    assert.equal(showsOwnHealthConsent(state, false), false);
  }
});
