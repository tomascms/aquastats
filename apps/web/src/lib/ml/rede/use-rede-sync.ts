"use client";

import { useEffect, useRef } from "react";
import { api, type ApiError } from "../../api";
import { siteRaces } from "../../rankings";
import type { AppState } from "../../types";
import { runMlJob } from "../ml-client";
import { openRedeCache } from "./model-cache";
import type { RedeRow } from "./rows";

/*
 * Sends the network model's training rows (spec §6.4) once the whole history is on the device, on any coach screen, when
 * the page is idle. The heavy part (base and features of every swum rep) runs in the Worker. The summaries of the rows
 * sent live in Cache Storage ("aq-rede"), not localStorage: ~70k reps × ~50 B is close to localStorage's 5 MB.
 */

const IDLE_MS = 5000;
const MAX_ITEMS = 500;
const SENT = "/aq-rede/sent";
/** When the last pass started (ms), next to `sent`. */
const SYNCED = "/aq-rede/synced";
const EVERY_MS = 6 * 3600_000;

type Job = (sent: Record<string, string>) => Promise<{ rows: RedeRow[]; summaries: string[] }>;

/** A cached JSON value; undefined when missing or corrupt, so a bad entry never blocks the sync for good. */
const readJson = async (cache: Cache, key: string): Promise<unknown> => (await cache.match(key))?.json().catch(() => undefined);
/** Not the static Response.json: Next targets Safari 16.4 / Firefox 111, which lack it. */
const writeJson = (cache: Cache, key: string, value: unknown) => cache.put(key, new Response(JSON.stringify(value)));

/** One pass: the rows the server lacks or holds with other values, in batches; a row counts as sent only after a 200.
 * Offline, nothing is marked, so the next pass finds the same rows again. At most one pass every 6 h: the server trains
 * once a night, and the job (~25 s on a phone) holds up the timing screen's jobs in the Worker. */
export async function syncRedeRows(job: Job, now = Date.now()): Promise<void> {
  const cache = await openRedeCache();
  if (!cache) return; // without a place to keep the summaries every visit would resend the whole history
  const last = await readJson(cache, SYNCED);
  if (typeof last === "number" && now >= last && now - last < EVERY_MS) return;
  // The attempt counts, written before the job: a Worker that runs out of memory takes the tab down, and must not do so on
  // every coach visit. After a network failure the rest goes in up to 6 h, still before the nightly training.
  await writeJson(cache, SYNCED, now);
  const stored = await readJson(cache, SENT);
  const sent = (stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}) as Record<string, string>;
  const { rows, summaries } = await job(sent);
  let unsaved = 0;
  for (let i = 0; i < rows.length; i += MAX_ITEMS) {
    const batch = rows.slice(i, i + MAX_ITEMS);
    try {
      await api("/api/v1/ml/rede/rows", { method: "POST", body: JSON.stringify({ items: batch }) });
    } catch (error) {
      if ((error as ApiError).status === 400) continue; // a refused batch does not hold the others back
      break; // offline or the server down: the rest goes on the next pass
    }
    batch.forEach((row, j) => (sent[row.repId] = summaries[i + j]));
    // Saved every 10 batches too: a first upload (a club's whole history) survives the app being closed midway.
    if (++unsaved === 10) {
      await writeJson(cache, SENT, sent);
      unsaved = 0;
    }
  }
  if (unsaved) await writeJson(cache, SENT, sent);
}

type SyncData = Pick<AppState, "role" | "historyLoaded" | "athletes" | "workouts" | "timeLogs" | "competitions" | "meetEntries" | "meetResults" | "raceSessions" | "seasonPlans">;

export function useRedeSync(data: SyncData) {
  const latest = useRef(data);
  const done = useRef(false);
  useEffect(() => {
    latest.current = data;
  });
  const ready = data.role === "coach" && data.historyLoaded;
  useEffect(() => {
    if (!ready || done.current) return;
    const timer = setTimeout(() => {
      done.current = true;
      const { athletes, workouts, timeLogs, raceSessions, seasonPlans } = latest.current;
      const races = siteRaces(athletes, latest.current);
      void syncRedeRows(async (sent) => {
        const result = await runMlJob({ kind: "rows", sent, athletes, workouts, timeLogs, races, plans: seasonPlans, raceSessions });
        return result.kind === "rows" ? result : { rows: [], summaries: [] };
      }).catch(() => undefined); // the rows never get in the coach's way
    }, IDLE_MS);
    return () => clearTimeout(timer);
  }, [ready]);
}
