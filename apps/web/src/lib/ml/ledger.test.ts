import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { TrainingRep } from "../training-context";
import type { TimeLog } from "../types";
import { flushQueuedPredictions, healthAlerts, ledgerItems, ledgerReport, persistentAlerts, reconcile, recordOrQueue, type LedgerEntry, type LedgerItem, type Outcome } from "./ledger";
import { MODELS as LIGHT_MODELS } from "./models";
import { MODELS } from "./production";
import type { RedePrediction } from "./rede/predict";

const item: LedgerItem = {
  athleteId: "a",
  workoutId: "w",
  blockId: "b2",
  repNumber: 1,
  targetDate: "2026-10-06",
  meanS: 31.2,
  loS: 30.6,
  hiS: 31.9,
  nominal: 0.8,
  sdS: 0.5,
  confidence: "média",
  details: {},
};

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

const realFetch = globalThis.fetch;
let storage: MemoryStorage;
let calls: string[];

beforeEach(() => {
  storage = new MemoryStorage();
  calls = [];
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const offline = () => {
  globalThis.fetch = (async () => {
    throw new TypeError("network down");
  }) as typeof fetch;
};
const online = (status = 200) => {
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(init?.body ?? ""));
    return new Response(JSON.stringify(status === 200 ? { recorded: 1 } : { detail: "Previsão inválida." }), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
};

describe("ledger offline queue", () => {
  it("keeps predictions on the device when the network fails, and sends them later", async () => {
    offline();
    await recordOrQueue("rede", "champion", [item]);
    assert.ok(storage.getItem("aq_ledger_queue"), "queued");
    online();
    assert.equal(await flushQueuedPredictions(), 1);
    assert.equal(storage.getItem("aq_ledger_queue"), null, "queue emptied");
    assert.equal(calls.length, 1);
    assert.match(calls[0], /"model":"rede","modelVersion":"1.0","role":"champion"/);
  });

  it("does not retry what the server already answered, even with a refusal", async () => {
    online(400);
    await recordOrQueue("rede", "champion", [item]);
    assert.equal(storage.getItem("aq_ledger_queue"), null);
  });

  it("sends a queued batch under the version that made it, not the current one", async () => {
    offline();
    await recordOrQueue("rede", "champion", [item]);
    const queued = JSON.parse(storage.getItem("aq_ledger_queue")!);
    assert.equal(queued[0].modelVersion, LIGHT_MODELS.rede.version);
    queued[0].modelVersion = "0.9.0"; // as if the app updated while the batch waited
    storage.setItem("aq_ledger_queue", JSON.stringify(queued));
    online();
    assert.equal(await flushQueuedPredictions(), 1);
    assert.match(calls[0], /"modelVersion":"0\.9\.0"/);
  });

  it("keeps a batch queued while the network is still down", async () => {
    offline();
    await recordOrQueue("rede", "champion", [item]);
    assert.equal(await flushQueuedPredictions(), 0);
    assert.ok(storage.getItem("aq_ledger_queue"));
  });
});

describe("health alerts (what would justify reverting the shown model)", () => {
  const week = (w: number, i: number) => new Date(Date.UTC(2026, 0, 5 + w * 7 + (i % 5))).toISOString().slice(0, 10);
  const make = (weeks: number, perWeek: number, at: (w: number, i: number) => { errorPct: number; inside: boolean }) => {
    const out: Outcome[] = [];
    for (let w = 0; w < weeks; w += 1) {
      for (let i = 0; i < perWeek; i += 1) {
        const { errorPct, inside } = at(w, i);
        out.push({ id: `${w}-${i}`, athleteId: "a", model: "estado", modelKey: "estado@1.0.1", date: week(w, i), repKey: `${w}-${i}`, meanS: 30, loS: 29, hiS: 31, sdS: 0.8, actualS: 30, errorPct, inside, crpsPct: null, logId: `${w}-${i}` });
      }
    }
    return out;
  };
  // Errors alternate in sign around a typical size; 80 % inside the interval.
  const healthy = (w: number, i: number) => ({ errorPct: (i % 2 ? 1 : -1) * (1 + (i % 3) * 0.3), inside: i % 5 !== 0 });

  it("says nothing when the model behaves as it claims, or with too little data", () => {
    assert.deepEqual(healthAlerts(make(12, 20, healthy), 0.8), []);
    assert.deepEqual(healthAlerts(make(2, 20, (w, i) => ({ errorPct: 5, inside: i % 2 === 0 })), 0.8), []);
  });

  it("flags intervals that miss far more often than they say", () => {
    const alerts = healthAlerts(make(12, 20, (w, i) => (w >= 8 ? { ...healthy(w, i), inside: i % 5 < 2 } : healthy(w, i))), 0.8);
    assert.ok(alerts.some((alert) => alert.kind === "coverage"));
  });

  it("flags errors that lean to one side", () => {
    const alerts = healthAlerts(make(12, 20, (w, i) => (w >= 8 ? { errorPct: 2 + (i % 3) * 0.2, inside: true } : healthy(w, i))), 0.8);
    assert.ok(alerts.some((alert) => alert.kind === "bias"));
  });

  it("flags an error that grew against the weeks before", () => {
    const alerts = healthAlerts(make(12, 20, (w, i) => (w >= 8 ? { errorPct: (i % 2 ? 1 : -1) * 2.2, inside: i % 5 !== 0 } : healthy(w, i))), 0.8);
    assert.ok(alerts.some((alert) => alert.kind === "drift"));
  });
  it("an alert needs two windows in a row", () => {
    // make() gives every rep its own workout: 80 sessions per 4-week window, well above HEALTH.minSessions.
    const biasOnlyLastWeek = make(12, 20, (w, i) => (w === 11 ? { errorPct: 6, inside: true } : healthy(w, i)));
    const biasLastTwoWeeks = make(12, 20, (w, i) => (w >= 10 ? { errorPct: 6, inside: true } : healthy(w, i)));
    assert.ok(healthAlerts(biasOnlyLastWeek, 0.8).some((alert) => alert.kind === "bias"), "one window alone would alert");
    assert.deepEqual(persistentAlerts(biasOnlyLastWeek, 0.8), []);
    assert.equal(persistentAlerts(biasLastTwoWeeks, 0.8)[0].kind, "bias");
  });

  it("bias significance counts sessions, not reps", () => {
    // 60 reps in 2 workouts, both slow but by very different amounts: 2 sessions are no evidence.
    const reps: Outcome[] = Array.from({ length: 60 }, (_, i) => {
      const workout = i < 30 ? "w1" : "w2";
      const errorPct = (i < 30 ? 4 : 0.5) + (i % 3) * 0.1;
      return { id: `${i}`, athleteId: "a", model: "estado", modelKey: "estado@1.0.1", date: week(0, i), repKey: `${workout}|b|a|${i}`, meanS: 30, loS: 29, hiS: 31, sdS: 0.8, actualS: 30, errorPct, inside: true, crpsPct: null, logId: `${i}` };
    });
    assert.ok(!healthAlerts(reps, 0.8).some((alert) => alert.kind === "bias"));
  });

  const sessions = (count: number, errorOf: (session: number) => number) =>
    Array.from({ length: 60 }, (_, i): Outcome => {
      const session = i % count;
      return { id: `${i}`, athleteId: "a", model: "estado", modelKey: "estado@1.0.1", date: week(0, i), repKey: `w${session}|b|a|${i}`, meanS: 30, loS: 29, hiS: 31, sdS: 0.8, actualS: 30, errorPct: errorOf(session), inside: true, crpsPct: null, logId: `${i}` };
    });
  const biasOf = (list: Outcome[]) => healthAlerts(list, 0.8).find((alert) => alert.kind === "bias");

  it("one or two sessions, however consistent, never make a bias alert", () => {
    assert.equal(biasOf(sessions(1, () => 2)), undefined);
    assert.equal(biasOf(sessions(2, () => 2)), undefined);
  });

  it("flags a bias that holds over enough sessions, counting sessions", () => {
    const alert = biasOf(sessions(10, (session) => 2 + (session % 3) * 0.1));
    assert.ok(alert && alert.kind === "bias");
    assert.equal(alert.n, 10);
  });
});

describe("ledger report by model@version", () => {
  const logs: TimeLog[] = Array.from({ length: 5 }, (_, i) => ({ id: `l${i}`, workoutId: "w", blockId: "b", athleteId: "a", repNumber: i + 1, mm: 0, ss: 30, cc: 0, splits: [], stroke: "", pending: false, recordedAt: "" }));
  const entries = (model: string, modelVersion: string): LedgerEntry[] =>
    logs.map((log, i) => ({ ...item, id: `${model}${modelVersion}${i}`, workoutId: "w", blockId: "b", repNumber: log.repNumber, model, modelVersion, role: "challenger", horizon: "day", predictedAt: "" }));

  it("keeps model versions apart", () => {
    const r = ledgerReport([...entries("estado", "1.0.1"), ...entries("estado", "2.0")], logs);
    assert.deepEqual(r.map((x) => x.modelKey).sort(), ["estado@1.0.1", "estado@2.0"]);
    assert.ok(r.every((x) => x.record.n === 5 && x.nominal === 0.8));
  });
});

describe("reconcile: a written time is scored at the midpoint of its interval", () => {
  const log = (ss: number, cc: number, precisionCs?: 1 | 10 | 100): TimeLog => ({ id: "l", workoutId: "w", blockId: "b", athleteId: "a", repNumber: 1, mm: 0, ss, cc, precisionCs, splits: [], stroke: "", pending: false, recordedAt: "" });
  const entry = (meanS: number, loS: number, hiS: number): LedgerEntry => ({ ...item, id: "e", workoutId: "w", blockId: "b", repNumber: 1, meanS, loS, hiS, model: "rede", modelVersion: "1.0", role: "champion", horizon: "day", predictedAt: "" });

  it('"30" (whole seconds, [30, 31)) against a perfect midpoint prediction of 30.5 scores ~0 % and counts as inside', () => {
    const [out] = reconcile([entry(30.5, 30.3, 30.7)], [log(30, 0, 100)]);
    assert.equal(out.actualS, 30.5);
    assert.ok(Math.abs(out.errorPct) < 1e-9);
    assert.equal(out.inside, true);
  });

  it('"30,4" (tenths) is 30.45; hundredths or no precision stay as written', () => {
    assert.ok(Math.abs(reconcile([entry(30.45, 30, 31)], [log(30, 40, 10)])[0].actualS - 30.45) < 1e-9);
    assert.equal(reconcile([entry(30.47, 30, 31)], [log(30, 47, 1)])[0].actualS, 30.47);
    assert.equal(reconcile([entry(30.47, 30, 31)], [log(30, 47)])[0].actualS, 30.47);
  });
});

describe("ledger items (Task 11)", () => {
  const TODAY = "2026-12-08";
  const row = (id: string, date: string) => ({ log: { id, athleteId: "a", repNumber: 1 }, workoutId: `w-${date}`, blockId: "b", date }) as unknown as TrainingRep;
  const prediction: RedePrediction = {
    mean: 31.23456,
    lo: 30.51234,
    hi: 32.1,
    nominal: 0.8,
    model: "rede",
    factors: [],
    newKind: false,
    camada: "rede",
    modelo: "2026-12-08T03:30:00+00:00",
    entradas: ["sono", "ginasio"],
    porque: [{ key: "daysToNextCompetition", seconds: 0.412345 }, { key: "form", seconds: -0.2 }, { key: "clubWeeklyKmPerAthlete28", seconds: 0.1 }],
  };

  it("details = { camada, modelo, entradas, porque } and fit the API's 4 000 characters", () => {
    const [item] = ledgerItems(new Map([["r1", prediction]]), [row("r1", TODAY)], TODAY);
    assert.deepEqual(Object.keys(item.details), ["camada", "modelo", "entradas", "porque"]);
    assert.deepEqual(item.details, { camada: "rede", modelo: prediction.modelo, entradas: ["sono", "ginasio"], porque: [{ key: "daysToNextCompetition", seconds: 0.412 }, { key: "form", seconds: -0.2 }, { key: "clubWeeklyKmPerAthlete28", seconds: 0.1 }] });
    assert.ok(JSON.stringify(item.details).length <= 4000);
    assert.equal(item.meanS, 31.235);
    assert.equal(item.nominal, 0.8);
  });

  it("only today's session is recorded, never a future one", () => {
    const predictions = new Map([["today", prediction], ["tomorrow", prediction]]);
    const items = ledgerItems(predictions, [row("today", TODAY), row("tomorrow", "2026-12-09")], TODAY);
    assert.deepEqual(items.map((item) => item.workoutId), [`w-${TODAY}`]);
  });
});

it("models.ts: one model, rede 1.0 (the API's MODEL_VERSIONS must say the same)", () => {
  assert.deepEqual(Object.keys(LIGHT_MODELS), ["rede"]);
  assert.equal(LIGHT_MODELS.rede.version, "1.0");
  assert.equal(MODELS, LIGHT_MODELS);
});
