import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { todayIso } from "../dates";
import type { Athlete, Workout } from "../types";
import { isPlanned } from "./backtest";
import { ledgerItems } from "./ledger";
import { runMlJob } from "./ml-jobs";
import { appTeam, timingSuggestions } from "./production";
import { baseDay } from "./rede/base";
import { predictRede, withGroupPrev } from "./rede/predict";
import { generateDataset } from "./synthetic";

// Synthetic only (tuning seed): the worker must compute exactly what the screens computed inline.
const data = generateDataset("tipico", 2);
const athletes: Athlete[] = data.athletes.map((a) => ({
  id: a.id, name: a.name, isPlaceholder: false, primaryStroke: a.primaryStroke, teamId: "team", groupName: a.group, gender: a.gender,
}));
const last = [...data.workouts].sort((a, b) => a.date.localeCompare(b.date)).at(-1) as Workout;
// Today: only today's session is recorded.
const upcoming: Workout = { ...last, id: "upcoming", date: todayIso() };
const workouts = [...data.workouts, upcoming];
const timeLogs = data.timeLogs;

describe("model jobs (Web Worker payloads)", () => {
  it("ledger job = predictRede (base with the groups' last sessions) + ledgerItems on the same planned reps", () => {
    const result = runMlJob({ kind: "ledger", model: null, enabled: true, athletes, workouts, timeLogs, workoutId: upcoming.id });
    assert.equal(result.kind, "ledger");
    const { team, planned } = appTeam(athletes, workouts, timeLogs, [upcoming]);
    const base = baseDay(team, withGroupPrev(team, isPlanned));
    const expected = ledgerItems(predictRede({ team, plans: [], races: [], base }, null, true, isPlanned), planned);
    assert.ok(expected.length > 0);
    assert.ok(expected.every((item) => item.details.camada === "base"));
    assert.deepEqual(result.kind === "ledger" ? result.items : null, expected);
  });

  it("hints job = timingSuggestions, first N", () => {
    const result = runMlJob({ kind: "hints", limit: 3, athletes, workouts, timeLogs, workoutId: upcoming.id });
    const { team, planned } = appTeam(athletes, workouts, timeLogs, [upcoming]);
    assert.deepEqual(result.kind === "hints" ? result.hints : null, timingSuggestions(team, planned).slice(0, 3));
  });

  it("screen job = the day base (with the groups' last sessions) and the inputs of the reps asked", () => {
    const ids = timeLogs.filter((log) => log.workoutId === last.id).slice(0, 5).map((log) => log.id);
    const result = runMlJob({ kind: "screen", repIds: ids, athletes, workouts, timeLogs });
    const { team } = appTeam(athletes, workouts, timeLogs);
    const base = baseDay(team, withGroupPrev(team, (row) => ids.includes(row.log.id)));
    const reps = result.kind === "screen" ? result.reps : {};
    assert.deepEqual(Object.keys(reps).sort(), [...ids].sort());
    for (const id of ids) {
      assert.deepEqual(reps[id].base, base.get(id));
      assert.ok(Array.isArray(reps[id].entradas));
    }
  });

  it("an unknown workout gives empty results, not an error", () => {
    const result = runMlJob({ kind: "ledger", model: null, enabled: true, athletes, workouts, timeLogs, workoutId: "missing" });
    assert.deepEqual(result, { kind: "ledger", items: [] });
  });
});
