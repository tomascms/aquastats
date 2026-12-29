import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays } from "./dates";
import type { ExplainedRep } from "./explained-times";
import { explainRede } from "./ml/rede/explain";
import type { ScreenPrediction } from "./ml/rede/screen";
import { bestBefore, laps50, leadIn, leadInTags, paceCheck, raceProfileLines, readSplits, resultLine, trainingForm, vsBest } from "./race-story";
import type { RaceRecord } from "./rankings";
import type { TrainingRep } from "./training-context";
import type { Workout } from "./types";

const record = (id: string, date: string, timeS: number, extra: Partial<RaceRecord> = {}): RaceRecord =>
  ({ id, entryId: id, athleteId: "a", competitionId: "c", date, dayPart: "am", course: "lcm", stroke: "free", distanceM: 100, timeS, venue: "", meetTitle: "", ...extra }) as RaceRecord;
const split = (atM: number, s: number) => ({ atM, mm: Math.floor(s / 60), ss: Math.floor(s % 60), cc: Math.round((s % 1) * 100) });
/** One workout a day (except `skip`), `meters` before `taperFrom` days to the race and half of it after. */
const workouts = (race: string, meters: number, taperFrom: number, skip: (d: number) => boolean = () => false): Workout[] =>
  Array.from({ length: 60 }, (_, i) => i + 1)
    .filter((d) => !skip(d))
    .map((d) => ({ id: `w${d}`, date: addDays(race, -d), athleteIds: ["a"], blocks: [{ rounds: 1, segments: [{ reps: 1, distanceM: d <= taperFrom ? meters / 2 : meters, intensity: "A1" }] }] }) as unknown as Workout);

