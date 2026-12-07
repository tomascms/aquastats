import { athleteVolumeM } from "./athlete-volume";
import { classify, habitualBand } from "./compare";
import type { RepState } from "./explained-times";
import { writtenTime } from "./swim-time";
import { swumShare } from "./load";
import { outsideNormal, type Flag, type MetricPoint } from "./normal-band";
import { flattenInner } from "./set";
import { setTrends, setTypeKey, type SetTrend } from "./set-evolution";
import { annotateTrainingReps, isPlausibleRep, type TrainingRep } from "./training-context";
import { thresholdSpeed, workoutCost, type Usual, type WorkoutCost } from "./training-cost";
import { groupKey } from "./training-prediction";
import type { Athlete, AttendanceSession, GymType, Intensity, Shift, TimeLog, WellnessEntry, Workout } from "./types";

/* Data behind the training dashboards (spec 6.1, 6.2): one read per athlete × workout, built once per screen. */

/** `rep`: the rep's number in its segment as written (R3 = the third), even when an earlier one has no time. */
export type RepCell = {
  logId: string;
  rep: number;
  /** Midpoint of the written interval (charts, usual, means). */
  timeS: number;
  /** The time as written ("31", "1:13,4"); what is shown. */
  written: string;
  lowS: number;
  widthS: number;
  pct: number | null;
  state: RepState | null;
  late: boolean;
};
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
  /** The same rep number (R1 with R1…) last time and today; reps without a time on either day are left out. */
  last: { date: string; pairs: { rep: number; before: number; today: number; beforeWritten: string; todayWritten: string; state: RepState }[] } | null;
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

/** The rep numbers of one set across athletes (R1, R2…): a rep without a time leaves its own column blank. */
export const repColumns = (cells: RepCell[][]) => [...new Set(cells.flat().map((cell) => cell.rep))].sort((a, b) => a - b);

/** The rep's number in its segment as written (TrainingRep.repInSegment counts only the timed ones); the timed position if the plan changed. */
function planRep(row: TrainingRep, workouts: Map<string, Workout>): number {
  const block = workouts.get(row.workoutId)?.blocks.find((b) => b.id === row.blockId);
  const item = block ? flattenInner(block)[row.innerRep - 1] : undefined;
  return item?.segmentIndex === row.segmentIndex ? item.itemIndex + 1 : row.repInSegment;
}

const SHIFT_ORDER: Record<Shift, number> = { morning: 0, afternoon: 1 };
const byTime = (a: Workout, b: Workout) => a.date.localeCompare(b.date) || SHIFT_ORDER[a.shift] - SHIFT_ORDER[b.shift] || a.id.localeCompare(b.id);
const when = (row: { date: string; shift: Shift }) => `${row.date}|${SHIFT_ORDER[row.shift]}`;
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

