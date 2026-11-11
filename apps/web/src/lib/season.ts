import type { MessageKey } from "@/i18n";
import { weekStartMonday } from "./dates";
import { betweenRoundsCount, flattenInner } from "./set";
import type { Intensity, SeasonCycle, SeasonPlan, Workout } from "./types";

/*
 * Season planning on top of what already exists: realised volume, intensity and load come from
 * the recorded workouts; competitions are the team's competitions, only tagged A/B/C in the plan.
 */

export type PhaseKind = "general" | "specific" | "competitive" | "taper" | "transition";

export const PHASES: { kind: PhaseKind; label: MessageKey; tone: string }[] = [
  { kind: "general", label: "Preparação geral", tone: "bg-[#dcebfa] text-[#1668b8]" },
  { kind: "specific", label: "Preparação específica", tone: "bg-[#e3f4ed] text-[#117a59]" },
  { kind: "competitive", label: "Competitivo", tone: "bg-[#fff1d6] text-[#9a6200]" },
  { kind: "taper", label: "Taper", tone: "bg-[#fdd9d5] text-[#b3261e]" },
  { kind: "transition", label: "Transição", tone: "bg-panel-2 text-mute" },
];

export function phaseOf(kind: string) {
  return PHASES.find((phase) => phase.kind === kind) ?? PHASES[0];
}

/** Intensity bands used for the weekly distribution. */
export type Band = "easy" | "aerobic" | "threshold" | "high" | "race";

export const BANDS: { band: Band; label: MessageKey; color: string }[] = [
  { band: "easy", label: "Suave / A1", color: "#9fb6cf" },
  { band: "aerobic", label: "A2", color: "#1668b8" },
  { band: "threshold", label: "A3", color: "#e0a100" },
  { band: "high", label: "PA / MAX", color: "#c93a2e" },
  { band: "race", label: "Ritmo de prova", color: "#7b3fb8" },
];

const BAND_OF: Record<Intensity, Band> = {
  SUAVE: "easy",
  A1: "easy",
  A2: "aerobic",
  A3: "threshold",
  PROG: "threshold",
  PA: "high",
  MAX: "high",
  P50: "race",
  P100: "race",
  P200: "race",
  P400: "race",
};

/** Relative effort per metre, for a simple session-load index (volume × intensity). */
const EFFORT: Record<Intensity, number> = {
  SUAVE: 1,
  A1: 1,
  A2: 2,
  A3: 3,
  PROG: 3.2,
  PA: 4,
  MAX: 5,
  P50: 5,
  P100: 4.5,
  P200: 4,
  P400: 3.5,
};

export function workoutBands(workout: Workout): { bands: Record<Band, number>; load: number } {
  const bands: Record<Band, number> = { easy: 0, aerobic: 0, threshold: 0, high: 0, race: 0 };
  let load = 0;
  for (const block of workout.blocks) {
    const rounds = Math.max(1, block.rounds || 1);
    for (const inner of flattenInner(block)) {
      const meters = inner.distanceM * rounds;
      bands[BAND_OF[inner.intensity] ?? "easy"] += meters;
      load += meters * (EFFORT[inner.intensity] ?? 1);
    }
    const easy = betweenRoundsCount(rounds, block.betweenRounds) * (block.betweenRounds?.distanceM || 0);
    if (easy) {
      bands.easy += easy;
      load += easy;
    }
  }
  return { bands, load: load / 1000 };
}

function inside(iso: string, cycle: SeasonCycle): boolean {
  return iso >= cycle.start && iso <= cycle.end;
}

/** Where a given day sits in the plan (for the calendar and the workout form). */
export function planContext(plans: SeasonPlan[], iso: string) {
  const plan = plans.find((item) => iso >= item.start && iso <= item.end);
  if (!plan) return null;
  const week = Math.floor((Date.parse(weekStartMonday(iso)) - Date.parse(weekStartMonday(plan.start))) / (7 * 86_400_000));
  return {
    plan,
    week,
    macro: plan.macros.find((cycle) => inside(iso, cycle)),
    meso: plan.mesos.find((cycle) => inside(iso, cycle)),
    planned: plan.weeklyVolumes.find((item) => item.week === week)?.meters ?? 0,
  };
}

/**
 * Share of volume per band in [from, to]. With a group, only its sessions plus whole-team ones (no group).
 * `mixed`: the total blends sessions of different groups, so one phase reference can't judge it.
 */
export function zoneShare(workouts: Workout[], from: string, to: string, group: string) {
  const meters: Record<Band, number> = { easy: 0, aerobic: 0, threshold: 0, high: 0, race: 0 };
  const groups = new Set<string>();
  for (const workout of workouts) {
    if (workout.date < from || workout.date > to) continue;
    if (group && workout.groups?.length && !workout.groups.includes(group)) continue;
    for (const item of workout.groups ?? []) groups.add(item);
    const { bands } = workoutBands(workout);
    for (const band of Object.keys(meters) as Band[]) meters[band] += bands[band] ?? 0;
  }
  const total = Object.values(meters).reduce((a, b) => a + b, 0);
  const share = Object.fromEntries((Object.keys(meters) as Band[]).map((band) => [band, total ? (meters[band] / total) * 100 : 0])) as Record<Band, number>;
  return { share, total, mixed: !group && groups.size > 1 };
}
