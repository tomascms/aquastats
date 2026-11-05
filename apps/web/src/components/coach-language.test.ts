import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { en } from "../i18n/en";

const files = ["analise/tempos-explicados.tsx", "workouts/timing-hints.tsx", "season/season-planner.tsx", "workouts/set-card.tsx"];
const keys = files.flatMap((f) => [...readFileSync(join(__dirname, f), "utf8").matchAll(/\bt\(\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g)].map((m) => m[1]));

test("linguagem de treinador: sem jargão de ML nos textos PT", () => {
  assert.ok(keys.length > 20);
  for (const k of keys) assert.doesNotMatch(k, /backtest|modelo|decomposição/i, k);
});

test("linguagem de treinador: sem jargão de ML nos textos EN", () => {
  for (const k of keys) {
    const v = (en as Record<string, string>)[k];
    if (v) assert.doesNotMatch(v, /backtest|model|decomposition/i, k);
  }
});

test("set-card não mostra a coluna Previsto", () => {
  assert.doesNotMatch(readFileSync(join(__dirname, "workouts/set-card.tsx"), "utf8"), /Previsto|showPredicted/);
});
