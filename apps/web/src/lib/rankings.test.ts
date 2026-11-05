import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { setActiveLocale } from "@/i18n";
import { formatMeters, loadBarPct, weekDoneM, weeklyVolume } from "./rankings";
import type { Workout } from "./types";

const mk = (id: string, date: string): Workout => ({
  id, title: id, date, shift: "morning", athleteIds: ["a"],
  blocks: [{ id: "b", title: "x", rounds: 1, segments: [{ id: "s", reps: 10, distanceM: 100, stroke: "free", intensity: "Z2" }] }] as unknown as Workout["blocks"],
});

describe("semana certa", () => {
  it("feito exclui dias futuros", () => {
    const days = [
      { iso: "2026-11-02", sessions: [mk("a", "2026-11-02")] },
      { iso: "2026-11-05", sessions: [mk("b", "2026-11-05")] },
      { iso: "2026-11-06", sessions: [mk("c", "2026-11-06")] },
    ];
    assert.equal(weekDoneM(days, "2026-11-05"), 2000);
  });

  it("weeklyVolume usa data local (segunda 00:30 Lisboa = semana nova)", () => {
    const prev = process.env.TZ;
    process.env.TZ = "Europe/Lisbon";
    mock.timers.enable({ apis: ["Date"], now: new Date("2026-06-07T23:30:00Z") }); // seg 08/06 00:30 Lisboa (UTC+1)
    try {
      const weeks = weeklyVolume([mk("n", "2026-06-08")], "a", 2);
      assert.equal(weeks[1].start, "2026-06-08");
      assert.equal(weeks[1].meters, 1000);
    } finally {
      mock.timers.reset();
      process.env.TZ = prev;
    }
  });

  it("formatMeters usa vírgula em pt-PT", () => {
    setActiveLocale("pt");
    assert.equal(formatMeters(4500), "4,5 km");
    assert.equal(formatMeters(12000), "12 km");
  });

  it("semana de 0 km tem barra 0", () => {
    assert.equal(loadBarPct(0, 10), 0);
    assert.equal(loadBarPct(0.1, 10), 4);
    assert.equal(loadBarPct(5, 10), 50);
  });
});
