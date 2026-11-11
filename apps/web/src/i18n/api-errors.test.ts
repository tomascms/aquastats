import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { en } from "./en";

// Every fixed API error detail (detail="..." or a JSONResponse {"detail": "..."}, not f-strings) has its own EN entry, so EN users never see PT
// or the half-translated "Invalid Intervalo." from the generic pattern.
const apiSrc = join(__dirname, "..", "..", "..", "api", "src");

test("todas as mensagens de erro fixas da API têm entrada EN", () => {
  const files = readdirSync(apiSrc, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".py"));
  const details = new Set(files.flatMap((f) => [...readFileSync(join(apiSrc, f), "utf8").matchAll(/detail="([^"{}]+)"|"detail":\s*"([^"{}]+)"/g)].map((m) => m[1] ?? m[2])));
  assert.ok(details.size > 50, `only ${details.size} details found`);
  const missing = [...details].filter((d) => !(d in en) && !/^Aguarda \d+ min/.test(d));
  assert.deepEqual(missing, []);
});
