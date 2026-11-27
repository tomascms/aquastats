import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WellnessEntry } from "../../types";
import { dayNumber, isoDay, teamData, type Dataset, type TeamData } from "../backtest";
import { generateDataset, SCENARIOS } from "../synthetic";
import { CONTEXT_COLUMNS, contextOf } from "./features";

const dataset = generateDataset({ ...SCENARIOS.multiano, athletes: 4, seasons: 1, firstSeason: 2025, arrivals: 0 }, 3) as unknown as Dataset;
const team = teamData(dataset);
const col = (name: (typeof CONTEXT_COLUMNS)[number]) => CONTEXT_COLUMNS.indexOf(name);

/** Bem-estar diário inventado (sono e ginásio), para o teste de causalidade mexer também nele. */
function withWellness(base: TeamData): TeamData {
  const days = [...base.rows.values()].flatMap((rows) => rows.map((row) => dayNumber(row.date)));
  const first = Math.min(...days);
  const last = Math.max(...days);
  const athletes = new Map(base.athletes);
  for (const [id, info] of base.athletes) {
    const wellness: WellnessEntry[] = [];
    for (let day = first; day <= last; day += 1) {
      wellness.push({ date: isoDay(day), sleepHours: 8 - (day % 5 === 0 ? 2 : 0), gym: day % 3 === 0 ? "strength" : null, gymWhen: day % 6 === 0 ? "before" : "after" });
    }
    athletes.set(id, { ...info, wellness });
  }
  return { ...base, athletes };
}

describe("contexto do v4", () => {
  it("contextOf é causal", () => {
    const before = withWellness(team);
    const days = [...new Set([...team.rows.values()].flatMap((rows) => rows.map((row) => dayNumber(row.date))))].sort((a, b) => a - b);
    const cutoff = days[Math.floor(days.length / 2)];
    // Depois do corte: tempos, intensidades e descansos mudam, parte das reps desaparece, o sono e o ginásio mudam.
    const after: TeamData = {
      ...before,
      rows: new Map(
        [...before.rows].map(([id, rows]) => [
          id,
          rows
            .filter((row, index) => dayNumber(row.date) <= cutoff || index % 4 !== 0)
            .map((row) =>
              dayNumber(row.date) > cutoff ? { ...row, timeS: row.timeS * 1.2, intensity: row.intensity === "SUAVE" ? "MAX" : "SUAVE", restSeconds: (row.restSeconds ?? 30) + 20 } : row,
            ),
        ]),
      ),
      athletes: new Map(
        [...before.athletes].map(([id, info]) => [
          id,
          { ...info, wellness: info.wellness.map((entry) => (dayNumber(entry.date) > cutoff ? { ...entry, sleepHours: 3, gym: null } : entry)) },
        ]),
      ),
    };
    const x0 = contextOf(before);
    const x1 = contextOf(after);
    let checked = 0;
    let moved = 0;
    for (const rows of after.rows.values()) {
      for (const row of rows) {
        const a = [...x0.get(row.log.id)!];
        const b = [...x1.get(row.log.id)!];
        assert.equal(b.length, CONTEXT_COLUMNS.length);
        if (dayNumber(row.date) <= cutoff) {
          assert.deepEqual(b, a, `x de ${row.log.id} (${row.date}) mudou com dados depois de ${isoDay(cutoff)}`);
          checked += 1;
        } else if (a.some((value, j) => value !== b[j])) moved += 1;
      }
    }
    assert.ok(checked > 100, `${checked} reps verificadas`);
    // O teste não é vazio: depois do corte o contexto mexe de facto.
    assert.ok(moved > 0, "o contexto depois do corte não mudou");
  });

  it("campos em falta valem 0", () => {
    const x = contextOf(team);
    assert.ok([...team.athletes.values()].every((info) => info.wellness.length === 0));
    assert.equal(x.size, [...team.rows.values()].reduce((n, rows) => n + rows.length, 0));
    for (const values of x.values()) {
      assert.ok(values.every(Number.isFinite));
      assert.equal(values[col("gymBefore")], 0);
      assert.equal(values[col("gymAfter")], 0);
      assert.equal(values[col("sleepBelow")], 0);
    }
    // Sem descanso registado, o défice de reserva vale 0.
    const noRest: TeamData = { ...team, rows: new Map([...team.rows].map(([id, rows]) => [id, rows.map((row) => ({ ...row, restSeconds: null }))])) };
    for (const values of contextOf(noRest).values()) assert.equal(values[col("reserveDeficit")], 0);
  });
});
