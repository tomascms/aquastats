import type { TrainingRep } from "./training-context";

/** Reps are only compared within the same group: pool length, distance, stroke, intensity and gear. */
export function groupKey(row: TrainingRep): string {
  const gear = [...row.gear].sort().join("+") || "-";
  return `${row.course || "?"}|${row.distanceM}|${row.stroke || "-"}|${row.intensity}|${gear}`;
}
