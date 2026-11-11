import assert from "node:assert/strict";
import { test } from "node:test";

import { bucketFor, limitFor, overLimit } from "./edge-rate-limit";

test("os escalões são os da API (core/rate_limit.py)", () => {
  assert.equal(limitFor("/api/v1/auth/refresh", "POST"), 180);
  assert.equal(limitFor("/api/v1/client-errors", "POST"), 10);
  assert.equal(limitFor("/api/v1/auth/login", "POST"), 80);
  assert.equal(limitFor("/api/v1/times/batch", "POST"), 900);
  assert.equal(limitFor("/api/v1/teams", "PUT"), 480);
  assert.equal(limitFor("/api/v1/auth/join/ABC", "GET"), 40);
  assert.equal(limitFor("/api/v1/auth/me", "GET"), 120);
  assert.equal(limitFor("/api/v1/snapshot", "GET"), 600);
});

test("o balde junta IP, método e família de rotas, como na API", () => {
  assert.equal(bucketFor("1.2.3.4", "/api/v1/auth/login", "POST"), "1.2.3.4:POST:auth/login");
  assert.equal(bucketFor("1.2.3.4", "/api/v1/snapshot", "GET"), "1.2.3.4:GET:snapshot");
});

test("usa o binding do escalão e bloqueia quando passa o limite", async () => {
  const keys: string[] = [];
  const env = { RL_80: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } };
  assert.equal(await overLimit(env, "1.2.3.4", "/api/v1/auth/login", "POST"), true);
  assert.deepEqual(keys, ["1.2.3.4:POST:auth/login"]);
});

test("sem binding, com erro do limitador, OPTIONS ou health deixa passar", async () => {
  assert.equal(await overLimit({}, "1.2.3.4", "/api/v1/auth/login", "POST"), false);
  const broken = { RL_80: { limit: async () => { throw new Error("down"); } } };
  assert.equal(await overLimit(broken, "1.2.3.4", "/api/v1/auth/login", "POST"), false);
  const deny = { RL_600: { limit: async () => ({ success: false }) } };
  assert.equal(await overLimit(deny, "1.2.3.4", "/api/v1/health", "GET"), false);
  assert.equal(await overLimit(deny, "1.2.3.4", "/api/v1/snapshot", "OPTIONS"), false);
});