describe("prova: resultado, preparação e parciais", () => {
  it("resultado face ao recorde: verde, cinzento perto, laranja longe, sem recorde", () => {
    const pb = record("pb", "2026-03-01", 60);
    assert.equal(resultLine("100 Livres", 59.2, pb).tone, "faster");
    assert.equal(resultLine("100 Livres", 60.4, pb).tone, "normal");
    assert.equal(resultLine("100 Livres", 62, pb).tone, "slower");
    assert.equal(resultLine("100 Livres", 62, null).msg.key, "{event} em {time}: primeira vez nesta prova.");
    assert.equal(bestBefore([pb, record("x", "2026-05-01", 58)], "free", 100, "lcm", "2026-04-01", "now")?.id, "pb");
  });

  it("taper, sono e paragens nas semanas antes", () => {
    const race = "2026-06-01";
    const li = leadIn(race, "a", workouts(race, 4000, 14), [{ date: addDays(race, -1), sleepHours: 8.5, gym: null }, { date: addDays(race, -2), sleepHours: 8, gym: null }]);
    assert.ok(li.changePct! < -40 && li.taperWeeks === 2 && li.breakDays === null);
    const tags = leadInTags(li, "faster");
    assert.deepEqual(tags.map((tag) => [tag.key, tag.tone]), [["volume", "faster"], ["sleep", "faster"], ["break", "faster"], ["form", "faster"]]);
    const broken = leadIn(race, "a", workouts(race, 4000, 0, (d) => d >= 3 && d <= 14), []);
    assert.equal(broken.breakDays, 13);
    assert.equal(leadInTags(broken, null).find((tag) => tag.key === "sleep")!.msg.key, "Sono não registado nos dias antes");
    assert.deepEqual(vsBest(broken, li).map((d) => d.label), ["Volume na semana antes", "Paragem nas 3 semanas antes"]);
  });

  it("ritmo de prova no treino contra a prova; sem séries comparáveis diz isso", () => {
    const rep = (d: number, timeS: number, intensity = "P100") => ({ date: addDays("2026-06-01", -d), stroke: "free", course: "lcm", distanceM: 50, intensity, timeS }) as TrainingRep;
    const reps = [rep(3, 31.5), rep(5, 31.4), rep(8, 31.6)];
    const check = paceCheck(reps, "2026-06-01", "free", "lcm", 100, 62.9);
    assert.equal(check.kind, "race-pace");
    assert.equal(check.tone, "normal");
    assert.equal(paceCheck(reps, "2026-06-01", "free", "lcm", 100, 60).tone, "faster");
    assert.equal(paceCheck(reps, "2026-06-01", "back", "lcm", 100, 60).kind, null);
  });

  it("parciais de 50 contra o recorde: onde ganhou e onde perdeu", () => {
    assert.deepEqual(laps50([split(50, 29)], 100, 61), [29, 32]);
    assert.equal(laps50([], 50, 27), null);
    const pb = record("pb", "2026-03-01", 60.5, { splits: [split(50, 29.5)] });
    const read = readSplits([28.7, 32.6], pb, 100)!;
    assert.deepEqual(read.tones, ["faster", "slower"]);
    assert.equal(read.refKind, "pb");
    assert.match(JSON.stringify(read.msg), /perdeu nos últimos 50/);
    assert.equal(readSplits([28.7, 32.6], record("pb", "2026-03-01", 60.5), 100)!.refKind, "plan");
  });

  it("perfil de provas: só diz \"costumam\" quando o acaso raramente o faria (auditoria 2026-12, M7)", () => {
    const li = (changePct: number, sleepH: number | null = null) => ({ weekKm: 20, lastTwoKm: 20, baseKm: 30, changePct, taperWeeks: 1, sleepH, breakDays: null });
    const races = (n: number, lead: (rank: number) => ReturnType<typeof li>) =>
      Array.from({ length: n }, (_, i) => ({ record: record(`r${i}`, addDays("2026-01-10", 7 * i), 60 + 0.3 * i), leadIn: lead(i) }));
    const tapered = "As melhores provas de {d} m costumam coincidir com 2 semanas de volume mais baixo antes.";
    assert.equal(raceProfileLines(races(5, (i) => li(i < 3 ? -35 : 0))).length, 0);
    // 6 races, a perfect split: chance alone does it in 1 of every 10 orders, too often to say "usually".
    assert.equal(raceProfileLines(races(6, (i) => li(i < 3 ? -35 : 0))).length, 0);
    // 18 races, the best third tapered and nothing else: said.
    assert.deepEqual(raceProfileLines(races(18, (i) => li(i < 6 ? -35 : 0))).map((line) => line.key), [tapered]);
    // 18 races, a sleep gap of 0,6 h between best and worst third made of noise: big enough to see, not to say.
    const noisySleep = [8, 7, 8.5, 7.5, 8, 9, 7, 8, 7.5, 8.5, 7, 8, 7.5, 7, 8, 7.5, 8, 7];
    const gap = noisySleep.slice(0, 6).reduce((a, b) => a + b, 0) / 6 - noisySleep.slice(-6).reduce((a, b) => a + b, 0) / 6;
    assert.ok(gap >= 0.5);
    assert.equal(raceProfileLines(races(18, (i) => li(0, noisySleep[i]))).length, 0);
    // The same races give the same lines on every render (the shuffles are seeded by the races).
    assert.deepEqual(raceProfileLines(races(18, (i) => li(i < 6 ? -35 : 0))), raceProfileLines(races(18, (i) => li(i < 6 ? -35 : 0))));
  });

  it("forma no treino: as reps das 3 semanas antes contra o nível da rede; só as que a previsão do ecrã explica", () => {
    const race = "2026-06-01";
    const terms = { structural: Math.log(30), form: 0, returnDeficit: 0, day: 0, session: 0, set: 0 };
    const reps = Array.from({ length: 12 }, (_, i) => ({ log: { id: `t${i}` }, date: addDays(race, -1 - i), timeS: 30 * 1.03, distanceM: 50 }) as unknown as TrainingRep);
    const p: ScreenPrediction = { mean: 30, lo: 29, hi: 31, source: "ledger", porque: [], revistaCom: [] };
    const explain = (ids: number) => {
      const e = explainRede(reps, new Map(reps.slice(0, ids).map((r) => [r.log.id, p])), new Map(reps.map((r) => [r.log.id, { mean: 30, lo: 29, hi: 31, terms, logSd: 0.02 }])), new Map());
      return reps.filter((r) => e.has(r.log.id)).map((r): ExplainedRep => ({ ...e.get(r.log.id)!, row: r }));
    };
    assert.equal(trainingForm(explain(12), race), "slower");
    // 9 reps with a screen prediction: too few to say.
    assert.equal(trainingForm(explain(9), race), null);
  });
});
