import assert from "node:assert/strict";
import { test } from "node:test";
import { zoneShare } from "./season";
import type { Workout } from "./types";

const session = (id: string, groups: string[] | undefined, intensity: string, distanceM: number) =>
  ({
    id,
    date: "2026-11-10",
    shift: "am",
    athleteIds: [],
    groups,
    blocks: [{ id: `${id}b`, type: "main", rounds: 1, segments: [{ id: `${id}s`, reps: 1, distanceM, intensity, details: [] }] }],
  }) as unknown as Workout;

const workouts = [
  session("v", ["velocidade"], "A1", 1000),
  session("f", ["fundo"], "A2", 3000),
  session("all", undefined, "A1", 1000),
];

test("zonas: a equipa toda com grupos diferentes é mistura (sem comparar com a referência)", () => {
  const team = zoneShare(workouts, "2026-11-01", "2026-11-11", "");
  assert.equal(team.total, 5000);
  assert.equal(team.mixed, true);
});

test("zonas: um grupo conta as suas sessões e as da equipa toda", () => {
  const speed = zoneShare(workouts, "2026-11-01", "2026-11-11", "velocidade");
  assert.equal(speed.total, 2000);
  assert.equal(speed.mixed, false);
});

test("zonas: sem grupos nas sessões não há mistura", () => {
  assert.equal(zoneShare([workouts[2]], "2026-11-01", "2026-11-11", "").mixed, false);
});
