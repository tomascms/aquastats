import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { TrainingRep } from "../../training-context";
import type { Athlete, TimeLog } from "../../types";
import { isPlanned } from "../backtest";
import { appTeam } from "../production";
import { generateDataset } from "../synthetic";
import { REDE_BASE_VERSION, type BaseDay } from "./base";
import { REDE_FEATURE_VERSION, REDE_GENERAL } from "./features";
import { redeRow, redeRows, rowSummary, rowsToSend, type RedeRow } from "./rows";
import { syncRedeRows } from "./use-rede-sync";

const terms = { structural: 0.1, form: 0.01, returnDeficit: 0, day: 0, session: 0, set: 0.002 };
const base: BaseDay = { mean: 30, lo: 29, hi: 31, terms, logSd: 0.02 };

function rep(id: string, over: Partial<TrainingRep> = {}, precisionCs?: 1 | 10 | 100): TrainingRep {
  return {
    log: { id, athleteId: "a", workoutId: "w", blockId: "b", repNumber: 1, mm: 0, ss: 30, cc: 0, precisionCs, splits: [], stroke: "free", pending: false, recordedAt: "" },
    timeS: 30,
    workoutId: "w",
    date: "2026-12-01",
    distanceM: 50,
    ...over,
  } as TrainingRep;
}
const features = (sleepDelta = Number.NaN) => ({ general: new Float32Array(REDE_GENERAL.length).fill(Number.NaN), health: Float32Array.of(sleepDelta, Number.NaN, Number.NaN) });
const row = (id: string, sleepDelta = Number.NaN) => redeRow(rep(id), base, features(sleepDelta));
const sentOf = (rows: RedeRow[]) => Object.fromEntries(rows.map((r) => [r.repId, rowSummary(r)]));

describe("linhas da rede: o que se envia", () => {
  it("a linha leva o formato da API: versões, base, NaN → null, tempo e precisão", () => {
    const r = redeRow(rep("r1", { timeS: 31.5 }, 100), base, features(1.5));
    assert.equal(r.featureVersion, REDE_FEATURE_VERSION);
    assert.equal(r.baseVersion, REDE_BASE_VERSION);
    assert.deepEqual([r.baseLoDay, r.baseMeanDay, r.baseHiDay], [29, 30, 31]);
    const wire = JSON.parse(JSON.stringify(r)) as { features: unknown[]; health: unknown[] };
    assert.equal(wire.features.length, 31);
    assert.ok(wire.features.every((v) => v === null));
    assert.deepEqual(wire.health, [1.5, null, null]);
    assert.deepEqual([r.timeMid, r.precision], [31.5, 100]);
    assert.equal(redeRow(rep("r2"), base, features()).precision, 1);
  });

  it("sono metido depois (sleepDelta NaN → 1,5) reenvia a linha; uma igual não volta", () => {
    const before = row("r1");
    const sent = sentOf([before, row("r2")]);
    const after = row("r1", 1.5);
    assert.notEqual(rowSummary(after), rowSummary(before));
    assert.deepEqual(rowsToSend([after, row("r2"), row("r3")], sent).map((r) => r.repId), ["r1", "r3"]);
    assert.deepEqual(rowsToSend([before, row("r2")], sent), []);
  });
});

// Equipa sintética (seed de afinação) pelo caminho do Worker: appTeam → base → features → linhas.
const data = generateDataset("arranque", 2);
const athletes: Athlete[] = data.athletes.map((a) => ({
  id: a.id, name: a.name, isPlaceholder: false, primaryStroke: a.primaryStroke, teamId: "team", groupName: a.group, gender: a.gender,
}));
const workouts = data.workouts;
const swum = [...appTeam(athletes, workouts, data.timeLogs).team.rows.values()].flat().filter((r) => !isPlanned(r));
const target = swum.find((r) => r.distanceM === 50)!;
const withLog = (id: string, patch: Partial<TimeLog>) => data.timeLogs.map((log) => (log.id === id ? { ...log, ...patch } : log));

