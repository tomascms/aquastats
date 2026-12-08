"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { siteRaces } from "../../rankings";
import type { AppState, TimeLog } from "../../types";
import { fetchLedger } from "../ledger";
import { runMlJob } from "../ml-client";
import { fetchMlConfig } from "../ml-config";
import { loadRedeModel } from "./model-cache";
import { screenPredictions, type Correction, type ScreenPrediction } from "./screen";

/*
 * The prediction each swum rep on screen is compared with (spec §6.7), once the whole history is on the device and the
 * page is idle. The day base and the reps' inputs run in the Worker ("screen" job); the ledger and the nightly
 * corrections come from the API, for the coach only (both are coach routes). ML_REDE=off: no corrections, no model.
 */

const IDLE_MS = 1500;

type Data = Pick<AppState, "role" | "historyLoaded" | "athletes" | "workouts" | "timeLogs" | "competitions" | "meetEntries" | "meetResults" | "raceSessions" | "seasonPlans">;

/** `logs`: the timed reps on screen; `since`: the first date on screen; `athleteId`: the one athlete on screen, if one. */
export function useScreenPrediction(data: Data, logs: TimeLog[], since: string, athleteId?: string): Map<string, ScreenPrediction> | undefined {
  const [previsto, setPrevisto] = useState<Map<string, ScreenPrediction>>();
  const latest = useRef({ data, logs, since, athleteId });
  useEffect(() => {
    latest.current = { data, logs, since, athleteId };
  });
  // Runs again only when the reps on screen change, not on every store update: the job is the whole history's base.
  const key = data.historyLoaded && logs.length ? `${since}|${athleteId ?? ""}|${logs.map((log) => log.id).join(",")}` : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(async () => {
      const { data, logs, since, athleteId } = latest.current;
      const { athletes, workouts, timeLogs, raceSessions, seasonPlans } = data;
      const coach = data.role === "coach";
      try {
        const { rede } = await fetchMlConfig();
        const [job, model, ledger, corrections] = await Promise.all([
          runMlJob({ kind: "screen", repIds: logs.map((log) => log.id), athletes, workouts, timeLogs, races: siteRaces(athletes, data), plans: seasonPlans, raceSessions }),
          coach && rede ? loadRedeModel().catch(() => null) : null,
          coach ? fetchLedger(athleteId, since).catch(() => []) : [],
          coach && rede ? api<Correction[]>(`/api/v1/ml/rede/corrections?since=${since}`).catch(() => []) : [],
        ]);
        if (live && job.kind === "screen") setPrevisto(screenPredictions(logs, job.reps, ledger, corrections, model?.conformal ?? 1));
      } catch {
        // No prediction: the cells stay without one.
      }
    }, IDLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  return previsto;
}
