import { athleteVolumeM } from "./athlete-volume";
import { addDays } from "./dates";
import { gapPct, stateOf, type RepState } from "./explained-times";
import { swumShare } from "./load";
import { outsideNormal, type Flag, type MetricPoint } from "./normal-band";
import { setTrends, setTypeKey, type SetTrend } from "./set-evolution";
import { annotateTrainingReps, isPlausibleRep, type TrainingRep } from "./training-context";
import { thresholdSpeed, workoutCost, type Usual, type WorkoutCost } from "./training-cost";
import { explainTrainingTargets, groupKey, type RepExplanation } from "./training-prediction";
import type { Athlete, AttendanceSession, GymType, Intensity, Shift, TimeLog, WellnessEntry, Workout } from "./types";

/* Data behind the training dashboards (spec 6.1, 6.2): one read per athlete × workout, built once per screen. */

export type RepCell = { logId: string; repInSegment: number; timeS: number; pct: number | null; state: RepState | null; late: boolean };
export type SetRead = {
  key: string;
  typeKey: string;
  blockId: string;
  segmentIndex: number;
  round: number;
  reps: number;
  distanceM: number;
  intensity: Intensity;
  restSeconds: number | null;
  cells: RepCell[];
  /** null: no rep has a usual yet (first time this kind of set). */
  state: RepState | null;
  last: { date: string; pairs: [number, number][] } | null;
};
export type Session = {
  workout: Workout;
  athleteId: string;
  present: boolean;
  metres: number;
  cost: WorkoutCost | null;
  sets: SetRead[];
  sleep: number | null;
  recovery: number | null;
  slowPct: number | null;
};
export type DashboardInput = {
  athletes: Athlete[];
  workouts: Workout[];
  timeLogs: TimeLog[];
  attendance: AttendanceSession[];
  from: string;
  to: string;
  group: string;
  historyLoaded: boolean;
};
export type Dashboard = {
  athletes: Athlete[];
  workouts: Workout[];
  sessions: Map<string, Session>;
  trends: Map<string, SetTrend[]>;
  flags: Map<string, Flag[]>;
  costBand: Map<string, { lo: number; hi: number } | null>;
  loading: boolean;
};

export const sessionId = (athleteId: string, workoutId: string) => `${athleteId}|${workoutId}`;

const SHIFT_ORDER: Record<Shift, number> = { morning: 0, afternoon: 1 };
const byTime = (a: Workout, b: Workout) => a.date.localeCompare(b.date) || SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift] || a.id.localeCompare(b.id);
const when = (row: { date: string; shift: Shift }) => `${row.date}|${SHIFT_ORDER[row.shift]}`;
const HISTORY_DAYS = 42;
const BAND_WORKOUTS = 20;
const MIN_BAND = 4;

function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Linear-interpolated quantile of a sorted list. */
function quantile(sorted: number[], p: number): number {
  const h = (sorted.length - 1) * p;
  const i = Math.floor(h);
  return sorted[i] + (h - i) * ((sorted[i + 1] ?? sorted[i]) - sorted[i]);
}

/** The usual level of each rep and how many earlier reps (days before) of the same kind it rests on. */
function usualOf(rows: TrainingRep[], explained: Map<string, RepExplanation>): Map<string, Usual> {
  const byKind = new Map<string, TrainingRep[]>();
  for (const row of rows) push(byKind, groupKey(row), row);
  const out = new Map<string, Usual>();
  for (const list of byKind.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    let before = 0;
    list.forEach((row, i) => {
      if (i > 0 && row.date !== list[i - 1].date) before = i;
      const read = explained.get(row.log.id);
      if (read) out.set(row.log.id, { levelS: read.levelS, n: before });
    });
  }
  return out;
}