describe("linhas da rede: job do Worker", () => {
  it("só reps nadadas, plausíveis, não saltadas e com base; reenviar o mesmo histórico não manda nada", () => {
    const first = redeRows({ athletes, workouts, timeLogs: data.timeLogs }, {});
    assert.ok(first.rows.length > 100, `${first.rows.length} linhas`);
    assert.ok(first.rows.length <= swum.length);
    assert.deepEqual(first.summaries, first.rows.map(rowSummary));
    for (const r of first.rows) assert.ok(r.baseLoDay > 0 && r.baseLoDay <= r.baseMeanDay && r.baseMeanDay <= r.baseHiDay && r.features.length === 31 && r.health?.length === 3);
    const sent = Object.fromEntries(first.rows.map((r, i) => [r.repId, first.summaries[i]]));
    assert.deepEqual(redeRows({ athletes, workouts, timeLogs: data.timeLogs }, sent).rows, []);

    const skipped = first.rows[3].repId;
    const wild = first.rows[5].repId;
    // Por enviar (gravado sem rede): o servidor recusá-lo-ia (skippedInvalid) com um 200 e a linha ficava marcada como enviada.
    const pending = first.rows[7].repId;
    const patch: Record<string, Partial<TimeLog>> = { [skipped]: { skipped: true }, [wild]: { mm: 59, ss: 0, cc: 0 }, [pending]: { pending: true } };
    const timeLogs = data.timeLogs.map((log) => ({ ...log, ...patch[log.id] }));
    const ids = new Set(redeRows({ athletes, workouts, timeLogs }, {}).rows.map((r) => r.repId));
    assert.ok(!ids.has(skipped) && !ids.has(wild) && !ids.has(pending));
  });

  it('tempo corrigido de "31" para "31,4": timeMid e precisão mudam e a linha é reenviada', () => {
    const id = target.log.id;
    const first = redeRows({ athletes, workouts, timeLogs: withLog(id, { mm: 0, ss: 31, cc: 0, precisionCs: 100 }) }, {});
    const before = first.rows.find((r) => r.repId === id)!;
    assert.deepEqual([before.timeMid, before.precision], [31.5, 100]);
    const sent = Object.fromEntries(first.rows.map((r, i) => [r.repId, first.summaries[i]]));
    const again = redeRows({ athletes, workouts, timeLogs: withLog(id, { mm: 0, ss: 31, cc: 40, precisionCs: 10 }) }, sent);
    const after = again.rows.find((r) => r.repId === id);
    assert.ok(after, "linha reenviada");
    assert.ok(Math.abs(after.timeMid - 31.45) < 1e-9);
    assert.equal(after.precision, 10);
  });
});

// Cache Storage em memória e a API simulada.
let store: Map<string, Response>;
let posts: number[];
let online: boolean;
let jobs: number;
let clock: number;
const HOUR = 3600_000;
const realFetch = globalThis.fetch;
const g = globalThis as { caches?: unknown };
beforeEach(() => {
  store = new Map();
  posts = [];
  online = true;
  jobs = 0;
  clock = Date.UTC(2026, 11, 8, 9);
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, response: Response) => void store.set(key, response),
    delete: async (key: string) => store.delete(key),
  };
  g.caches = { open: async () => cache };
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    if (!online) throw new TypeError("Failed to fetch");
    const items = (JSON.parse(String(init.body)) as { items: RedeRow[] }).items;
    posts.push(items.length);
    return new Response(JSON.stringify({ stored: items.length, skippedInvalid: 0 }));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete g.caches;
});

/** O job do Worker, simulado: as linhas de agora menos as já enviadas. */
const job = (rows: () => RedeRow[]) => async (sent: Record<string, string>) => {
  jobs += 1;
  const out = rowsToSend(rows(), sent);
  return { rows: out, summaries: out.map(rowSummary) };
};
/** Um envio 7 h depois do anterior (fora do limite de 6 h). */
const sync = (rows: () => RedeRow[]) => syncRedeRows(job(rows), (clock += 7 * HOUR));

