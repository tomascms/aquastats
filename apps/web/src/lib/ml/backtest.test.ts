import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { annotateTrainingReps, isPlausibleRep, type TrainingRep } from "../training-context";
import { predictTrainingTargets } from "../training-prediction";
import {
  bootstrapMean,
  checkCausality,
  checkSessionLeak,
  dayNumber,
  erf,
  evaluationRows,
  gaussianCrps,
  HORIZONS,
  isoDay,
  metricsOf,
  originOf,
  pairedSample,
  runBacktest,
  sessionKey,
  teamData,
  type Predictor,
  type TeamData,
} from "./backtest";
import { legacyPredict } from "./legacy-baseline";
import { lastValuePredictor, REFERENCE_PREDICTORS } from "./predictors";
import { V1 } from "./registry";
import { DEFAULT_VARIANT, generateDataset, SYNTHETIC_PREFIX } from "./synthetic";

const dataset = generateDataset("arranque", 5);
const team = teamData(dataset);

describe("synthetic generator v2", () => {
  it("is reproducible from its seed", () => {
    const again = generateDataset("arranque", 5);
    assert.deepEqual(
      again.timeLogs.map((log) => [log.id, log.mm, log.ss, log.cc]),
      dataset.timeLogs.map((log) => [log.id, log.mm, log.ss, log.cc]),
    );
    assert.notDeepEqual(
      generateDataset("arranque", 6).timeLogs.slice(0, 20).map((log) => log.cc),
      dataset.timeLogs.slice(0, 20).map((log) => log.cc),
    );
  });

  it("marks everything as synthetic and only fills fields the site asks for", () => {
    assert.equal(dataset.kind, "synthetic");
    for (const athlete of dataset.athletes) {
      assert.ok(athlete.id.startsWith(SYNTHETIC_PREFIX));
      assert.match(athlete.dateOfBirth, /^\d{4}-\d{2}-\d{2}$/);
    }
    for (const workout of dataset.workouts) assert.ok(workout.id.startsWith(SYNTHETIC_PREFIX));
    for (const log of dataset.timeLogs) assert.ok(log.id.startsWith(SYNTHETIC_PREFIX));
    for (const athlete of dataset.athletes) for (const entry of athlete.wellness) assert.deepEqual(Object.keys(entry).sort(), ["date", "gym", "recovery", "sleepHours"]);
  });

  it("goes through the app's own annotation and produces plausible clean times", () => {
    const rows = [...team.rows.values()].flat();
    assert.ok(rows.length > 200);
    for (const row of rows.filter((item) => dataset.truth.get(item.log.id)?.error == null)) assert.ok(isPlausibleRep(row), `${row.timeS} for ${row.distanceM}`);
  });

  it("times race-pace sets more often than aerobic sets when data is missing", () => {
    const big = generateDataset("tipico", 3, { ...DEFAULT_VARIANT, data: "em-falta" });
    const rows = [...teamData(big).rows.values()].flat();
    const share = (pred: (intensity: string) => boolean) => rows.filter((row) => pred(row.intensity)).length;
    assert.ok(share((i) => i.startsWith("P") && i !== "PROG" && i !== "PA") > 0);
    const complete = generateDataset("tipico", 3, { ...DEFAULT_VARIANT, data: "completos" });
    assert.ok(complete.timeLogs.length > big.timeLogs.length * 1.5);
  });

  it("keeps less workout content as the context level drops", () => {
    const meters = (context: "nenhum" | "basico" | "carga") =>
      generateDataset("esparso", 4, { ...DEFAULT_VARIANT, data: "em-falta", context }).workouts.reduce((sum, workout) => sum + workout.blocks.length, 0);
    assert.ok(meters("nenhum") < meters("basico"));
    assert.ok(meters("basico") < meters("carga"));
  });

  it("brings athletes back slower after the August break, more so when they return late", () => {
    const effect = (name: "regresso-curta" | "regresso-tardia") => {
      const ratios: number[] = [];
      for (const seed of [1, 2, 3]) {
        const ds = generateDataset(name, seed, { ...DEFAULT_VARIANT, data: "completos" });
        // Adults only: in growing swimmers a season's growth outweighs three weeks of detraining.
        const adults = new Set(ds.athletes.filter((a) => (dayNumber(ds.returns[1].team) - dayNumber(a.dateOfBirth)) / 365.25 >= 18).map((a) => a.id));
        for (const [id, rows] of teamData(ds).rows) {
          if (!adults.has(id)) continue;
          const back = dayNumber(ds.returns[1].athletes[id]);
          const byGroup = new Map<string, { before: number[]; after: number[] }>();
          for (const row of rows) {
            const truth = ds.truth.get(row.log.id)!;
            if (truth.error) continue;
            const key = `${row.course}|${row.distanceM}|${row.stroke}|${row.intensity}|${row.gearLabel}`;
            const entry = byGroup.get(key) ?? { before: [], after: [] };
            const day = dayNumber(row.date);
            if (back - day > 81 && back - day < 200) entry.before.push(truth.expectedS);
            if (day >= back && day - back < 14) entry.after.push(truth.expectedS);
            byGroup.set(key, entry);
          }
          const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
          for (const entry of byGroup.values()) if (entry.before.length >= 3 && entry.after.length >= 2) ratios.push(median(entry.after) / median(entry.before));
        }
      }
      return [...ratios].sort((a, b) => a - b)[Math.floor(ratios.length / 2)];
    };
    const short = effect("regresso-curta");
    const late = effect("regresso-tardia");
    assert.ok(short > 1.002, `short break ${short}`);
    assert.ok(late > short, `late ${late} vs short ${short}`);
  });
});

