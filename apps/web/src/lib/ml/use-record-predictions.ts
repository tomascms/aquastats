"use client";

import { useEffect, useRef } from "react";
import { todayIso } from "../dates";
import type { Athlete, RaceSession, SeasonPlan, TimeLog, Workout } from "../types";
import type { RaceResult } from "./backtest";
import { flushQueuedPredictions, recordOrQueue } from "./ledger";
import { runMlJob } from "./ml-client";
import { fetchMlConfig } from "./ml-config";
import { loadRedeModel } from "./rede/model-cache";

/** Delay so the timing screen is fully interactive before the model runs. */
const IDLE_MS = 1500;

type Data = { athletes: Athlete[]; workouts: Workout[]; timeLogs: TimeLog[]; races?: RaceResult[]; plans?: SeasonPlan[]; raceSessions?: RaceSession[]; historyLoaded: boolean };

/**
 * When today's session is opened for timing, record what the rede model predicts for every rep that has no time yet
 * (only today's: a session days ahead is never recorded). Offline, the predictions wait on this device and are sent when
 * the connection is back; the API still refuses any that arrive after the rep's time, so a prediction is never recorded
 * after the fact, and keeps the first one, so a recorded prediction is never rewritten.
 */
export function useRecordPredictions(workout: Workout | undefined, data: Data) {
  const done = useRef(new Set<string>());
  const latest = useRef(data);
  useEffect(() => {
    latest.current = data;
  });
  const workoutId = workout?.id;
  // The model needs the whole history: predicting from the recent window alone would record worse forecasts.
  const eligible = Boolean(workout && workout.date === todayIso() && data.historyLoaded);
  useEffect(() => {
    const flush = () => void flushQueuedPredictions().catch(() => undefined);
    flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, []);
  useEffect(() => {
    if (!workoutId || !eligible || done.current.has(workoutId)) return;
    const timer = setTimeout(async () => {
      const { athletes, workouts, timeLogs, races, plans, raceSessions } = latest.current;
      const target = workouts.find((item) => item.id === workoutId);
      if (!target) return;
      done.current.add(workoutId);
      try {
        // Decided at run time: ML_REDE=off records the base. No model (none yet, other features, offline with no copy): the base too.
        const { rede } = await fetchMlConfig();
        const model = rede ? await loadRedeModel().catch(() => null) : null;
        // The model runs in a Web Worker: timing keeps answering every tap while it works.
        const result = await runMlJob({ kind: "ledger", model, enabled: rede, athletes, workouts, timeLogs, races, plans, raceSessions, workoutId: target.id });
        if (result.kind === "ledger" && result.items.length) void recordOrQueue("rede", "champion", result.items).catch(() => undefined);
      } catch {
        // The ledger never blocks timing.
      }
    }, IDLE_MS);
    return () => clearTimeout(timer);
  }, [eligible, workoutId]);
}
