"use client";

import { explainSession, type SessionExplain } from "@/components/analise/tempos-reps";
import { bestsByEvent, expectedTimes } from "@/lib/coach-analysis";
import { addDays } from "@/lib/dates";
import { personalBests, raceRecords } from "@/lib/rankings";
import { sessionReport, type Audience, type SessionReport } from "@/lib/session-report";
import { annotateTrainingReps, isPlausibleRep } from "@/lib/training-context";
import type { AttendanceSession, Athlete, Competition, MeetEntry, MeetResult, RaceSession, TimeLog, Workout } from "@/lib/types";

type State = { workouts: Workout[]; timeLogs: TimeLog[]; competitions: Competition[]; meetEntries: MeetEntry[]; meetResults: MeetResult[]; raceSessions: RaceSession[]; attendance?: AttendanceSession[] };

/** One athlete's session read: report + coach explanation. 90 days before is enough (targets look back 42). */
export function readSession(athlete: Athlete, workout: Workout, state: State, audience: Audience, withPrediction: boolean, days = 90): { report: SessionReport; explain: SessionExplain | null } {
  const wellness = athlete.wellness ?? [];
  const from = addDays(workout.date, -days);
  // Annotation only needs the same week before each rep, so a week of margin is enough.
  const windowed = state.workouts.filter((w) => w.date >= addDays(from, -7) && w.date <= workout.date);
  const rows = annotateTrainingReps(windowed, state.timeLogs, athlete.id, wellness).filter((r) => isPlausibleRep(r) && r.date >= from);
  const bests = bestsByEvent(personalBests(raceRecords(state.competitions, state.meetEntries, state.meetResults, state.raceSessions, athlete.id, athlete.seedRecords)));
  const expected = expectedTimes(rows, bests);
  const mine = rows.filter((r) => r.workoutId === workout.id);
  const report = sessionReport(mine, expected, { workouts: state.workouts, wellness, athleteId: athlete.id, attendance: state.attendance }, audience);
  return {
    report,
    explain: withPrediction ? explainSession(rows, workout.id, report.sets, wellness, athlete.gender ?? "") : null,
  };
}
