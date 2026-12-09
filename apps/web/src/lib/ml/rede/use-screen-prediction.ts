"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { addDays } from "../../dates";
import { siteRaces } from "../../rankings";
import type { AppState, TimeLog } from "../../types";
import { fetchLedger } from "../ledger";
import { runMlJob } from "../ml-client";
import { fetchMlConfig } from "../ml-config";
import type { MlJob, MlJobResult } from "../ml-jobs";
import { loadRedeModel } from "./model-cache";
import { screenPredictions, type Correction, type ScreenPrediction, type ScreenRep } from "./screen";
import type { RedeModel } from "./trees";

/*
 * The prediction each swum rep on screen is compared with (spec §6.7), once the whole history is on the device and the
 * page is idle. The day base and the reps' inputs run in the Worker ("screen" job); the ledger and the nightly
 * corrections come from the API, for exactly the dates on screen. ML_REDE=off: no corrections, no model.
 */

const IDLE_MS = 1500;

type Data = Pick<AppState, "role" | "historyLoaded" | "athletes" | "workouts" | "timeLogs" | "competitions" | "meetEntries" | "meetResults" | "raceSessions" | "seasonPlans">;

/** One screen job's result: the predictions of the reps on screen, the job's day base and inputs of every rep it was
 * given (`reps`), and the network model it used (null: none yet, or ML_REDE=off). */
export type Screen = { predictions: Map<string, ScreenPrediction>; reps: Record<string, ScreenRep>; model: RedeModel | null };

/**
 * The screen's predictions of `logs` (the timed reps on screen, dated `since`..`until`). Coach only: the ledger,
 * corrections and model are coach routes, and a swimmer's base fallback would differ from the coach's ledger number for
 * the same rep (Ruling 35), so a swimmer gets none, with nothing fetched or computed. `earlier`: reps not on screen whose
 * base and inputs the same job also gives (Tempos explicados counts them for each factor's support); the ledger and
 * corrections stay those of `since`..`until`.
 */
export async function loadScreen(
  data: Data,
  logs: TimeLog[],
  since: string,
  until: string,
  athleteId?: string,
  earlier: TimeLog[] = [],
  run: (job: MlJob) => Promise<MlJobResult> = runMlJob,
): Promise<Screen | undefined> {
  if (data.role !== "coach" || !logs.length) return undefined;
  const { athletes, workouts, timeLogs, raceSessions, seasonPlans } = data;
  const { rede } = await fetchMlConfig();
  const windows = weekWindows(since, until);
  const byWeek = <T>(get: (since: string, until: string) => Promise<T[]>) =>
    Promise.all(windows.map(([s, u]) => get(s, u).catch(() => [] as T[]))).then((parts) => parts.flat());
  const [job, model, ledger, corrections] = await Promise.all([
    run({ kind: "screen", repIds: [...logs, ...earlier].map((log) => log.id), athletes, workouts, timeLogs, races: siteRaces(athletes, data), plans: seasonPlans, raceSessions }),
    rede ? loadRedeModel().catch(() => null) : null,
    byWeek((s, u) => fetchLedger(athleteId, s, u)),
    rede ? byWeek((s, u) => api<Correction[]>(`/api/v1/ml/rede/corrections?${new URLSearchParams({ since: s, until: u, ...(athleteId ? { athleteId } : {}) })}`)) : [],
  ]);
  return job.kind === "screen" ? { predictions: screenPredictions(logs, job.reps, ledger, corrections, model?.conformal ?? 1), reps: job.reps, model } : undefined;
}

export const loadScreenPrediction = (data: Data, logs: TimeLog[], since: string, until: string, athleteId?: string, run?: (job: MlJob) => Promise<MlJobResult>) =>
  loadScreen(data, logs, since, until, athleteId, [], run).then((screen) => screen?.predictions);

/** `since`..`until` in back-to-back windows of at most 7 days: a team's week (~5 400 reps) stays far under each route's
 * 20 000-row cap, so no old week is cut off in silence (Ruling 38). */
export function weekWindows(since: string, until: string): [string, string][] {
  const out: [string, string][] = [];
  for (let start = since; start <= until; start = addDays(start, 7)) {
    const end = addDays(start, 6);
    out.push([start, end < until ? end : until]);
  }
  return out;
}

/** What is on screen: "" when nothing is to be computed (not a coach, history still loading, no reps). The job runs
 * again only when this changes, not on every store update: it is the whole history's base. */
export function screenKey(data: Pick<Data, "role" | "historyLoaded">, logs: TimeLog[], since: string, until: string, athleteId?: string): string {
  return data.role === "coach" && data.historyLoaded && logs.length ? `${since}|${until}|${athleteId ?? ""}|${logs.map((log) => log.id).join(",")}` : "";
}

type Held<T> = { key: string; value: T };

/** Only what was computed for what is on screen now: one athlete's never reaches the team view, or another athlete's. */
export const heldFor = <T>(held: Held<T> | undefined, key: string) => (key !== "" && held?.key === key ? held.value : undefined);

/** The screen job's result for what is on screen: undefined until it is in, null when there is none (it failed).
 * `athleteId`: the one athlete on screen, if one; `earlier`: as in `loadScreen`. */
export function useScreen(data: Data, logs: TimeLog[], since: string, until: string, athleteId?: string, earlier: TimeLog[] = []): Screen | null | undefined {
  const [held, setHeld] = useState<Held<Screen | null>>();
  const latest = useRef({ data, logs, since, until, athleteId, earlier });
  useEffect(() => {
    latest.current = { data, logs, since, until, athleteId, earlier };
  });
  const shown = screenKey(data, logs, since, until, athleteId);
  const key = shown && `${shown}|${earlier.map((log) => log.id).join(",")}`;
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      const { data, logs, since, until, athleteId, earlier } = latest.current;
      void loadScreen(data, logs, since, until, athleteId, earlier)
        .catch(() => undefined) // no prediction: the cells stay without one
        .then((screen) => {
          if (live) setHeld({ key, value: screen ?? null });
        });
    }, IDLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  return heldFor(held, key);
}

export const useScreenPrediction = (data: Data, logs: TimeLog[], since: string, until: string, athleteId?: string): Map<string, ScreenPrediction> | undefined =>
  useScreen(data, logs, since, until, athleteId)?.predictions;