// The model's level (training-prediction levelFor, frozen there and not exported), computed the same way:
// weighted median of every earlier rep of the same kind, half-life 28 days, at least 2 reps.
const LEVEL_HALF_LIFE_DAYS = 28;
const MIN_LEVEL_REFS = 2;
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T12:00:00Z`) / 86_400_000);

/** `byTime`: the reps of one kind sorted by time. */
function levelAt(byTime: TrainingRep[], date: string): Usual | null {
  const earlier = byTime.filter((row) => row.date < date);
  if (earlier.length < MIN_LEVEL_REFS) return null;
  const today = dayNumber(date);
  const weights = earlier.map((row) => Math.pow(0.5, (today - dayNumber(row.date)) / LEVEL_HALF_LIFE_DAYS));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let acc = 0;
  const i = weights.findIndex((w) => (acc += w) >= total / 2);
  return { levelS: earlier[i < 0 ? earlier.length - 1 : i].timeS, n: earlier.length };
}

/** The usual level of each rep from `start` on and how many earlier reps of the same kind it rests on. */
function usualOf(rows: TrainingRep[], start: string): Map<string, Usual> {
  const byKind = new Map<string, TrainingRep[]>();
  for (const row of rows) push(byKind, groupKey(row), row);
  const out = new Map<string, Usual>();
  for (const list of byKind.values()) {
    const byTime = [...list].sort((a, b) => a.timeS - b.timeS);
    const atDate = new Map<string, Usual | null>();
    for (const row of list) {
      if (row.date < start) continue;
      if (!atDate.has(row.date)) atDate.set(row.date, levelAt(byTime, row.date));
      const usual = atDate.get(row.date);
      if (usual) out.set(row.log.id, usual);
    }
  }
  return out;
}

/** Main sets of one workout: each rep against the athlete's usual, and the last time they swam the same kind of set. */
function setReads(rows: TrainingRep[], usual: Map<string, Usual>, byType: Map<string, TrainingRep[]>, workouts: Map<string, Workout>): SetRead[] {
  const sets = new Map<string, TrainingRep[]>();
  for (const row of rows) push(sets, `${row.blockId}|${row.segmentIndex}|${row.round}`, row);
  return [...sets].map(([key, list]) => {
    list.sort((a, b) => a.repInSegment - b.repInSegment);
    const first = list[0];
    const cells: RepCell[] = list.map((row) => {
      const level = usual.get(row.log.id)?.levelS;
      const pct = level == null ? null : (row.timeS / level - 1) * 100;
      return {
        logId: row.log.id,
        rep: planRep(row, workouts),
        timeS: row.timeS,
        written: writtenTime(row.log),
        lowS: row.lowS,
        widthS: row.precisionS,
        pct,
        state: level == null ? null : classify(row.lowS, row.precisionS, habitualBand(level)),
        late: row.restSeconds != null && row.timeS > row.restSeconds,
      };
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
    const pairs = cells.flatMap((cell) => {
      const was = prevSet.find((p) => planRep(p, workouts) === cell.rep);
      // Today against the last time: today's written interval against the band around the previous midpoint.
      return was
        ? [{ rep: cell.rep, before: was.timeS, today: cell.timeS, beforeWritten: writtenTime(was.log), todayWritten: cell.written, state: classify(cell.lowS, cell.widthS, habitualBand(was.timeS)) }]
        : [];
    });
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
      last: previous ? { date: previous.date, pairs } : null,
    };
  });
}

export function buildDashboard(input: DashboardInput): Dashboard {
  const { from, to, attendance, timeLogs } = input;
  const athletes = input.group ? input.athletes.filter((athlete) => athlete.groupName === input.group) : input.athletes;
  const ids = new Set(athletes.map((athlete) => athlete.id));
  const workouts = input.workouts.filter((w) => w.date >= from && w.date <= to && w.athleteIds.some((id) => ids.has(id))).sort(byTime);
  const workoutById = new Map(input.workouts.map((w) => [w.id, w]));
  // The usual reads every earlier rep: until the whole history is in, the early snapshot gives other numbers.
  const loading = !input.historyLoaded;

  const marks = new Map<string, boolean>();
  for (const session of attendance) for (const mark of session.marks) if (session.workoutId) marks.set(sessionId(mark.athleteId, session.workoutId), mark.status !== "absent");
  const timed = new Set(timeLogs.filter((log) => !log.skipped).map((log) => sessionId(log.athleteId, log.workoutId)));
  const isPresent = (athleteId: string, w: Workout) => marks.get(sessionId(athleteId, w.id)) ?? timed.has(sessionId(athleteId, w.id));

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
    const cut = firstIn < 0 ? mine.length : firstIn;
    // From the 20th workout before the period the athlete was at: missed ones have no cost, so they don't count in the band's 20 (spec 6.1).
    const attended = mine.slice(0, cut).filter((w) => isPresent(id, w));
    const window = mine.slice(attended.length ? mine.indexOf(attended[Math.max(0, attended.length - BAND_WORKOUTS)]) : cut);
    const usual = usualOf(rows, window[0]?.date ?? from);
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
      const sets = present ? setReads(wRows.filter((row) => row.blockType === "main"), usual, byType, workoutById) : [];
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

    const before = read.filter((session) => session.workout.date < from && session.cost);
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
