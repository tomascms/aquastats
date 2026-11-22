import type { TrainingRep } from "./training-context";

let next = 0;

/** Test factory (not a test): a timed 100 free A3 rep of a main set in a long-course pool, with a unique log id. */
export function rep(over: Partial<TrainingRep> & { timeS: number; date: string }): TrainingRep {
  next += 1;
  const workoutId = over.workoutId ?? "w";
  const blockId = over.blockId ?? "b";
  return {
    log: { id: `rep-${next}`, workoutId, blockId, athleteId: "a", repNumber: 1, mm: 0, ss: 0, cc: 0, splits: [], stroke: "free", pending: false, recordedAt: "" },
    workoutId,
    workoutTitle: "",
    course: "lcm",
    shift: "morning",
    blockType: "main",
    blockId,
    round: 1,
    innerRep: 1,
    segmentIndex: 0,
    segmentReps: 1,
    repInSegment: 1,
    distanceM: 100,
    intensity: "A3",
    restSeconds: null,
    gear: [],
    stroke: "free",
    sleepHours: null,
    gymType: null,
    ...over,
  } as TrainingRep;
}