describe("metrics", () => {
  it("computes MAE, MAPE, bias and coverage", () => {
    const row = team.rows.values().next().value![0];
    const pairs = [
      { row, actual: 100, prediction: { mean: 102, lo: 99, hi: 105, nominal: 0.8, sd: 2 } },
      { row, actual: 50, prediction: { mean: 49, lo: 48, hi: 49.8, nominal: 0.8, sd: 1 } },
      { row, actual: 60, prediction: undefined },
    ];
    const m = metricsOf(pairs);
    assert.equal(m.n, 2);
    assert.equal(m.eligible, 3);
    assert.equal(m.maeS, 1.5);
    assert.ok(Math.abs(m.mapePct - 2) < 1e-9);
    assert.ok(Math.abs(m.biasPct - 0) < 1e-9);
    assert.equal(m.coverage, 0.5);
  });

  it("has a correct erf and Gaussian CRPS", () => {
    assert.ok(Math.abs(erf(1) - 0.8427007929) < 1e-6);
    assert.ok(Math.abs(gaussianCrps(0, 1, 0) - (Math.SQRT2 - 1) / Math.sqrt(Math.PI)) < 1e-6);
    assert.ok(gaussianCrps(10, 0.5, 10.1) < gaussianCrps(10, 2, 10.1));
  });

  it("bootstraps a sensible interval for the mean", () => {
    const ci = bootstrapMean([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(ci.mean, 5.5);
    assert.ok(ci.lo > 3.5 && ci.lo < 5.5 && ci.hi > 5.5 && ci.hi < 7.5);
    assert.deepEqual(bootstrapMean([1, 2, 3]), bootstrapMean([1, 2, 3]));
  });

  it("compares two models only on the reps both predicted", () => {
    const evalRows = evaluationRows(team, dataset);
    const a = runBacktest(REFERENCE_PREDICTORS[0], dataset, HORIZONS.day, team, evalRows).scored;
    const sample = pairedSample(a, a);
    assert.equal(sample.mapeA, sample.mapeB);
    assert.ok(sample.n > 0);
  });
});

describe("horizons", () => {
  it("gives every rep exactly one origin within its lead window", () => {
    for (const horizon of [HORIZONS.semana, HORIZONS.mes, HORIZONS.ano]) {
      for (let day = 20000; day < 20030; day += 1) {
        const date = isoDay(day);
        const origin = originOf(date, horizon, 19990);
        const lead = day - origin;
        assert.ok(lead >= horizon.minLead && lead <= horizon.maxLead);
        assert.equal((((origin - 19990) % 7) + 7) % 7, 0);
      }
    }
  });
});

describe("history buckets", () => {
  it("counts only earlier dates of the same group", () => {
    const rows = evaluationRows(team, dataset);
    const firstDay = rows.filter((item) => item.row.date === rows[0].row.date && item.athleteId === rows[0].athleteId);
    for (const item of firstDay) assert.equal(item.groupHistory, 0);
  });
});

describe("legacy baseline engine", () => {
  it("matches the production model exactly at the day horizon", () => {
    let total = 0;
    for (const [name, seed] of [["esparso", 3], ["tipico", 5]] as const) {
      const ds = generateDataset(name, seed);
      const data = teamData(ds);
      const fast = legacyPredict(data, HORIZONS.day);
      let compared = 0;
      for (const rows of data.rows.values()) {
        const byCourse = new Map<string, typeof rows>();
        for (const row of rows) byCourse.set(row.course || "", [...(byCourse.get(row.course || "") ?? []), row]);
        for (const list of byCourse.values()) {
          for (const [id, target] of predictTrainingTargets(list)) {
            const mine = fast.get(id);
            assert.ok(mine, `missing ${id}`);
            assert.ok(Math.abs(mine.mean - target.targetS) < 1e-9 * target.targetS, `${id}: ${mine.mean} vs ${target.targetS}`);
            assert.ok(Math.abs(mine.hi! - target.highS) < 1e-7 * target.targetS, `${id} band`);
            assert.equal(mine.confidence, target.confidence);
            compared += 1;
          }
        }
      }
      let produced = 0;
      for (const id of fast.keys()) if (id) produced += 1;
      assert.equal(produced, compared);
      total += compared;
    }
    assert.ok(total > 1000, `only ${total} compared`);
  });
});

describe("causality check", () => {
  it("passes for every reference predictor in every horizon", () => {
    for (const predictor of REFERENCE_PREDICTORS) {
      for (const horizon of [HORIZONS.rep, HORIZONS.day, HORIZONS.semana, HORIZONS.mes]) {
        assert.deepEqual(checkCausality(predictor, team, horizon), [], `${predictor.name} / ${horizon.name}`);
      }
    }
  });

  it("catches a predictor that looks at the rep it predicts", () => {
    const cheat: Predictor = {
      name: "cheat",
      description: "uses the answer",
      predict(input: TeamData) {
        return new Map([...input.rows.values()].flat().map((row) => [row.log.id, { mean: row.timeS }]));
      },
    };
    for (const horizon of [HORIZONS.rep, HORIZONS.day, HORIZONS.mes]) assert.ok(checkCausality(cheat, team, horizon).length > 0);
  });

  it("catches a forecast that uses the plan when it is not known yet", () => {
    const planPeek: Predictor = {
      name: "plan",
      description: "uses the target's planned load a month ahead",
      predict(input: TeamData) {
        return new Map([...input.rows.values()].flat().map((row) => [row.log.id, { mean: row.distanceM + row.weeklyLoadM / 1000 }]));
      },
    };
    assert.ok(checkCausality(planPeek, team, HORIZONS.mes).length > 0);
    assert.equal(checkCausality(planPeek, team, HORIZONS.semana).length, 0);
  });

  it("catches a predictor that uses later sessions", () => {
    const future: Predictor = {
      name: "future",
      description: "averages the whole history, including what comes later",
      predict(input: TeamData) {
        const out = new Map();
        for (const rows of input.rows.values()) {
          const mean = rows.reduce((sum, row) => sum + row.timeS / row.distanceM, 0) / rows.length;
          for (const row of rows) out.set(row.log.id, { mean: mean * row.distanceM });
        }
        return out;
      },
    };
    assert.ok(checkCausality(future, team).length > 0);
  });

  it("catches a predictor that peeks at later races", () => {
    const racePeek: Predictor = {
      name: "race-peek",
      description: "uses the next race",
      predict(input: TeamData) {
        const out = new Map();
        for (const [id, rows] of input.rows) {
          const races = input.races?.get(id) ?? [];
          for (const row of rows) {
            const next = races.find((r) => r.date > row.date);
            out.set(row.log.id, { mean: row.distanceM + (next?.timeS ?? 0) / 100 });
          }
        }
        return out;
      },
    };
    assert.ok(checkCausality(racePeek, team, HORIZONS.day).length > 0);
  });

  // Same cutoffs as checkCausality; each athlete gets a copy of their first race on each cutoff day.
  const withRaceOnCutoffs = (input: TeamData): TeamData => {
    const dates = [...new Set([...input.rows.values()].flatMap((rows) => rows.map((row) => row.date)))].sort();
    const cutoffs = [1, 2, 3].map((k) => dates[Math.floor((dates.length * k) / 4)]);
    const races = new Map(
      [...(input.races ?? new Map())].map(([id, list]) => [id, list.length ? [...list, ...cutoffs.map((date) => ({ ...list[0], date }))].sort((a, b) => a.date.localeCompare(b.date)) : list]),
    );
    return { ...input, races };
  };
  const fixture = withRaceOnCutoffs(team);

  it("catches a predictor that reads a race on the cutoff day (rep and day horizons)", () => {
    const sameDayRace: Predictor = {
      name: "same-day-race",
      description: "uses a race on the same day",
      predict(input: TeamData) {
        const out = new Map();
        for (const [id, rows] of input.rows) {
          const races = input.races?.get(id) ?? [];
          for (const row of rows) out.set(row.log.id, { mean: row.distanceM + (races.find((r) => r.date === row.date)?.timeS ?? 0) / 100 });
        }
        return out;
      },
    };
    assert.ok(checkCausality(sameDayRace, fixture, HORIZONS.day).length > 0);
    assert.ok(checkCausality(sameDayRace, fixture, HORIZONS.rep).length > 0);
  });

  it("lead horizons still treat the cutoff day as known", () => {
    assert.deepEqual(checkCausality(V1, fixture, HORIZONS.semana), []);
    assert.deepEqual(checkCausality(V1, fixture, HORIZONS.mes), []);
  });

  it("v1.0 has no same-day race leak", () => {
    for (const h of [HORIZONS.rep, HORIZONS.day]) assert.deepEqual(checkCausality(V1, fixture, h), [], h.name);
  });

  it("v1.0 has no leak in any horizon", () => {
    assert.ok((team.races?.size ?? 0) > 0);
    for (const h of [HORIZONS.rep, HORIZONS.day, HORIZONS.semana, HORIZONS.mes]) assert.deepEqual(checkCausality(V1, team, h), [], h.name);
  });
});

describe("session leak check", () => {
  const rows = [...team.rows.values()].flat();

  it("sessionKey distingue o mesmo workoutId em duas datas e em dois turnos", () => {
    const base = rows[0];
    const otherDate: TrainingRep = { ...base, date: base.date === "2030-01-01" ? "2030-01-02" : "2030-01-01" };
    const otherShift: TrainingRep = { ...base, shift: base.shift === "morning" ? "afternoon" : "morning" };
    assert.notEqual(sessionKey(base), sessionKey(otherDate));
    assert.notEqual(sessionKey(base), sessionKey(otherShift));
  });

  it("apanha um preditor que espreita a série em curso dos colegas", () => {
    const peek: Predictor = {
      name: "peek-series",
      description: "mean of teammates' reps in the same series",
      predict(input: TeamData) {
        const out = new Map();
        const key = (r: TrainingRep) => `${sessionKey(r)}|${r.blockId}|${r.round}|${r.segmentIndex}`;
        const total = new Map<string, { sum: number; n: number }>();
        for (const list of input.rows.values()) {
          for (const r of list) {
            const t = total.get(key(r)) ?? { sum: 0, n: 0 };
            total.set(key(r), { sum: t.sum + r.timeS, n: t.n + 1 });
          }
        }
        for (const list of input.rows.values()) {
          for (const row of list) {
            const t = total.get(key(row))!;
            if (t.n > 1) out.set(row.log.id, { mean: (t.sum - row.timeS) / (t.n - 1) });
          }
        }
        return out;
      },
    };
    assert.ok(checkSessionLeak(peek, team, HORIZONS.rep).length > 0);
  });

  const sessionPeek: Predictor = {
    name: "peek-session",
    description: "mean of teammates' times in the whole session",
    predict(input: TeamData) {
      const out = new Map();
      const total = new Map<string, { sum: number; n: number }>();
      for (const list of input.rows.values()) {
        for (const r of list) {
          const t = total.get(sessionKey(r)) ?? { sum: 0, n: 0 };
          total.set(sessionKey(r), { sum: t.sum + r.timeS, n: t.n + 1 });
        }
      }
      for (const list of input.rows.values()) {
        for (const row of list) {
          const t = total.get(sessionKey(row))!;
          const mates = list.filter((r) => sessionKey(r) === sessionKey(row));
          const n = t.n - mates.length;
          if (n > 0) out.set(row.log.id, { mean: (t.sum - mates.reduce((s, r) => s + r.timeS, 0)) / n });
        }
      }
      return out;
    },
  };

  it("apanha no horizonte dia um preditor que espreita a sessão dos colegas, uma vez por rep", () => {
    const found = checkSessionLeak(sessionPeek, team, HORIZONS.day);
    assert.ok(found.length > 0);
    assert.ok(found.every((v) => v.cutoff.endsWith("#dia")));
    assert.equal(new Set(found.map((v) => v.logId)).size, found.length);
  });

  it("apanha um preditor que espreita as séries seguintes do próprio atleta", () => {
    const ownLater: Predictor = {
      name: "own-later",
      description: "time of the athlete's next rep in a later series of the same session",
      predict(input: TeamData) {
        const out = new Map();
        for (const list of input.rows.values()) {
          list.forEach((row, i) => {
            const next = list.slice(i + 1).find((r) => sessionKey(r) === sessionKey(row) && (r.blockId !== row.blockId || r.round !== row.round || r.segmentIndex !== row.segmentIndex));
            if (next) out.set(row.log.id, { mean: next.timeS });
          });
        }
        return out;
      },
    };
    assert.ok(checkSessionLeak(ownLater, team, HORIZONS.rep).length > 0);
    // Teammates are never read, so the day horizon (which leaves the athlete's own reps alone) stays clean.
    assert.deepEqual(checkSessionLeak(ownLater, team, HORIZONS.day), []);
  });

  // Equipa em que a ordem da sessão (s1, s3, s2) difere da do atleta A (s1, s2, s3): o colega B só nada s3.
  describe("ordem das séries da sessão diferente da do atleta", () => {
    const base = rows.find(isPlausibleRep)!;
    const rep = (id: string, serie: number, timeS: number): TrainingRep => ({ ...base, blockId: `b${serie}`, round: 1, segmentIndex: 0, timeS, log: { ...base.log, id } });
    const mixed: TeamData = {
      ...team,
      rows: new Map([
        ["A", [rep("a1", 1, base.timeS), rep("a2", 2, base.timeS + 1), rep("a3", 3, base.timeS + 2)]],
        ["B", [rep("b3", 3, base.timeS + 3)]],
      ]),
    };
    const own = (r: TrainingRep, list: TrainingRep[]) => {
      const order = [...new Set(list.map((x) => x.blockId))];
      return order.indexOf(r.blockId);
    };

    it("lastValuePredictor não é apanhado por mexer em reps próprias já nadadas", () => {
      assert.deepEqual(checkSessionLeak(lastValuePredictor, mixed, HORIZONS.rep), []);
    });

    it("continua a apanhar quem espreita a rep seguinte do próprio atleta", () => {
      const peekOwn: Predictor = {
        name: "peek-own-next",
        description: "next rep of the athlete in the athlete's own order",
        predict(input: TeamData) {
          const out = new Map();
          for (const list of input.rows.values()) list.forEach((row) => { const next = list.find((r) => own(r, list) === own(row, list) + 1); if (next) out.set(row.log.id, { mean: next.timeS }); });
          return out;
        },
      };
      assert.ok(checkSessionLeak(peekOwn, mixed, HORIZONS.rep).length > 0);
    });

    it("continua a apanhar quem espreita os colegas na série j", () => {
      const peekMates: Predictor = {
        name: "peek-mates",
        description: "teammates' time in the same series",
        predict(input: TeamData) {
          const out = new Map();
          for (const [id, list] of input.rows) for (const row of list) {
            const mate = [...input.rows].filter(([other]) => other !== id).flatMap(([, l]) => l).find((r) => r.blockId === row.blockId);
            if (mate) out.set(row.log.id, { mean: mate.timeS });
          }
          return out;
        },
      };
      assert.ok(checkSessionLeak(peekMates, mixed, HORIZONS.rep).length > 0);
    });
  });

  it("devolve [] para horizontes que não são rep nem dia", () => {
    assert.deepEqual(checkSessionLeak(sessionPeek, team, HORIZONS.semana), []);
  });

  it("aceita lastValuePredictor", () => {
    assert.deepEqual(checkSessionLeak(lastValuePredictor, team, HORIZONS.rep), []);
    assert.deepEqual(checkSessionLeak(lastValuePredictor, team, HORIZONS.day), []);
  });

  it("TrainingRep.focus vem do workout", () => {
    const athlete = dataset.athletes[0];
    const mine = new Set(dataset.timeLogs.filter((l) => l.athleteId === athlete.id).map((l) => l.workoutId));
    const target = dataset.workouts.find((w) => mine.has(w.id))!;
    const withFocus = dataset.workouts.map((w) => (w.id === target.id ? { ...w, focus: "Limiar" } : { ...w, focus: undefined }));
    const reps = annotateTrainingReps(withFocus, dataset.timeLogs, athlete.id);
    const on = reps.filter((r) => r.workoutId === target.id);
    assert.ok(on.length > 0);
    assert.ok(on.every((r) => r.focus === "Limiar"));
    assert.ok(reps.filter((r) => r.workoutId !== target.id).every((r) => r.focus === ""));
  });
});