/** Main sets of one workout: each rep against the athlete's usual, and the last time they swam the same kind of set. */
function setReads(rows: TrainingRep[], explained: Map<string, RepExplanation>, byType: Map<string, TrainingRep[]>): SetRead[] {
  const sets = new Map<string, TrainingRep[]>();
  for (const row of rows) push(sets, `${row.blockId}|${row.segmentIndex}|${row.round}`, row);
  return [...sets].map(([key, list]) => {
    list.sort((a, b) => a.repInSegment - b.repInSegment);
    const first = list[0];
    const cells: RepCell[] = list.map((row) => {
      const read = explained.get(row.log.id);
      const pct = read ? gapPct({ ...read, row }) : null;
      return { logId: row.log.id, repInSegment: row.repInSegment, timeS: row.timeS, pct, state: pct == null ? null : stateOf(pct), late: row.restSeconds != null && row.timeS > row.restSeconds };
    });
    const count = (state: RepState) => cells.filter((cell) => cell.state === state).length;
    const state: RepState | null = cells.every((cell) => cell.state == null)
      ? null
      : count("faster") >= cells.length / 2
        ? "faster"
        : count("slower") >= cells.length / 2
          ? "slower"
          : "normal";
    const typeKey = setTypeKey(first);
    const earlier = (byType.get(typeKey) ?? []).filter((row) => when(row) < when(first));
    const previous = earlier.at(-1);
    const prevSet = previous
      ? earlier.filter((row) => row.workoutId === previous.workoutId && row.blockId === previous.blockId && row.segmentIndex === previous.segmentIndex && row.round === previous.round)
      : [];
    const n = Math.min(prevSet.length, list.length);
    return {
      key,
      typeKey,
      blockId: first.blockId,
      segmentIndex: first.segmentIndex,
      round: first.round,
      reps: first.segmentReps,
      distanceM: first.distanceM,
      intensity: first.intensity,
      restSeconds: first.restSeconds,
      cells,
      state,
      last: previous ? { date: previous.date, pairs: Array.from({ length: n }, (_, i): [number, number] => [prevSet[i].timeS, list[i].timeS]) } : null,
    };
  });
}