describe("linhas da rede: envio", () => {
  it("lotes de ≤ 500; depois dos 200 nada volta a ir", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => row(`r${i}`));
    await sync(() => rows);
    assert.deepEqual(posts, [500, 500, 1]);
    await sync(() => rows);
    assert.deepEqual(posts, [500, 500, 1]);
  });

  it("sono metido dias depois com o aparelho sem rede: não grava; a linha vai na tentativa seguinte, 6 h depois", async () => {
    let rows = [row("r1"), row("r2")];
    await syncRedeRows(job(() => rows), clock);
    assert.deepEqual(posts, [2]);
    rows = [row("r1", 1.5), row("r2")];
    online = false;
    await syncRedeRows(job(() => rows), clock + 7 * HOUR);
    online = true;
    // A tentativa falhada conta para o limite (Ruling 31): 1 h depois não corre; 6 h depois a linha vai.
    await syncRedeRows(job(() => rows), clock + 8 * HOUR);
    assert.deepEqual(posts, [2]);
    await syncRedeRows(job(() => rows), clock + 13 * HOUR);
    assert.deepEqual(posts, [2, 1]);
    await syncRedeRows(job(() => rows), clock + 20 * HOUR);
    assert.deepEqual(posts, [2, 1]);
  });

  it("um job que rebenta (Worker sem memória) também conta: não volta a correr antes de 6 h", async () => {
    const crash = async () => {
      jobs += 1;
      throw new Error("out of memory");
    };
    await assert.rejects(syncRedeRows(crash, clock));
    await syncRedeRows(job(() => [row("r1")]), clock + HOUR);
    assert.equal(jobs, 1);
    await syncRedeRows(job(() => [row("r1")]), clock + 6 * HOUR);
    assert.equal(jobs, 2);
  });

  it("sem Response.json estático (Safari 16.4, Firefox 111, alvos do Next): grava o enviado na mesma", async () => {
    const R = Response as { json?: unknown };
    const json = R.json;
    R.json = undefined;
    try {
      await sync(() => [row("r1")]);
      await sync(() => [row("r1")]);
    } finally {
      R.json = json;
    }
    assert.deepEqual(posts, [1]);
  });

  it("cache corrompida (JSON inválido ou null) não bloqueia o envio: corre, reenvia e regrava", async () => {
    for (const body of ["{corrompido", "null"]) {
      store.set("/aq-rede/sent", new Response(body));
      store.set("/aq-rede/synced", new Response(body));
      posts = [];
      await sync(() => [row("r1")]);
      assert.deepEqual(posts, [1]);
      await sync(() => [row("r1")]);
      assert.deepEqual(posts, [1]);
    }
  });

  it("no máximo de 6 em 6 horas: sem envio anterior ou com um antigo corre o job; com um recente não", async () => {
    const rows = [row("r1")];
    await syncRedeRows(job(() => rows), clock);
    assert.equal(jobs, 1);
    await syncRedeRows(job(() => rows), clock + 5 * HOUR);
    assert.equal(jobs, 1);
    await syncRedeRows(job(() => rows), clock + 6 * HOUR);
    assert.equal(jobs, 2);
  });

  it("primeiro envio longo com a app fechada a meio: os 10 primeiros lotes já ficaram gravados", async () => {
    const rows = Array.from({ length: 5500 }, (_, i) => row(`r${i}`));
    const answer = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = ((url: string, init: RequestInit) => (++calls > 10 ? new Promise(() => undefined) : answer(url, init))) as typeof fetch;
    void sync(() => rows); // o 11.º lote nunca responde: a app fechou
    while (calls <= 10) await new Promise((resolve) => setTimeout(resolve, 1));
    globalThis.fetch = answer;
    await sync(() => rows);
    assert.deepEqual(posts, [...Array(10).fill(500), 500]);
  });

  it("um lote recusado (400) não trava os outros nem fica marcado como enviado", async () => {
    const rows = Array.from({ length: 600 }, (_, i) => row(`r${i}`));
    let calls = 0;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      calls += 1;
      if (calls === 1) return Response.json({ detail: "Versão inválida." }, { status: 400 });
      const items = (JSON.parse(String(init.body)) as { items: RedeRow[] }).items;
      posts.push(items.length);
      return Response.json({ stored: items.length, skippedInvalid: 0 });
    }) as typeof fetch;
    await sync(() => rows);
    assert.deepEqual(posts, [100]);
    await sync(() => rows);
    assert.deepEqual(posts, [100, 500]);
  });
});
