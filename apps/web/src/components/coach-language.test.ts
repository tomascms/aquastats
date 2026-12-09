import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { en } from "../i18n/en";
import { OTHER } from "../lib/ml/rede/explain";
import { FRASE } from "../lib/ml/rede/frases";

const files = ["analise/tempos-explicados.tsx", "season/season-planner.tsx", "paineis/treino-equipa.tsx", "paineis/treino-atleta.tsx", "paineis/tempos-serie.tsx"];
const fromFiles = files.flatMap((f) => [...readFileSync(join(__dirname, f), "utf8").matchAll(/\bt\(\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g)].map((m) => m[1]));
// The labels lib/ml/rede/explain.ts builds (the neutral share and the factor phrases) are not in the component files.
const keys = [...fromFiles, OTHER as string, ...Object.values(FRASE)];

test("linguagem de treinador: sem jargão de ML nos textos PT", () => {
  assert.ok(fromFiles.length > 20);
  for (const k of keys) assert.doesNotMatch(k, /backtest|modelo|decomposição/i, k);
});

test("linguagem de treinador: sem jargão de ML nos textos EN", () => {
  for (const k of keys) {
    const v = (en as Record<string, string>)[k];
    if (v) assert.doesNotMatch(v, /backtest|model|decomposition/i, k);
  }
});
