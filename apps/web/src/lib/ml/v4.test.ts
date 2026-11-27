import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isPlausibleRep, type TrainingRep } from "../training-context";
import { groupKey } from "../training-prediction";
import { checkCausality, checkSessionLeak, dayNumber, HORIZONS, runBacktest, sessionKey, teamData, type Dataset, type Prediction, type TeamData } from "./backtest";
import { generateDataset, SCENARIOS } from "./synthetic";
import { V4 } from "./v4";

const dataset = generateDataset({ ...SCENARIOS.multiano, athletes: 6, seasons: 1, firstSeason: 2025, arrivals: 0 }, 3) as unknown as Dataset;
const team = teamData(dataset);

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};
const width = (p: Prediction) => (p.hi! - p.lo!) / p.mean;

const serieKey = (row: TrainingRep) => `${row.blockId}|${row.round}|${row.segmentIndex}`;
/** Posição de cada série na sessão: a regra de checkSessionLeak (primeira posição de qualquer atleta, empate pela chave). */
const serieRank = (() => {
  const first = new Map<string, Map<string, number>>();
  for (const rows of team.rows.values()) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      const position = seen.get(sessionKey(row)) ?? 0;
      seen.set(sessionKey(row), position + 1);
      const order = first.get(sessionKey(row)) ?? new Map<string, number>();
      order.set(serieKey(row), Math.min(order.get(serieKey(row)) ?? Infinity, position));
      first.set(sessionKey(row), order);
    }
  }
  const rank = new Map<string, number>();
  for (const [session, order] of first) {
    [...order.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).forEach(([key], r) => rank.set(`${session}#${key}`, r));
  }
  return (row: TrainingRep) => rank.get(`${sessionKey(row)}#${serieKey(row)}`)!;
})();
const byId = new Map([...team.rows.values()].flat().map((row) => [row.log.id, row]));
/** Algum colega da sessão tem reps abanadas por checkCausality (do seu pivô em diante) numa série anterior à desta rep? */
function teammatePivotBefore(logId: string, cutoff: string): boolean {
  const row = byId.get(logId)!;
  return [...team.rows].some(([id, list]) => {
    const sameDay = list.filter((r) => r.date === cutoff);
    if (id === row.log.athleteId || !sameDay.length) return false;
    const pivot = list.indexOf(sameDay[Math.floor(sameDay.length / 2)]);
    return list.some((r, index) => index >= pivot && sessionKey(r) === sessionKey(row) && serieRank(r) < serieRank(row));
  });
}

describe("v4.0", () => {
  it("V4 não tem fugas no tempo", () => {
    assert.deepEqual(checkCausality(V4, team, HORIZONS.day), []);
    // No horizonte rep o corte de checkCausality é por atleta (a rep do meio do dia de cada um): quando o pivô de um colega
    // cai numa série anterior, as reps dele dessa série (já nadadas, que o v4 usa por regra) também mexem. Essas, e só
    // essas, são aceites aqui; o que o v4 pode ver dos colegas é verificado por checkSessionLeak.
    const unexplained = checkCausality(V4, team, HORIZONS.rep).filter((violation) => !teammatePivotBefore(violation.logId, violation.cutoff));
    assert.deepEqual(unexplained, []);
  });

  it("V4 não tem fugas entre atletas", () => {
    assert.deepEqual(checkSessionLeak(V4, team, HORIZONS.rep), []);
    assert.deepEqual(checkSessionLeak(V4, team, HORIZONS.day), []);
  });

  it("clube sem focus", () => {
    const blank = teamData({ ...dataset, workouts: dataset.workouts.map((workout) => ({ ...workout, focus: undefined })) });
    const out = V4.predict(blank, HORIZONS.day);
    assert.ok(out.size > 1000, `${out.size} previsões`);
    for (const [id, p] of out) {
      assert.ok(Number.isFinite(p.mean) && p.mean > 0, `${id}: mean ${p.mean}`);
      assert.ok(Number.isFinite(p.lo!) && Number.isFinite(p.hi!) && p.lo! > 0 && p.lo! < p.hi!, `${id}: [${p.lo}, ${p.hi}]`);
    }
  });

  it("atleta novo arranca do grupo", () => {
    const members = new Map<string, string[]>();
    for (const info of dataset.athletes) members.set(info.group, [...(members.get(info.group) ?? []), info.id]);
    const [, ids] = [...members].sort((a, b) => b[1].length - a[1].length)[0];
    assert.ok(ids.length >= 2, "o maior grupo tem um só atleta");
    const newcomer = ids[0];
    const start = team.anchorDay + 200;
    const late: TeamData = {
      ...team,
      rows: new Map([...team.rows].map(([id, rows]) => [id, id === newcomer ? rows.filter((row) => dayNumber(row.date) >= start) : rows])),
      load: new Map([...team.load].map(([id, days]) => [id, id === newcomer ? new Map([...days].filter(([date]) => dayNumber(date) >= start)) : days])),
    };
    const out = V4.predict(late, HORIZONS.day);
    const mine = late.rows.get(newcomer)!.filter(isPlausibleRep);
    const firstDate = mine[0].date;
    const firstDay = dayNumber(firstDate);
    // A média do grupo de treino nesse tipo de rep: os colegas nos 28 dias antes do primeiro dia.
    const teammates = ids.slice(1).flatMap((id) => late.rows.get(id)!.filter((row) => isPlausibleRep(row) && dayNumber(row.date) < firstDay && dayNumber(row.date) >= firstDay - 28));
    const row = mine.find((r) => r.date === firstDate && teammates.filter((t) => groupKey(t) === groupKey(r)).length >= 3);
    assert.ok(row, "nenhuma rep do primeiro dia tem colegas no mesmo tipo de rep");
    const same = teammates.filter((t) => groupKey(t) === groupKey(row)).map((t) => t.timeS);
    const groupMean = same.reduce((s, t) => s + t, 0) / same.length;
    const p = out.get(row.log.id);
    assert.ok(p, "sem previsão para o primeiro dia do atleta novo");
    assert.ok(Math.abs(p.mean / groupMean - 1) <= 0.05, `previsto ${p.mean.toFixed(2)} s, média do grupo ${groupMean.toFixed(2)} s`);
    const others = [...late.rows]
      .filter(([id]) => id !== newcomer)
      .flatMap(([, rows]) => rows.filter((r) => r.date === firstDate))
      .map((r) => out.get(r.log.id))
      .filter((q): q is Prediction => Boolean(q));
    assert.ok(others.length > 0, "os colegas não têm previsões nesse dia");
    assert.ok(width(p) > median(others.map(width)), `largura ${width(p).toFixed(4)} vs mediana ${median(others.map(width)).toFixed(4)}`);
  });

  it("cobertura plausível", () => {
    const { report } = runBacktest(V4, dataset, HORIZONS.day, team);
    const coverage = report.overall.coverage!;
    assert.ok(coverage >= 0.6 && coverage <= 0.95, `cobertura a 80 %: ${coverage}`);
  });
});
