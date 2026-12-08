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

type Job = (sent: Record<string, string>) => Promise<{ rows: RedeRow[]; summaries: string[] }>;

/** One pass: the rows the server lacks or holds with other values, in batches; a row counts as sent only after a 200.
 * Offline, nothing is marked, so the next pass finds the same rows again. */
export async function syncRedeRows(job: Job): Promise<void> {
  const cache = await openRedeCache();
  if (!cache) return; // without a place to keep the summaries every visit would resend the whole history
  const stored = await cache.match(SENT);
  const sent = (stored ? await stored.json() : {}) as Record<string, string>;
  const { rows, summaries } = await job(sent);
  const save = () => cache.put(SENT, Response.json(sent));
  let unsaved = 0;
  for (let i = 0; i < rows.length; i += MAX_ITEMS) {
    const batch = rows.slice(i, i + MAX_ITEMS);
    try {
      await api("/api/v1/ml/rede/rows", { method: "POST", body: JSON.stringify({ items: batch }) });
    } catch (error) {
      if ((error as ApiError).status === 400) continue; // a refused batch does not hold the others back
      break; // offline or the server down: the rest goes next time
    }
    batch.forEach((row, j) => (sent[row.repId] = summaries[i + j]));
    // Saved every 10 batches too: a first upload (a club's whole history) survives the app being closed midway.
    if (++unsaved === 10) {
      await save();
      unsaved = 0;
    }
  }
  if (unsaved) await save();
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
