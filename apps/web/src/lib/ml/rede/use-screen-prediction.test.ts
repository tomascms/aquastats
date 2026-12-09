import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { TimeLog } from "../../types";
import type { MlJob, MlJobResult } from "../ml-jobs";
import { addDays } from "../../dates";
import { heldFor, loadScreen, loadScreenPrediction, screenKey, weekWindows } from "./use-screen-prediction";

type Data = Parameters<typeof loadScreenPrediction>[0];

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const DAY = "2026-11-03";
const logs = [{ id: "l1", workoutId: "w", blockId: "b", athleteId: "a", repNumber: 1 } as TimeLog];
const data = (role: "coach" | "swimmer"): Data => ({ role, historyLoaded: true, athletes: [], workouts: [], timeLogs: logs, raceSessions: [], seasonPlans: [] }) as unknown as Data;

/** Records every URL asked; the model is absent (204), everything else an empty list or the switch on. */
function serve(): string[] {
  const urls: string[] = [];
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    urls.push(String(url));
    if (String(url).endsWith("/ml/rede/model")) return new Response(null, { status: 204 });
    const body = String(url) === "/api/ml-config" ? { rede: true } : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return urls;
}

describe("previsão do ecrã: pedidos", () => {
  it("o ledger e as correções pedem exatamente as datas do ecrã (since e until)", async () => {
    const urls = serve();
    const jobs: MlJob[] = [];
    const run = async (job: MlJob): Promise<MlJobResult> => (jobs.push(job), { kind: "screen", reps: {} });
    assert.deepEqual(await loadScreenPrediction(data("coach"), logs, DAY, DAY, "a", run), new Map());
    assert.ok(urls.includes(`/api/v1/predictions?athleteId=a&since=${DAY}&until=${DAY}`), urls.join(" "));
    assert.ok(urls.includes(`/api/v1/ml/rede/corrections?since=${DAY}&until=${DAY}&athleteId=a`), urls.join(" "));
    assert.deepEqual(jobs.map((job) => job.kind === "screen" && job.repIds), [["l1"]]);
  });

  it("30 dias: o ledger e as correções em 5 pedidos de ≤ 7 dias cada, sem buracos nem sobreposições", async () => {
    const [from, to] = ["2026-11-01", "2026-11-30"];
    const windows = weekWindows(from, to);
    assert.equal(windows.length, 5);
    windows.forEach(([since, until], i) => {
      assert.ok(since <= until && until <= addDays(since, 6), `${since}..${until}`);
      assert.equal(since, i ? addDays(windows[i - 1][1], 1) : from);
    });
    assert.equal(windows.at(-1)![1], to);
    const urls = serve();
    await loadScreenPrediction(data("coach"), logs, from, to, undefined, async () => ({ kind: "screen", reps: {} }));
    const asked = (path: string) => urls.filter((url) => url.startsWith(path)).map((url) => [...new URLSearchParams(url.split("?")[1]).values()].join(".."));
    const expected = windows.map(([since, until]) => `${since}..${until}`);
    assert.deepEqual(asked("/api/v1/predictions?").sort(), expected);
    assert.deepEqual(asked("/api/v1/ml/rede/corrections?").sort(), expected);
  });

  it("reps anteriores (suporte dos tempos explicados): no mesmo job, sem previsão nem pedidos de outras datas", async () => {
    const urls = serve();
    const jobs: MlJob[] = [];
    const base = { mean: 31, lo: 30, hi: 32, terms: { structural: 0, form: 0, returnDeficit: 0, day: 0, session: 0, set: 0 }, logSd: 0.02 };
    const run = async (job: MlJob): Promise<MlJobResult> => (jobs.push(job), { kind: "screen", reps: { l1: { base, entradas: [] }, l0: { base, entradas: [], valores: [1] } } });
    const earlier = [{ ...logs[0], id: "l0", workoutId: "w0" }];
    const screen = (await loadScreen(data("coach"), logs, DAY, DAY, "a", earlier, run))!;
    assert.deepEqual(jobs.map((job) => job.kind === "screen" && job.repIds), [["l1", "l0"]]);
    assert.deepEqual([...screen.predictions.keys()], ["l1"]);
    assert.deepEqual(Object.keys(screen.reps).sort(), ["l0", "l1"]);
    assert.equal(screen.model, null); // 204: no model yet
    assert.deepEqual(urls.filter((url) => url.includes("since=")).map((url) => url.includes(`since=${DAY}&until=${DAY}`)), [true, true]);
  });

  it("a sessão da equipa pede as correções de todos (sem athleteId)", async () => {
    const urls = serve();
    await loadScreenPrediction(data("coach"), logs, DAY, DAY, undefined, async () => ({ kind: "screen", reps: {} }));
    assert.ok(urls.includes(`/api/v1/ml/rede/corrections?since=${DAY}&until=${DAY}`), urls.join(" "));
    assert.ok(urls.includes(`/api/v1/predictions?since=${DAY}&until=${DAY}`), urls.join(" "));
  });

  it("as previsões de um atleta não passam para a vista de equipa nem para outro atleta", () => {
    const athleteKey = screenKey(data("coach"), logs, DAY, "2026-11-30", "a");
    const held = { key: athleteKey, value: new Map([["l1", { mean: 31, lo: 30, hi: 32, source: "ledger" as const, porque: [], revistaCom: [] }]]) };
    assert.equal(heldFor(held, athleteKey)?.get("l1")?.mean, 31);
    // Back to the team view: no reps asked, so nothing is shown from the athlete's map.
    assert.equal(heldFor(held, screenKey(data("coach"), [], DAY, "2026-11-30")), undefined);
    const other = [{ ...logs[0], id: "l2", athleteId: "b" }];
    assert.equal(heldFor(held, screenKey(data("coach"), other, DAY, "2026-11-30", "b")), undefined);
    assert.equal(screenKey(data("swimmer"), logs, DAY, DAY, "a"), "");
  });

  it("na vista do nadador não há previsto: nada é pedido nem calculado", async () => {
    const urls = serve();
    let ran = false;
    const run = async (): Promise<MlJobResult> => ((ran = true), { kind: "screen", reps: {} });
    assert.equal(await loadScreenPrediction(data("swimmer"), logs, DAY, DAY, "a", run), undefined);
    assert.deepEqual(urls, []);
    assert.equal(ran, false);
  });
});
