import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TimeLog } from "../../types";
import type { LedgerEntry } from "../ledger";
import type { BaseDay } from "./base";
import { REDE_COLUMNS } from "./features";
import { ledgerByRep, screenPrediction, type Correction } from "./screen";

const terms = { structural: 0.1, form: 0.03, returnDeficit: 0, day: -0.004, session: 0.02, set: 0.002 };
const base: BaseDay = { mean: 30, lo: 29.1, hi: 31.2, terms, logSd: 0.02 };
const correction: Omit<Correction, "repId"> = { correction: 0.02, porque: [["sleepDelta", -0.01], ["acwr", 0.005]], entradas: ["sono"] };
const ledger = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: "e1",
  athleteId: "a",
  workoutId: "w",
  blockId: "b",
  repNumber: 1,
  targetDate: "2026-12-01",
  model: "rede",
  modelVersion: "1.0",
  role: "champion",
  horizon: "day",
  meanS: 31,
  loS: 30.5,
  hiS: 31.8,
  nominal: 0.8,
  sdS: null,
  confidence: null,
  details: { camada: "rede", modelo: "m", entradas: [], porque: [{ key: "form", seconds: 0.2 }] },
  predictedAt: "2026-12-01T08:00:00Z",
  ...over,
});
const close = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

describe("previsão do ecrã", () => {
  it("ledger sem sono, sono metido depois e correção presente → atualizada: base·exp(correção), intervalo da base × conformal", () => {
    const p = screenPrediction({ ledger: ledger(), correction, base, conformal: 1.5, dayInputs: ["sono"] })!;
    assert.equal(p.source, "atualizada");
    assert.deepEqual(p.revistaCom, ["sono"]);
    const mean = 30 * Math.exp(0.02);
    close(p.mean, mean);
    close(p.lo, mean * Math.exp(-Math.log(30 / 29.1) * 1.5));
    close(p.hi, mean * Math.exp(Math.log(31.2 / 30) * 1.5));
    // Base terms and the server's rede columns together, top 3 by |c|.
    assert.deepEqual(p.porque.map((item) => item.key), ["form", "sleepDelta", "acwr"]);
    close(p.porque[1].seconds, mean * (1 - Math.exp(0.01)));
  });

  it("o mesmo sem correção (o treino da noite ainda não correu) → a do ledger", () => {
    const p = screenPrediction({ ledger: ledger(), base, conformal: 1.5, dayInputs: ["sono"] });
    assert.deepEqual(p, { mean: 31, lo: 30.5, hi: 31.8, source: "ledger", porque: [{ key: "form", seconds: 0.2 }], revistaCom: [] });
  });

  it("correção que não viu o sono (da noite antes do reenvio da linha) → a do ledger", () => {
    const stale = screenPrediction({ ledger: ledger(), correction: { ...correction, entradas: [] }, base, conformal: 1.5, dayInputs: ["sono"] })!;
    assert.equal(stale.source, "ledger");
    // Sleep and gym entered later, the correction saw only the sleep: still the ledger's.
    const half = screenPrediction({ ledger: ledger(), correction, base, conformal: 1.5, dayInputs: ["sono", "ginasio"] })!;
    assert.equal(half.source, "ledger");
    // An older API without `entradas`: never revised.
    const older = { correction: correction.correction, porque: correction.porque };
    assert.equal(screenPrediction({ ledger: ledger(), correction: older, base, conformal: 1.5, dayInputs: ["sono"] })!.source, "ledger");
  });

  it("nada de novo desde o ledger → a do ledger, mesmo com correção (nunca o modelo final)", () => {
    const p = screenPrediction({ ledger: ledger({ details: { entradas: ["sono", "ginasio"], porque: [] } }), correction, base, conformal: 1.5, dayInputs: ["sono", "ginasio"] })!;
    assert.equal(p.source, "ledger");
    assert.equal(p.mean, 31);
  });

  it("sem ledger e sem correção → recurso com a média e o intervalo da base", () => {
    const p = screenPrediction({ base, conformal: 1.5, dayInputs: [] })!;
    assert.equal(p.source, "recurso");
    assert.deepEqual([p.mean, p.lo, p.hi], [30, 29.1, 31.2]);
    assert.deepEqual(p.porque.map((item) => item.key), ["form", "day", "set"]);
  });

  it("sem ledger, com correção → recurso base·exp(correção) com o intervalo como em predictRede", () => {
    const p = screenPrediction({ correction, base, conformal: 2, dayInputs: ["sono"] })!;
    assert.equal(p.source, "recurso");
    assert.deepEqual(p.revistaCom, []);
    const mean = 30 * Math.exp(0.02);
    close(p.mean, mean);
    close(p.hi, mean * Math.exp(Math.log(31.2 / 30) * 2));
  });

  it("sem nada → null", () => {
    assert.equal(screenPrediction({ conformal: 1, dayInputs: [] }), null);
    assert.equal(screenPrediction({ correction, conformal: 1, dayInputs: ["sono"] }), null);
  });

  it("valores: os da própria rep para as chaves do porque (e gymType); no ledger, sem as entradas metidas ou tiradas depois", () => {
    const row = REDE_COLUMNS.map((_, i) => i + 0.5);
    const at = (key: string) => (REDE_COLUMNS as readonly string[]).indexOf(key) + 0.5;
    const porque = [
      { key: "weeklyKm", seconds: 0.3 },
      { key: "sleepDelta", seconds: 0.2 },
      { key: "form", seconds: 0.1 },
    ];
    // Sleep entered after the ledger, no correction yet: the ledger's prediction never saw it.
    const p = screenPrediction({ ledger: ledger({ details: { entradas: ["ginasio"], porque } }), base, conformal: 1, dayInputs: ["sono", "ginasio"], valores: row })!;
    assert.equal(p.source, "ledger");
    assert.deepEqual(p.valores, { weeklyKm: at("weeklyKm"), gymType: at("gymType") });
    // A gym removed since the ledger: gymType hidden too; no sleep on either side: sleepDelta hidden.
    const q = screenPrediction({ ledger: ledger({ details: { entradas: ["ginasio"], porque } }), base, conformal: 1, dayInputs: [], valores: row })!;
    assert.deepEqual(q.valores, { weeklyKm: at("weeklyKm") });
    // Recurso with a correction that saw the sleep, which is still there: its value shows.
    const r = screenPrediction({ base, conformal: 1, dayInputs: ["sono"], valores: row, correction: { ...correction, porque: [["sleepDelta", -0.05]] } })!;
    assert.equal(r.source, "recurso");
    assert.deepEqual(r.valores, { sleepDelta: at("sleepDelta") });
    assert.equal(screenPrediction({ base, conformal: 1, dayInputs: [] })!.valores, undefined);
  });

  it("recurso com uma correção que não viu o sono (entradas: []), sono metido depois → sem o valor do sono (Ruling 41)", () => {
    const row = REDE_COLUMNS.map(() => -1.5);
    const p = screenPrediction({ base, conformal: 1, dayInputs: ["sono"], valores: row, correction: { correction: 0.02, porque: [["sleepDelta", 0.015]], entradas: [] } })!;
    assert.equal(p.source, "recurso");
    assert.ok(p.porque.some((item) => item.key === "sleepDelta"));
    assert.ok(!("sleepDelta" in p.valores!), JSON.stringify(p.valores));
  });

  it("ledger sem entradas, sono metido depois: nem o ginásio antes nem o sono da véspera levam valor (Ruling 41)", () => {
    const row = REDE_COLUMNS.map(() => 0);
    const porque = [
      { key: "gymBefore", seconds: 0.3 },
      { key: "sleepPrevDelta", seconds: 0.2 },
      { key: "gymYesterday", seconds: 0.1 },
    ];
    const p = screenPrediction({ ledger: ledger({ details: { entradas: [], porque } }), base, conformal: 1, dayInputs: ["sono"], valores: row })!;
    assert.equal(p.source, "ledger");
    assert.deepEqual(p.valores, {});
  });

  it("o ledger do ecrã: só entradas do modelo rede com details, ligadas à rep pelo treino, bloco, atleta e número", () => {
    const log = { id: "log1", workoutId: "w", blockId: "b", athleteId: "a", repNumber: 1 } as TimeLog;
    const other = { ...log, id: "log2", repNumber: 2 };
    const old = ledger({ id: "old", model: "atual", repNumber: 2 });
    const noDetails = ledger({ id: "v3", repNumber: 2, details: {} });
    const map = ledgerByRep([ledger(), old, noDetails], [log, other]);
    assert.deepEqual([...map.keys()], ["log1"]);
    assert.equal(map.get("log1")!.id, "e1");
  });
});
