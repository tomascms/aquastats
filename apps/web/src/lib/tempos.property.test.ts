import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, eachIsoDay, monthDays, daysInMonth, parseIsoDate, toIsoDate, weekdayIndexMonday, weekStartMonday } from "./dates";
import { RACE_DISTANCES, isDetailedRace, markMeta, poolLength, raceMarks } from "./race";
import { parsePastedTimes, parseTime } from "./race-analysis";
import { finaPoints } from "./rankings";
import type { PoolCourse, Stroke } from "./types";
import {
  canAcceptSecondsDigit,
  commitClockParts,
  formatDraft,
  formatTime,
  formatTimeAsWritten,
  fromCentiseconds,
  isValidSeconds,
  normalizeParts,
  padLeft,
  padRight,
  partsFromNumbers,
  precisionOfParts,
  toCentiseconds,
  writtenTime,
} from "./swim-time";

// Property tests (audit F7): each rule must hold for thousands of generated times, not only for the examples in
// swim-time.test.ts. A fixed seed keeps every run identical; a failure names the input that broke the rule.
const RUNS = 5000;

function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(items: readonly T[]) => items[int(0, items.length - 1)];
  return { int, pick };
}

const PRECISIONS = [1, 10, 100] as const;

/** A time as a coach can type it at the given precision: whole seconds have no hundredths, tenths end in 0. */
function typedTime(g: ReturnType<typeof generator>) {
  const precisionCs = g.pick(PRECISIONS);
  const mm = g.int(0, 59);
  const ss = g.int(0, 59);
  const cc = precisionCs === 100 ? 0 : precisionCs === 10 ? g.int(0, 9) * 10 : g.int(0, 99);
  return { mm, ss, cc, precisionCs };
}

const show = (value: unknown) => JSON.stringify(value);

