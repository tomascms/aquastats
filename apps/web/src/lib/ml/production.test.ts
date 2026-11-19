import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { isPlausibleRep } from "../training-context";
import type { Athlete } from "../types";
import { dayNumber, HORIZONS, setIdOf, teamData, type Dataset } from "./backtest";
import { runMlJob } from "./ml-jobs";
import { clearPipelineCache } from "./pipeline";
import { predictionsFor } from "./production";
import { V3 } from "./registry";

/*
 * v3.0 em sombra (Task 16), sobre o recorte sintético do golden do v3 (v3.fixture.json). O site grava antes do tempo,
 * por isso as reps a prever não têm tempo (NaN). Pela causalidade do horizonte dia, a previsão de uma rep não depende
 * do seu próprio tempo: o que o site grava para o último dia tem de ser o que o v3.0 confirmado (registry V3) dá com
 * esses tempos conhecidos.
 */
const DATASET = (JSON.parse(readFileSync(join(__dirname, "v3.fixture.json"), "utf8")) as { dataset: Dataset }).dataset;
const team = teamData(DATASET);
const lastDay = Math.max(...[...team.rows.values()].flat().map((row) => dayNumber(row.date)));
const isLast = (date: string) => dayNumber(date) === lastDay;

describe("v3.0 no site (sombra)", () => {
  it("as reps ainda sem tempo levam a previsão do v3.0 confirmado", () => {
    clearPipelineCache();
    const planned = { ...team, rows: new Map([...team.rows].map(([id, rows]) => [id, rows.map((row) => (isLast(row.date) ? { ...row, timeS: Number.NaN } : row))])) };
    const got = predictionsFor("v3", planned);
    const state = predictionsFor("estado", planned);
    const expected = V3.predict(team, HORIZONS.day);
    // Uma rep que se revela implausível sai da série no modelo confirmado; antes do tempo, o site conta com todas.
    const lastRows = [...team.rows.values()].flat().filter((row) => isLast(row.date));
    const broken = new Set(lastRows.filter((row) => !isPlausibleRep(row)).map(setIdOf));
    const compared = lastRows.filter((row) => !broken.has(setIdOf(row)) && expected.has(row.log.id));
    assert.ok(compared.length > 20, `${compared.length} reps comparadas`);
    let worst = 0;
    for (const row of compared) {
      const p = got.get(row.log.id);
      const e = expected.get(row.log.id)!;
      assert.ok(p, `sem previsão v3 para ${row.log.id}`);
      assert.equal(p.model, "v3");
      worst = Math.max(worst, Math.abs(p.mean - e.mean), Math.abs(p.lo! - e.lo!), Math.abs(p.hi! - e.hi!));
    }
    assert.ok(worst <= 1e-9, `max |Δ| = ${worst} s`);
    // Não é uma cópia do estado: o pacote 1 mexe em parte das reps.
    const moved = compared.filter((row) => Math.abs(got.get(row.log.id)!.mean - state.get(row.log.id)!.mean) > 1e-3).length;
    assert.ok(moved > 0, "o pacote 1 não corrigiu nenhuma rep");
  });

  it("com o v3.0 em sombra, o campeão grava o mesmo (atual ou estado)", () => {
    const athletes = DATASET.athletes.map((a) => ({ id: a.id, name: a.id, isPlaceholder: false, primaryStroke: "", teamId: "team", groupName: a.group, dateOfBirth: a.dateOfBirth, wellness: a.wellness }) as Athlete);
    // A sessão a abrir: a última do recorte, ainda sem tempos.
    const target = DATASET.workouts.filter((workout) => isLast(workout.date)).at(-1)!;
    const input = { athletes, workouts: DATASET.workouts, timeLogs: DATASET.timeLogs.filter((log) => log.workoutId !== target.id), workoutId: target.id };
    for (const [champion, other] of [["atual", "estado"], ["estado", "atual"]] as const) {
      clearPipelineCache();
      const alone = runMlJob({ kind: "ledger", models: [[champion, "champion"]], ...input });
      const shadowed = runMlJob({ kind: "ledger", models: [[champion, "champion"], [other, "challenger"], ["v3", "challenger"]], ...input });
      const again = runMlJob({ kind: "ledger", models: [[champion, "champion"]], ...input });
      assert.ok(alone.kind === "ledger" && shadowed.kind === "ledger" && again.kind === "ledger");
      assert.ok(alone.recordings[0].items.length > 0);
      assert.deepEqual(shadowed.recordings[0], alone.recordings[0]);
      assert.deepEqual(again.recordings[0], alone.recordings[0]);
      assert.deepEqual(shadowed.recordings.map(({ model, role }) => `${model}:${role}`), [`${champion}:champion`, `${other}:challenger`, "v3:challenger"]);
      const [estado, v3] = [shadowed.recordings.find((r) => r.model === "estado")!, shadowed.recordings[2]];
      assert.equal(v3.items.length, estado.items.length);
      assert.ok(v3.items.some((item, i) => Math.abs(item.meanS - estado.items[i].meanS) > 1e-3), "o v3 gravou o mesmo que o estado");
    }
  });
});
