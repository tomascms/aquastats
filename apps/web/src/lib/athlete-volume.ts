import { workoutMeters } from "./rankings";
import type { AttendanceSession, Workout } from "./types";

/** Metres this athlete really swam in the workout: absent 0; else the marked volume, else the prescribed metres. */
export function athleteVolumeM(workout: Workout, athleteId: string, attendance: AttendanceSession[]): number {
  if (!workout.athleteIds.includes(athleteId)) return 0;
  const mark = attendance.find((s) => s.workoutId === workout.id)?.marks.find((m) => m.athleteId === athleteId);
  if (mark?.status === "absent") return 0;
  return mark && mark.volumeM > 0 ? mark.volumeM : workoutMeters(workout);
}
