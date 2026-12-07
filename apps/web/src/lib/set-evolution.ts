import { sessionKey, stateOf, type RepState } from "./explained-times";
import { writtenTime } from "./swim-time";
import type { TrainingRep } from "./training-context";
import type { Intensity } from "./types";

/** Same kind of set: pool, stroke, distance, zone, gear, rest and how many reps. */
export const setTypeKey = (r: TrainingRep) =>
  `${r.course}|${r.stroke}|${r.distanceM}|${r.intensity}|${[...r.gear].sort().join("+")}|${r.restSeconds ?? "-"}|${r.segmentReps}`;

export type SetVisit = { date: string; workoutId: string; bestS: number; worstS: number; bestWritten: string; worstWritten: string };
export type SetTrend = {
  key: string;
  reps: number;
  distanceM: number;
  intensity: Intensity;
  restSeconds: number | null;
  visits: SetVisit[];
  window: 1 | 2;
  firstBestS: number;
  lastBestS: number;
  firstBestWritten: string;
  lastBestWritten: string;
  pct: number;
  state: RepState;
};

/**
 * Evolution of each kind of main set in [from, to]: the best rep of the first visits against the best of the last
 * (two each with ≥ 4 visits, else one), so one bad day at either end doesn't flip the trend. Fewer than 2 visits: none.
 */
export function setTrends(reps: TrainingRep[], from: string, to: string): SetTrend[] {
  const byType = new Map<string, TrainingRep[]>();
  for (const row of reps) {
    if (row.blockType !== "main" || row.timeS <= 0 || row.date < from || row.date > to) continue;
    const key = setTypeKey(row);
    byType.set(key, [...(byType.get(key) ?? []), row]);
  }
  const trends: SetTrend[] = [];
  for (const [key, rows] of byType) {
    const bySession = new Map<string, TrainingRep[]>();
    for (const row of rows) bySession.set(sessionKey(row), [...(bySession.get(sessionKey(row)) ?? []), row]);
    const visits = [...bySession.values()]
      .map((session) => {
        const best = session.reduce((a, b) => (b.timeS < a.timeS ? b : a));
        const worst = session.reduce((a, b) => (b.timeS > a.timeS ? b : a));
        return { date: session[0].date, workoutId: session[0].workoutId, bestS: best.timeS, worstS: worst.timeS, bestWritten: writtenTime(best.log), worstWritten: writtenTime(worst.log) };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.workoutId.localeCompare(b.workoutId));
    if (visits.length < 2) continue;
    const window = visits.length >= 4 ? 2 : 1;
    const bestOf = (list: SetVisit[]) => list.reduce((a, b) => (b.bestS < a.bestS ? b : a));
    const firstBest = bestOf(visits.slice(0, window));
    const lastBest = bestOf(visits.slice(-window));
    const firstBestS = firstBest.bestS;
    const lastBestS = lastBest.bestS;
    const pct = (lastBestS / firstBestS - 1) * 100;
    const { segmentReps, distanceM, intensity, restSeconds } = rows[0];
    trends.push({ key, reps: segmentReps, distanceM, intensity, restSeconds, visits, window, firstBestS, lastBestS, firstBestWritten: firstBest.bestWritten, lastBestWritten: lastBest.bestWritten, pct, state: stateOf(pct) });
  }
  return trends;
}