describe("tempos: propriedades (milhares de casos gerados)", () => {
  it("centésimos ida e volta: qualquer tempo volta igual, e a ordem dos tempos mantém-se", () => {
    const g = generator(20261229);
    let previous = { cs: 0, mm: 0, ss: 0, cc: 0 };
    for (let run = 0; run < RUNS; run += 1) {
      const mm = g.int(0, 99);
      const ss = g.int(0, 59);
      const cc = g.int(0, 99);
      const cs = toCentiseconds(mm, ss, cc);
      assert.deepEqual(fromCentiseconds(cs), { mm, ss, cc }, show({ mm, ss, cc }));
      assert.equal(toCentiseconds(...(Object.values(fromCentiseconds(cs)) as [number, number, number])), cs);
      const later = mm > previous.mm || (mm === previous.mm && (ss > previous.ss || (ss === previous.ss && cc > previous.cc)));
      const earlier = mm < previous.mm || (mm === previous.mm && (ss < previous.ss || (ss === previous.ss && cc < previous.cc)));
      assert.equal(cs > previous.cs, later, show({ previous, now: { mm, ss, cc } }));
      assert.equal(cs < previous.cs, earlier, show({ previous, now: { mm, ss, cc } }));
      previous = { cs, mm, ss, cc };
    }
  });

  it("um tempo gravado e reaberto para editar mantém o valor e a precisão com que foi escrito", () => {
    const g = generator(4);
    for (let run = 0; run < RUNS; run += 1) {
      const time = typedTime(g);
      const parts = partsFromNumbers(time.mm, time.ss, time.cc, time.precisionCs);
      assert.equal(precisionOfParts(parts), time.precisionCs, show({ time, parts }));
      const back = normalizeParts(commitClockParts(parts));
      assert.deepEqual(back, { mm: time.mm, ss: time.ss, cc: time.cc }, show({ time, parts }));
      assert.deepEqual(normalizeParts(parts), back, show({ time, parts }));
    }
  });

  it("o que se mostra corresponde ao tempo: formatTime, formatTimeAsWritten e writtenTime", () => {
    const g = generator(77);
    for (let run = 0; run < RUNS; run += 1) {
      const time = typedTime(g);
      const full = formatTime(time.mm, time.ss, time.cc);
      assert.match(full, /^\d{2}'\d{2}"\d{2}$/, show(time));
      const written = formatTimeAsWritten(time);
      assert.ok(full.startsWith(written), show({ time, written }));
      const digits = time.precisionCs === 100 ? 0 : time.precisionCs === 10 ? 1 : 2;
      assert.equal(written.length, 6 + digits, show({ time, written }));

      const coach = writtenTime(time);
      assert.doesNotMatch(coach, /undefined|NaN/, show(time));
      // Read back with the parser of pasted times, it is the same time (to the hundredth).
      assert.equal(Math.round(parseTime(coach) * 100), toCentiseconds(time.mm, time.ss, time.cc), show({ time, coach }));
      if (time.mm === 0) assert.ok(!coach.includes(":"), show({ time, coach }));
    }
  });

  it("colar tempos: todos os formatos aceites dão o mesmo tempo, numa lista com a mesma ordem", () => {
    const g = generator(31);
    for (let run = 0; run < RUNS / 5; run += 1) {
      const times = Array.from({ length: g.int(1, 8) }, () => g.int(1, 59 * 6000 + 5999));
      const written = times.map((cs) => {
        const { mm, ss, cc } = fromCentiseconds(cs);
        const two = padLeft(cc);
        return g.pick([
          mm ? `${mm}:${padLeft(ss)}.${two}` : `${ss}.${two}`,
          mm ? `${mm}'${padLeft(ss)}"${two}` : `${ss},${two}`,
          `${mm * 60 + ss}.${two}`,
          `${mm * 60 + ss},${two}`,
          `${cs}`.length >= 3 ? `${cs}` : `${ss}.${two}`,
        ]);
      });
      const separator = g.pick(["\n", "\t", ";", "\r\n"]);
      const read = parsePastedTimes(written.join(separator)).map((seconds) => Math.round(seconds * 100));
      assert.deepEqual(read, times, show({ written, separator }));
    }
  });

  it("lixo colado nunca rebenta nem dá um tempo negativo", () => {
    const g = generator(99);
    const alphabet = "0123456789:'\".,;- \tabcxyzé🙂";
    for (let run = 0; run < RUNS; run += 1) {
      const raw = Array.from({ length: g.int(0, 14) }, () => alphabet[g.int(0, alphabet.length - 1)]).join("");
      const value = parseTime(raw);
      assert.ok(Number.isFinite(value) && value >= 0, show({ raw, value }));
    }
  });

  it("teclado do cais: os segundos nunca passam de 59, e os campos têm sempre 2 caracteres", () => {
    const g = generator(7);
    for (let run = 0; run < RUNS; run += 1) {
      let seconds = "";
      for (let key = 0; key < 3; key += 1) {
        const digit = String(g.int(0, 9));
        if (canAcceptSecondsDigit(seconds, digit)) seconds += digit;
      }
      assert.ok(isValidSeconds(seconds), show(seconds));
      assert.ok(seconds.length <= 2 && (seconds === "" || Number(seconds) <= 59), show(seconds));
      const parts = { mm: String(g.int(0, 99)).slice(0, g.int(0, 2)), ss: seconds, cc: String(g.int(0, 99)).slice(0, g.int(0, 2)) };
      for (const field of [0, 1, 2] as const) {
        const draft = formatDraft(parts, field);
        assert.ok([draft.mm, draft.ss, draft.cc].every((text) => text.length === 2), show({ parts, field, draft }));
      }
      assert.equal(padLeft(parts.mm).length, 2);
      assert.equal(padRight(parts.cc).length, 2);
    }
  });
});

describe("datas, pontos e parciais: propriedades", () => {
  // The pilot crosses the change to summer time (2027-03-28 in Lisbon). Chile skips midnight itself on its change
  // days, the hardest case for dates built at local midnight. Each zone runs the same rules.
  const ZONES = ["Europe/Lisbon", "America/Santiago", "Pacific/Auckland", "UTC"];
  const CHANGE_DAYS = ["2027-03-28", "2027-10-31", "2027-04-04", "2027-09-05", "2027-04-03", "2027-09-26"];
  const DAY_MS = 86_400_000;

  it("datas: somar e tirar dias volta ao mesmo dia, nos dias de mudança de hora e em qualquer fuso", () => {
    const original = process.env.TZ;
    try {
      for (const zone of ZONES) {
        process.env.TZ = zone;
        const g = generator(zone.length * 1009);
        const days = [...CHANGE_DAYS, ...Array.from({ length: 600 }, () => addDays("2026-01-01", g.int(0, 3 * 365)))];
        for (const day of days) {
          assert.equal(toIsoDate(parseIsoDate(day)), day, show({ zone, day }));
          const delta = g.int(-400, 400);
          const moved = addDays(day, delta);
          assert.equal(addDays(moved, -delta), day, show({ zone, day, delta }));
          assert.equal((Date.parse(moved) - Date.parse(day)) / DAY_MS, delta, show({ zone, day, delta, moved }));
          assert.equal((Date.parse(addDays(day, 1)) - Date.parse(day)) / DAY_MS, 1, show({ zone, day }));

          const monday = weekStartMonday(day);
          assert.equal(weekdayIndexMonday(monday), 0, show({ zone, day, monday }));
          const back = (Date.parse(day) - Date.parse(monday)) / DAY_MS;
          assert.ok(back >= 0 && back <= 6, show({ zone, day, monday }));

          const span = g.int(0, 45);
          const list = eachIsoDay(day, addDays(day, span));
          assert.equal(list.length, span + 1, show({ zone, day, span }));
          assert.equal(new Set(list).size, list.length, show({ zone, day, span }));

          const cells = monthDays(day);
          assert.equal(cells.length % 7, 0, show({ zone, day }));
          assert.equal(cells.filter(Boolean).length, daysInMonth(day), show({ zone, day }));
        }
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it("pontos World Aquatics: 1000 no tempo base, iguais à conta exata com inteiros, e nunca sobem com um tempo pior", () => {
    const strokes: Stroke[] = ["free", "back", "breast", "fly", "im"];
    const courses: PoolCourse[] = ["scm", "lcm"];
    const g = generator(1000);
    let events = 0;
    for (const gender of ["M", "F"] as const) {
      for (const course of courses) {
        for (const stroke of strokes) {
          for (const distance of [50, 100, 200, 400, 800, 1500]) {
            const points = (cs: number) => finaPoints(cs / 100, course, stroke, distance, gender);
            if (points(1000) === 0) continue; // no base time for this event
            events += 1;
            // The base time is the slowest time still worth 1000 points.
            let low = 1;
            let high = 400_000;
            while (low < high) {
              const mid = Math.ceil((low + high) / 2);
              if (points(mid) >= 1000) low = mid;
              else high = mid - 1;
            }
            const base = low;
            const event = { gender, course, stroke, distance, base };
            assert.equal(points(base), 1000, show(event));
            assert.ok(points(base + 1) < 1000, show(event));
            // The exact value with integers (hundredths), with no rounding error: the oracle.
            const cube = (value: number) => BigInt(value) * BigInt(value) * BigInt(value);
            const exact = (cs: number) => Number((BigInt(1000) * cube(base)) / cube(cs));
            let previous = Infinity;
            const times = Array.from({ length: 300 }, () => g.int(Math.floor(base * 0.7), base * 3)).sort((a, b) => a - b);
            for (const cs of times) {
              const value = points(cs);
              assert.equal(value, exact(cs), show({ ...event, cs }));
              assert.ok(Number.isInteger(value) && value >= 0 && value <= previous, show({ ...event, cs, value, previous }));
              previous = value;
            }
          }
        }
      }
    }
    assert.ok(events >= 60, `only ${events} events with a base time`);
    assert.equal(finaPoints(60, "scm", "free", 100, ""), 0);
    assert.equal(finaPoints(0, "scm", "free", 100, "M"), 0);
    assert.equal(finaPoints(-5, "scm", "free", 100, "F"), 0);
  });

  it("parciais: as marcas de cada prova crescem, acabam na distância e nunca partilham o mesmo lugar", () => {
    for (const course of ["scm", "lcm"] as const) {
      const pool = poolLength(course);
      for (const distance of RACE_DISTANCES) {
        if (distance < pool) continue;
        const marks = raceMarks(distance, course);
        const race = { course, distance, marks };
        assert.ok(marks.length > 0, show(race));
        assert.equal(marks[marks.length - 1], distance, show(race));
        marks.forEach((at, index) => assert.ok(at > 0 && (index === 0 || at > marks[index - 1]), show(race)));
        if (!isDetailedRace(distance)) {
          assert.deepEqual(marks, Array.from({ length: distance / 50 }, (_, index) => (index + 1) * 50), show(race));
          continue;
        }
        // Every wall is a mark, and each mark has its own slot (lap, offset): two marks in one slot lose a split.
        for (let wall = pool; wall <= distance; wall += pool) assert.ok(marks.includes(wall), show({ ...race, wall }));
        const slots = marks.map((at) => {
          const { lapIndex, offset } = markMeta(at, course, distance);
          assert.ok(lapIndex * pool < at && at <= (lapIndex + 1) * pool, show({ ...race, at, lapIndex }));
          return `${lapIndex}:${offset}`;
        });
        assert.equal(new Set(slots).size, slots.length, show({ ...race, slots }));
      }
    }
  });
});