export function buildDashboard(input: DashboardInput): Dashboard {
  const { from, to, attendance, timeLogs } = input;
  const athletes = input.group ? input.athletes.filter((athlete) => athlete.groupName === input.group) : input.athletes;
  const ids = new Set(athletes.map((athlete) => athlete.id));
  const workouts = input.workouts.filter((w) => w.date >= from && w.date <= to && w.athleteIds.some((id) => ids.has(id))).sort(byTime);
  const earliest = input.workouts.reduce<string | null>((min, w) => (min == null || w.date < min ? w.date : min), null);
  const loading = !input.historyLoaded && !(earliest != null && earliest <= addDays(from, -HISTORY_DAYS));

  const marks = new Map<string, boolean>();
  for (const session of attendance) for (const mark of session.marks) if (session.workoutId) marks.set(sessionId(mark.athleteId, session.workoutId), mark.status !== "absent");
  const timed = new Set(timeLogs.filter((log) => !log.skipped).map((log) => sessionId(log.athleteId, log.workoutId)));  const isPresent = (athleteId: string, w: Workout) => marks.get(sessionId(athleteId, w.id)) ?? timed.has(sessionId(athleteId, w.id));

  const sessions = new Map<string, Session>();
  const trends = new Map<string, SetTrend[]>();
  const flags = new Map<string, Flag[]>();
  const costBand = new Map<string, { lo: number; hi: number } | null>();

  for (const athlete of athletes) {
    const id = athlete.id;
    const wellness = athlete.wellness ?? [];
    const day = new Map<string, WellnessEntry>(wellness.map((entry) => [entry.date, entry]));
    const rows = annotateTrainingReps(input.workouts, timeLogs, id, wellness, athlete.groupName ?? "").filter(isPlausibleRep);
    const mine = input.workouts.filter((w) => w.athleteIds.includes(id) && w.date <= to).sort(byTime);
    const firstIn = mine.findIndex((w) => w.date >= from);
    const window = mine.slice(Math.max(0, (firstIn < 0 ? mine.length : firstIn) - BAND_WORKOUTS));
    // The model refits per date on all earlier reps (quadratic): like the explained times, it reads 6 weeks before what is shown.
    // A set not swum in those 6 weeks keeps its usual: for it, the model reads the 6 weeks before its last visit.
    const start = window[0]?.date ?? from;
    const since = addDays(start, -HISTORY_DAYS);
    const shown = new Set(rows.filter((row) => row.date >= start).map(groupKey));
    const last = new Map<string, string>();
    for (const row of rows) if (row.date < since && shown.has(groupKey(row)) && row.date > (last.get(groupKey(row)) ?? "")) last.set(groupKey(row), row.date);
    const reads = (row: TrainingRep) => row.date >= since || (last.has(groupKey(row)) && row.date >= addDays(last.get(groupKey(row))!, -HISTORY_DAYS));
    const explained = explainTrainingTargets(rows.filter(reads));
    const usual = usualOf(rows, explained);
    const vL = new Map<string, number | null>();
    const vLAt = (date: string) => (vL.has(date) ? vL.get(date)! : vL.set(date, thresholdSpeed(rows, date)).get(date)!);
    const byWorkout = new Map<string, TrainingRep[]>();
    const byType = new Map<string, TrainingRep[]>();
    for (const row of rows) {
      push(byWorkout, row.workoutId, row);
      if (row.blockType === "main") push(byType, setTypeKey(row), row);
    }
    for (const list of byType.values()) list.sort((a, b) => when(a).localeCompare(when(b)) || a.workoutId.localeCompare(b.workoutId));

    // Gym counts once a day: the first workout if done before, else the last (spec 6.10).
    const gymFor = new Map<string, GymType>();
    const presentByDay = new Map<string, Workout[]>();
    for (const w of mine) if (isPresent(id, w)) push(presentByDay, w.date, w);
    for (const [date, list] of presentByDay) {
      const entry = day.get(date);
      if (entry?.gym) gymFor.set((entry.gymWhen === "before" ? list[0] : list[list.length - 1]).id, entry.gym);
    }

    const read = window.map((w): Session => {
      const present = isPresent(id, w);
      const wRows = byWorkout.get(w.id) ?? [];
      const entry = day.get(w.date);
      const sets = present ? setReads(wRows.filter((row) => row.blockType === "main"), explained, byType) : [];
      const known = sets.flatMap((set) => set.cells).filter((cell) => cell.state);
      return {
        workout: w,
        athleteId: id,
        present,
        metres: present ? athleteVolumeM(w, id, attendance) : 0,
        cost: present ? workoutCost({ workout: w, reps: wRows, usual, vL: vLAt(w.date), share: swumShare(w, id, attendance), gym: gymFor.get(w.id) ?? null }) : null,
        sets,
        sleep: entry?.sleepHours ?? null,
        recovery: entry?.recovery ?? null,
        slowPct: known.length ? (known.filter((cell) => cell.state === "slower").length / known.length) * 100 : null,
      };
    });
    for (const session of read) if (session.workout.date >= from) sessions.set(sessionId(id, session.workout.id), session);

    const before = read.filter((session) => session.workout.date < from && session.cost).slice(-BAND_WORKOUTS);
    const costs = before.map((session) => session.cost!.ml).sort((a, b) => a - b);
    costBand.set(id, costs.length < MIN_BAND ? null : { lo: quantile(costs, 0.25), hi: quantile(costs, 0.75) });
    trends.set(id, setTrends(rows, from, to));

    if (loading) continue;
    const days = wellness.filter((entry) => entry.date <= to).sort((a, b) => a.date.localeCompare(b.date));
    const present = read.filter((session) => session.present);
    const perDay = (value: (entry: WellnessEntry) => number | null | undefined): MetricPoint[] =>
      days.map((entry) => ({ date: entry.date, workoutId: null, value: value(entry) ?? null }));
    const perWorkout = (value: (session: Session) => number | null): MetricPoint[] =>
      present.map((session) => ({ date: session.workout.date, workoutId: session.workout.id, value: value(session) }));
    // Values before the period only make the usual: an old low night is not "now".
    flags.set(
      id,
      outsideNormal({
        sleep: perDay((entry) => entry.sleepHours),
        recovery: perDay((entry) => entry.recovery),
        cost: perWorkout((session) => session.cost?.ml ?? null),
        slowReps: perWorkout((session) => session.slowPct),
      }).filter((flag) => flag.date >= from),
    );
  }
  return { athletes, workouts, sessions, trends, flags, costBand, loading };
}

/** The workouts before and after this one for the same group (shared group, or both without one). */
export function adjacentWorkouts(workouts: Workout[], current: Workout): { prev: Workout | null; next: Workout | null } {
  const groups = current.groups ?? [];
  const same = (w: Workout) => w.id === current.id || (groups.length ? (w.groups ?? []).some((g) => groups.includes(g)) : !w.groups?.length);
  const list = workouts.filter(same).sort(byTime);
  const i = list.findIndex((w) => w.id === current.id);
  return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null };
}
