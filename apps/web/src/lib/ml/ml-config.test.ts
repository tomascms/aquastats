import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GET } from "@/app/api/ml-config/route";
import { challengersOf, fetchMlConfig } from "./ml-config";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.ML_REDE;
});

test("sombra (spec v3 §11): com o atual campeão só o v3; com o estado, o atual e o v3", () => {
  assert.deepEqual(challengersOf("atual"), ["v3"]);
  assert.deepEqual(challengersOf("estado"), ["atual", "v3"]);
});

test("interruptor da rede: ML_REDE=off → { rede: false }; sem a variável → true", async () => {
  process.env.ML_REDE = "off";
  globalThis.fetch = (async () => GET()) as typeof fetch;
  assert.deepEqual(await fetchMlConfig(), { rede: false });
  delete process.env.ML_REDE;
  assert.equal(((await GET().json()) as { rede: boolean }).rede, true);
});

test("sem resposta de /api/ml-config, a rede fica ligada", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("offline");
  }) as typeof fetch;
  assert.deepEqual(await fetchMlConfig(), { rede: true });
});
