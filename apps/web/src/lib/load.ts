import { athleteVolumeM } from "./athlete-volume";
import { vsUsual, type Usual } from "./coach-verdict";
import { addDays } from "./dates";
import { workoutMeters } from "./rankings";
import { workoutBands } from "./season";
import type { AttendanceSession, Workout } from "./types";

/* One definition of training load: metres the athlete really swam (athleteVolumeM), summed over calendar windows. */

/** Metres really swum on the days from..to (inclusive). */
export function athleteMetersBetween(workouts: Workout[], athleteId: string, attendance: AttendanceSession[], from: string, to: string): number {
  return workouts.filter((w) => w.date >= from && w.date <= to).reduce((sum, w) => sum + athleteVolumeM(w, athleteId, attendance), 0);
}

/** Metres per calendar week (Monday start) for each given week start; empty weeks are 0. */
export function weeklyMeters(workouts: Workout[], athleteId: string, attendance: AttendanceSession[], weekStarts: string[]): number[] {
  return weekStarts.map((start) => athleteMetersBetween(workouts, athleteId, attendance, start, addDays(start, 6)));
}

/** Share of the prescribed metres this athlete really swam in the workout (absent 0; no metres prescribed 1). */
export function swumShare(workout: Workout, athleteId: string, attendance: AttendanceSession[]): number {
  const planned = workoutMeters(workout);
  return planned > 0 ? athleteVolumeM(workout, athleteId, attendance) / planned : 1;
}

/** Intensity-weighted load per week (scaled by the share of the prescribed metres really swum), up to `today`. Only for trainingSignals. */
export function weightedWeeklyLoad(workouts: Workout[], athleteId: string, attendance: AttendanceSession[], weekStarts: string[], today: string): number[] {
  return weekStarts.map((start) => {
    const end = addDays(start, 6);
    return workouts
      .filter((w) => w.athleteIds.includes(athleteId) && w.date >= start && w.date <= end && w.date <= today)
      .reduce((sum, w) => {
        return sum + workoutBands(w).load * swumShare(w, athleteId, attendance);
      }, 0);
  });
}

/** The last complete week (last item) against the 4 before it. */
export function loadVsUsual(weekly: number[]): Usual | null {
  if (!weekly.length) return null;
  return vsUsual(weekly[weekly.length - 1], weekly.slice(-5, -1));
}

export const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(later) - Date.parse(earlier)) / 86_400_000);

/** Metres in the 7 days up to `date` vs the weekly mean of the 21 days before (% change), or null. */
export function loadChangePct(workouts: Workout[], athleteId: string, date: string, attendance: AttendanceSession[] = []): number | null {
  let now = 0;
  let before = 0;
  for (const w of workouts) {
    if (!w.athleteIds.includes(athleteId)) continue;
    const d = daysBetween(date, w.date);
    if (d >= 0 && d < 7) now += athleteVolumeM(w, athleteId, attendance);
    else if (d >= 7 && d < 28) before += athleteVolumeM(w, athleteId, attendance);
  }
  return before > 0 ? ((now - before / 3) / (before / 3)) * 100 : null;
}
