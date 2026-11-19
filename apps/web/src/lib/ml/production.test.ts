import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { isPlausibleRep, type TrainingRep } from "../training-context";
import type { Athlete } from "../types";
import { dayNumber, HORIZONS, isPlanned, setIdOf, teamData, type Dataset, type Prediction, type TeamData } from "./backtest";
import { runMlJob } from "./ml-jobs";
import { clearPipelineCache } from "./pipeline";
import { appTeam, predictionsFor } from "./production";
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
const ATHLETES = DATASET.athletes.map((a) => ({ id: a.id, name: a.id, isPlaceholder: false, primaryStroke: "", teamId: "team", groupName: a.group, dateOfBirth: a.dateOfBirth, wellness: a.wellness }) as Athlete);
const TARGET = DATASET.workouts.filter((workout) => isLast(workout.date)).at(-1)!;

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

  it("numa sessão já meio cronometrada, as reps que faltam levam a previsão do v3.0 confirmado (caminho appTeam)", () => {
    // As sessões do último dia com as duas primeiras reps de cada bloco já cronometradas: cada série mistura reps
    // nadadas e reps por nadar.
    const sessions = DATASET.workouts.filter((workout) => isLast(workout.date));
    const open = new Set(sessions.map((workout) => workout.id));
    const later = (row: TrainingRep) => open.has(row.workoutId) && row.log.repNumber > 2;
    const placeholder = (team: TeamData) => ({ ...team, rows: new Map([...team.rows].map(([id, rows]) => [id, rows.map((row) => (isPlanned(row) ? { ...row, timeS: row.distanceM } : row))])) });
    const worst = (got: Map<string, Prediction>, expected: Map<string, Prediction>, ids: [string, string][]) => {
      assert.ok(ids.length > 20, `${ids.length} reps comparadas`);
      return Math.max(
        ...ids.map(([site, confirmed]) => {
          const [p, e] = [got.get(site), expected.get(confirmed)!];
          assert.ok(p, `sem previsão v3 para ${site}`);
          assert.equal((p as { model?: string }).model, "v3");
          return Math.max(Math.abs(p.mean - e.mean), Math.abs(p.lo! - e.lo!), Math.abs(p.hi! - e.hi!));
        }),
      );
    };
    clearPipelineCache();
    // 1. As reps que faltam como o appTeam as anota a partir dos registos, sem tempo: o v3.0 confirmado com todos os tempos.
    const full = appTeam(ATHLETES, DATASET.workouts, DATASET.timeLogs).team;
    const expected = V3.predict(full, HORIZONS.day);
    const broken = new Set([...full.rows.values()].flat().filter((row) => open.has(row.workoutId) && !isPlausibleRep(row)).map(setIdOf));
    const hidden = { ...full, rows: new Map([...full.rows].map(([id, rows]) => [id, rows.map((row) => (later(row) ? { ...row, timeS: Number.NaN } : row))])) };
    const rest = [...full.rows.values()].flat().filter((row) => later(row) && !broken.has(setIdOf(row)) && expected.has(row.log.id));
    assert.ok(worst(predictionsFor("v3", hidden), expected, rest.map((row) => [row.log.id, row.log.id])) <= 1e-9);
    // 2. As reps por nadar que o appTeam cria a partir do plano (o que o site grava): o v3.0 confirmado com os mesmos
    // dados. Não se comparam com os tempos reais: onde a sessão registada se afasta do plano (uma rep a menos), a posição
    // na série e o cansaço do plano diferem dos registados, igual em todos os modelos.
    const timed = DATASET.timeLogs.filter((log) => !open.has(log.workoutId) || log.repNumber <= 2);
    const { team: partial, planned } = appTeam(ATHLETES, DATASET.workouts, timed, sessions);
    assert.ok(timed.some((log) => open.has(log.workoutId)), "as sessões não têm nenhum tempo");
    const confirmed = V3.predict(placeholder(partial), HORIZONS.day);
    assert.ok(worst(predictionsFor("v3", partial), confirmed, planned.filter((row) => confirmed.has(row.log.id)).map((row) => [row.log.id, row.log.id])) <= 1e-9);
  });

  it("com o v3.0 em sombra, o campeão grava o mesmo (atual ou estado)", () => {
    // A sessão a abrir: a última do recorte, ainda sem tempos.
    const input = { athletes: ATHLETES, workouts: DATASET.workouts, timeLogs: DATASET.timeLogs.filter((log) => log.workoutId !== TARGET.id), workoutId: TARGET.id };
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
