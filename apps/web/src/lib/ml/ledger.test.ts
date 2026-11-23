import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { MODELS } from "./production";
import { MODELS as LIGHT_MODELS } from "./models";
import { V1_VERSION } from "./v1";
import { flushQueuedPredictions, healthAlerts, ledgerReport, persistentAlerts, promotionReport, recordOrQueue, splitBlinded, type LedgerEntry, type LedgerItem, type Outcome } from "./ledger";
import type { TimeLog } from "../types";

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
    await recordOrQueue("estado", "challenger", [item]);
    assert.ok(storage.getItem("aq_ledger_queue"), "queued");
    online();
    assert.equal(await flushQueuedPredictions(), 1);
    assert.equal(storage.getItem("aq_ledger_queue"), null, "queue emptied");
    assert.equal(calls.length, 1);
    assert.match(calls[0], /"model":"estado"/);
  });

  it("does not retry what the server already answered, even with a refusal", async () => {
    online(400);
    await recordOrQueue("estado", "challenger", [item]);
    assert.equal(storage.getItem("aq_ledger_queue"), null);
  });

  it("sends a queued batch under the version that made it, not the current one", async () => {
    offline();
    await recordOrQueue("estado", "challenger", [item]);
    const queued = JSON.parse(storage.getItem("aq_ledger_queue")!);
    assert.equal(queued[0].modelVersion, LIGHT_MODELS.estado.version);
    queued[0].modelVersion = "0.9.0"; // as if the app updated while the batch waited
    storage.setItem("aq_ledger_queue", JSON.stringify(queued));
    online();
    assert.equal(await flushQueuedPredictions(), 1);
    assert.match(calls[0], /"modelVersion":"0\.9\.0"/);
  });

  it("keeps a batch queued while the network is still down", async () => {
    offline();
    await recordOrQueue("atual", "champion", [item]);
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

  it("pilot blind rule: v3@3.0 yields no metrics, only a count", () => {
    const all = [...entries("atual", "1"), ...entries("v3", "3.0")];
    const { visible, blindCounts } = splitBlinded(all);
    assert.deepEqual([...blindCounts], [["v3@3.0", 5]]);
    assert.deepEqual(ledgerReport(visible, logs).map((x) => x.modelKey), ["atual@1"]);
  });

  it("promotion pairs only the same version", () => {
    const outcome = (modelKey: string, k: number): Outcome => ({ id: `${modelKey}${k}`, athleteId: "a", model: modelKey.split("@")[0], modelKey, date: "2026-01-05", repKey: `k${k}`, meanS: 30, loS: 29, hiS: 31, sdS: 0.5, actualS: 30, errorPct: 1, inside: true, crpsPct: null, logId: `l${k}` });
    const champion = `${MODELS.atual.id}@${MODELS.atual.version}`;
    const outcomes = Array.from({ length: 10 }, (_, k) => [outcome(champion, k), outcome("estado@2.0", k)]).flat();
    assert.equal(promotionReport(outcomes, "atual", "estado").paired, 0);
    outcomes.push(outcome(`estado@${MODELS.estado.version}`, 0));
    assert.equal(promotionReport(outcomes, "atual", "estado").paired, 1);
  });
});

it("models.ts keeps the frozen v1 version (it can't import v1.ts without loading the model)", () => {
  assert.equal(LIGHT_MODELS.estado.version, V1_VERSION);
  assert.equal(MODELS, LIGHT_MODELS);
});
