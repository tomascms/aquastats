import assert from "node:assert/strict";
import { it } from "node:test";
import { shortLabel } from "./labels";

it("shortens long names to whole words, so what is on screen is part of the full name", () => {
  assert.equal(shortLabel("Ana Silva"), "Ana Silva");
  assert.equal(shortLabel("Ana Margarida Silva"), "Ana Margarida…");
  assert.equal(shortLabel("Inês Sofia Rodrigues Costa"), "Inês Sofia…");
  assert.equal(shortLabel("Maximilianoooooo Costa"), "Maximilianooo…");
  assert.ok(shortLabel("Ana Margarida Silva").length <= 14);
});
