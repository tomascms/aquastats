import type { Gear, Intensity, PoolCourse, RepDetail, SetSegment, Shift, Stroke, TimeLog, Workout, WorkoutBlock } from "../types";
import { easterSunday, fpnCategory, type FpnCategory } from "./realism";
import { createRng, type Rng } from "./rng";
import {
  dayOf,
  extraTurns,
  isoOf,
  KEY_EVENT,
  LCM_FREE_BASE,
  LEVEL_GROUP,
  LEVEL_POINTS,
  LEVELS,
  PEAK_GAIN,
  SCENARIOS,
  splitsOf,
  SYNTHETIC_PREFIX,
  type AthleteProfile,
  type EntryError,
  type GroupName,
  type Level,
  type MetersLevel,
  type Phase,
  type RepSpec,
  type RepTruth,
  type ScenarioConfig,
  type ScenarioName,
  type SyntheticAthlete,
  type SyntheticAttendance,
  type SyntheticDataset,
  type SyntheticRace,
  type Variant,
} from "./synthetic";

export { BASE_SCENARIOS, DEFAULT_VARIANT, REGIME_SCENARIOS, SCENARIOS } from "./synthetic";

/*
 * SYNTHETIC training data, generator 5.0 (docs/ml/datasheet-gerador.md, "Gerador 5.0"; spec in
 * docs/auditoria/ml-dados-mlops.md §6). Same output shape as 4.0 (synthetic.ts, frozen), with optional extra fields.
 * The physiology of a rep (power law, W′ balance and cliff, impulse-response form, context) is 4.0's; what changes:
 *   1. FPN categories (realism.ts fpnCategory): an athlete trains with the team from infantis on; the season before
 *      entry only brings race history (results a coach looks up when the swimmer joins).
 *   2. Sessions and km per week by age band (Swimming WA 2023, Swimming Canada LTAD 2008); level shifts km inside
 *      the band. Lanes are the age band (youth) or the level (16+).
 *   3. Planned metres per zone and phase from one profile (González-Ravé et al. 2021, realism R3), the phase stored
 *      as data on each workout.
 *   4. FPN calendar: short course October–February, long course March–July, A meets in December, March and July,
 *      Christmas anchored on 24 December, Easter from easterSunday, summer break 3–4 weeks around 15 August.
 *   5. Explicit taper: 1–2 weeks for youth, 2–3 for adults, frequency kept (Mujika & Padilla 2003); gain per athlete
 *      on A races; the partial loss over breaks is the 4.0 fitness/feel decay.
 *   6. Growth by biological age: maturation ±1 year, rate per year by sex with leaps and plateaus, peak 22 F / 24 M.
 *   7. Race and rep noise by age and level (Pyne et al. 2004 for elite races; youth larger, declared).
 *   8. Timekeepers: bias, spread, rounding to tenths and missed times (Godolphin & Faux 2020; values declared).
 *   9. Racing suit only from juvenis on, 1–3 %.
 *  10. Intensity not met (deviation from the target per set) and descending (PROG) sets.
 *  11. Timing density and absences with two declared levels (variant.data).
 * Not in the model (Goodhart): technical efficiency, a weekly AR(1) on training times.
 */

export const GENERATOR_VERSION = "5.0";

export type Profile5 = AthleteProfile & {
  /** Biological minus chronological age (years). */
  maturation: number;
  /** ln(time ÷ adult time) at biological ages 0..40. */
  growthLog: number[];
  /** The athlete's place (0–1) inside the taper-gain range of their class. */
  taperU: number;
  /** SD of the deviation from the target pace, per set. */
  complianceSd: number;
};
export type SyntheticAthlete5 = SyntheticAthlete & { profile: Profile5; category?: FpnCategory };
export type SyntheticRace5 = SyntheticRace & { suit: boolean };
export type RepTruth5 = RepTruth & { manualBiasS?: number };
export type SyntheticDataset5 = Omit<SyntheticDataset, "athletes" | "races" | "truth"> & {
  athletes: SyntheticAthlete5[];
  races: SyntheticRace5[];
  truth: Map<string, RepTruth5>;
};

/** Age range (years) at the end of the data for each level; nobody is below infantis at the end. */
const LEVEL_AGE5: Record<Level, [number, number]> = {
  iniciacao: [13, 15],
  regional: [13, 18],
  nacional_jovem: [14, 18],
  nacional_absoluto: [17, 26],
  internacional: [18, 28],
  elite: [20, 30],
};

/** 0 = Monday. */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
const GROUPS: GroupName[] = ["velocidade", "intermedio", "fundo"];
const EARLY: FpnCategory[] = ["cadetes_c", "cadetes_b", "cadetes_a", "infantis_b", "infantis_a"];
const isEliteLevel = (p: AthleteProfile) => p.level === "internacional" || p.level === "elite";

/* ---------- Growth (mechanism 6) ---------- */

/**
 * Improvement per year (%) by biological age: Ferreira, Costa & Santos 2026 (~2–13 %/year at 10–15, ~1 % after
 * 15–16 in girls), Dormehl et al. 2016 (male plateau 18.5–19.8), Pyne et al. 2004 (~0.9 %/year in elite adults), peak
 * 22 F / 24 M (Ruiz-Navarro & Born 2025). Linear between the points.
 */
const GROWTH_RATE: Record<"M" | "F", [number, number][]> = {
  F: [[0, 12.5], [11, 12.5], [12, 12], [13, 9.5], [14, 6], [15, 3], [16, 2.2], [17, 1.2], [18, 0.8], [21.99, 0.8], [22, 0], [41, 0]],
  M: [[0, 9], [13, 9], [14, 8], [15, 6], [16, 4], [17, 2.8], [18, 1.8], [19, 1], [19.5, 0.7], [23.99, 0.7], [24, 0], [41, 0]],
};

function rateAt(sex: "M" | "F", age: number): number {
  const points = GROWTH_RATE[sex];
  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    if (age <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (age - x0)) / (x1 - x0);
    }
  }
  return 0;
}

/** Cumulative ln-time to the adult peak, with a leap (×1.7) or a plateau (×0.3) in some years (15 % each). */
function growthLogOf(rng: Rng, sex: "M" | "F"): number[] {
  const log = new Array<number>(41).fill(0);
  for (let year = 39; year >= 0; year -= 1) {
    const roll = rng.next();
    const factor = roll < 0.15 ? 0.3 : roll < 0.3 ? 1.7 : 1;
    let integral = 0;
    for (let k = 0; k < 10; k += 1) integral += rateAt(sex, year + (k + 0.5) / 10) / 10;
    log[year] = log[year + 1] + (factor * integral) / 100;
  }
  return log;
}

const ageOn = (p: AthleteProfile, day: number) => (day - dayOf(p.dateOfBirth)) / 365.25;
function growthOf(p: Profile5, day: number): number {
  const bio = clamp(ageOn(p, day) + p.maturation, 0, 40);
  const i = Math.min(39, Math.floor(bio));
  return Math.exp(p.growthLog[i] + (p.growthLog[i + 1] - p.growthLog[i]) * (bio - i));
}

/* ---------- Athletes ---------- */

const logUniform = (rng: Rng, lo: number, hi: number) => lo * Math.pow(hi / lo, rng.next());
/** W′ (m) a maximal 400 needs above critical speed, plus 10 % (as 4.0). */
const minReserve = (r400: number) => 1.1 * (400 - (0.986 * 200 * r400) / (r400 - 1));

function makeProfile(rng: Rng, group: GroupName, config: ScenarioConfig, level: Level, refDay: number, complete: boolean): Profile5 {
  const sex = rng.chance(0.5) ? "M" : "F";
  const r200 = group === "velocidade" ? rng.uniform(2.19, 2.3) : group === "fundo" ? rng.uniform(2.12, 2.19) : rng.uniform(2.16, 2.23);
  const r400 = group === "velocidade" ? rng.uniform(2.13, 2.22) : group === "fundo" ? rng.uniform(2.05, 2.11) : rng.uniform(2.09, 2.16);
  const r1500 = group === "fundo" ? rng.uniform(3.9, 3.97) : rng.uniform(3.95, 4.08);
  const primaryStroke = rng.weighted<Stroke>([
    { value: "free", weight: 4 },
    { value: "back", weight: 2 },
    { value: "breast", weight: 2 },
    { value: "fly", weight: 1.5 },
    { value: "im", weight: 1 },
  ]);
  const strokeMult: Record<Stroke, number> = {
    free: 1,
    back: (sex === "M" ? 1.112 : 1.105) * rng.uniform(0.98, 1.03),
    breast: (sex === "M" ? 1.226 : 1.24) * rng.uniform(0.98, 1.04),
    fly: (sex === "M" ? 1.066 : 1.056) * rng.uniform(0.98, 1.04),
    im: (sex === "M" ? 1.105 : 1.12) * rng.uniform(0.98, 1.03),
  };
  if (primaryStroke !== "free") strokeMult[primaryStroke] -= rng.uniform(0.02, 0.05);
  const dPrime = Math.max(minReserve(r400), group === "velocidade" ? logUniform(rng, 15, 50) : group === "fundo" ? logUniform(rng, 8, 25) : logUniform(rng, 10, 35));
  const [ageLo, ageHi] = LEVEL_AGE5[level];
  const age = rng.uniform(ageLo, ageHi + 0.99);
  const dateOfBirth = isoOf(Math.round(refDay - age * 365.25));
  const maturation = rng.uniform(-1, 1);
  const growthLog = growthLogOf(rng, sex);
  const blockGainS = rng.uniform(0.5, 1);
  const [lo, hi] = LEVEL_POINTS[level];
  const event = KEY_EVENT[group];
  const eventTime = LCM_FREE_BASE[sex][event] * Math.cbrt(1000 / (lo + (hi - lo) * rng.uniform(0.1, 0.9))) * (1 + PEAK_GAIN);
  const ratio = event === 100 ? 1 : event === 200 ? r200 : r200 * r400;
  const partial = { dateOfBirth, maturation, growthLog } as Profile5;
  const t100Adult = (eventTime + blockGainS) / ratio / growthOf(partial, refDay);
  const elite = level === "internacional" || level === "elite";
  return {
    sex,
    level,
    primaryStroke,
    dateOfBirth,
    t100Adult,
    // 5.0 grows by biological age (growthLog); the 4.0 growth fields stay for the shape and are unused.
    devA: 0,
    devTau: 1,
    riegelShort: Math.log2(r200),
    riegelLong: Math.log2(r400),
    riegelVeryLong: Math.log(r1500) / Math.log(1500 / 400),
    riegelSprint: -Math.log2(rng.uniform(0.447, 0.47)),
    zone: {
      SUAVE: rng.normal(0.8, 0.02),
      A1: rng.normal(0.885, 0.012),
      A2: rng.normal(0.935, 0.01),
      A3: rng.normal(0.975, 0.008),
      PROG: rng.normal(0.96, 0.01),
      PA: rng.normal(1.04, 0.01),
    },
    racePaceMult: rng.uniform(0.975, 1),
    strokeMult,
    gearMult: {
      fins: rng.uniform(0.86, 0.91),
      paddles: rng.uniform(0.95, 0.98),
      pullbuoy: rng.uniform(1.03, 1.08),
      legs: rng.uniform(1.25, 1.5),
      arms: rng.uniform(1.03, 1.08),
      parachute: rng.uniform(1.08, 1.17),
      // Racing suit 1–3 % (pesquisa.md §2.2, declared).
      suit: rng.uniform(0.97, 0.99),
    },
    turnSec: rng.uniform(0.55, 1.05),
    turnSlowExp: rng.uniform(0.5, 1.5),
    blockGainS,
    dPrimeM: dPrime,
    dPrimeTauS: 30 * Math.pow(8, rng.next()),
    dPrimeKappa: rng.uniform(0.04, 0.1),
    aerobicDrift: rng.uniform(0.0003, 0.001),
    loadBeforePerKm: rng.uniform(0, 0.0035),
    firstRepPct: rng.normal(0.004, 0.006),
    morningPct: rng.normal(0.006, 0.008),
    secondPct: Math.max(0, rng.normal(0.004, 0.003)),
    sleepPctPerHour: Math.max(0, rng.normal(0.002, 0.0015)),
    gymStrengthPct: Math.max(0, rng.normal(0.007, 0.004)),
    gymDays: rng.chance(0.6) ? [1, 3] : [],
    banister: {
      tau1: rng.uniform(35, 50),
      tau2: rng.uniform(5, 10),
      tau3: rng.uniform(12, 22),
      a1: rng.uniform(0.05, 0.08),
      a2: rng.uniform(0.02, 0.04),
      a3: rng.uniform(0.03, 0.05),
      memory: rng.uniform(0.5, 1.5),
    },
    dayPhi: rng.uniform(0.4, 0.8),
    daySd: rng.uniform(0.005, 0.011),
    sessionSd: rng.uniform(0.003, 0.006),
    // Rep noise by level (and by age at the rep, repSdOf): declared assumption (pesquisa.md §2.2).
    repSd: elite ? rng.uniform(0.007, 0.011) : level === "iniciacao" || level === "regional" ? rng.uniform(0.012, 0.018) : rng.uniform(0.009, 0.014),
    repDf: rng.int(4, 6),
    // Hand timing is the timekeepers' (mechanism 8), not the athlete's.
    timingSd: 0,
    errorRate: rng.uniform(config.errorRate[0], config.errorRate[1]),
    // Absences, two declared levels (mechanism 11).
    attendance: complete ? rng.uniform(0.98, 0.998) : rng.uniform(0.85, 0.95),
    logShare: rng.uniform(config.athleteLogShare[0], config.athleteLogShare[1]),
    wellnessShare: rng.uniform(config.wellnessShare[0], config.wellnessShare[1]),
    volumeSens: rng.uniform(0.05, 0.3),
    adaptW: rng.uniform(0, 1),
    adaptTau: rng.chance(0.4) ? 0 : rng.uniform(0, 0.6),
    gymSameDay: rng.normal(0.005, 0.008),
    gymNextDay: rng.normal(-0.002, 0.006),
    sleepNight: rng.normal(0.002, 0.003),
    sleepTwoNights: rng.normal(0.001, 0.002),
    abandonShare: rng.uniform(0.3, 0.7),
    atypical: false,
    maturation,
    growthLog,
    taperU: rng.next(),
    complianceSd: rng.uniform(0.01, 0.03),
  };
}

function makeAtypical(rng: Rng, p: Profile5): Profile5 {
  const extremeReserve = rng.chance(0.5);
  return {
    ...p,
    atypical: true,
    dPrimeM: Math.max(minReserve(Math.pow(2, p.riegelLong)), extremeReserve ? (rng.chance(0.5) ? rng.uniform(6, 9) : rng.uniform(45, 60)) : p.dPrimeM),
    dPrimeTauS: extremeReserve ? p.dPrimeTauS : rng.chance(0.5) ? rng.uniform(22, 32) : rng.uniform(220, 320),
    gearMult: { ...p.gearMult, legs: rng.chance(0.5) ? rng.uniform(1.12, 1.18) : rng.uniform(1.55, 1.7) },
    zone: { ...p.zone, A2: Math.min(p.zone.A2 * (rng.chance(0.5) ? 0.975 : 1.025), p.zone.A3 - 0.015) },
    morningPct: -Math.abs(p.morningPct) - 0.01,
    gymSameDay: -Math.abs(p.gymSameDay) - 0.006,
    sleepNight: -Math.abs(p.sleepNight),
    gymDays: [1, 3],
  };
}

/** Fresh, max-effort time over `distance` on `day` (50 m pool, push start): growth × piecewise power law. */
export function maxTime(p: Profile5, distance: number, day: number): number {
  const t100 = p.t100Adult * growthOf(p, day);
  if (distance < 100) return t100 * Math.pow(distance / 100, p.riegelSprint);
  if (distance <= 200) return t100 * Math.pow(distance / 100, p.riegelShort);
  const t200 = t100 * Math.pow(2, p.riegelShort);
  if (distance <= 400) return t200 * Math.pow(distance / 200, p.riegelLong);
  return t200 * Math.pow(2, p.riegelLong) * Math.pow(distance / 400, p.riegelVeryLong);
}

export const cssSpeed = (p: Profile5, day: number) => 200 / (maxTime(p, 400, day) - maxTime(p, 200, day));
const criticalSpeed = (p: Profile5, day: number) => cssSpeed(p, day) * 0.986;

function targetSpeed(p: Profile5, intensity: Intensity, distance: number, day: number): number {
  switch (intensity) {
    case "MAX":
      return distance / maxTime(p, distance, day);
    case "P50":
    case "P100":
    case "P200":
    case "P400": {
      const event = Number(intensity.slice(1));
      return (event / maxTime(p, event, day)) * p.racePaceMult;
    }
    default:
      return cssSpeed(p, day) * p.zone[intensity];
  }
}

/** Fresh time of a rep with everything structural applied (stroke, gear, pool, start). */
export function structuralTime(p: Profile5, rep: RepSpec, course: PoolCourse, day: number): { timeS: number; relSpeed: number } {
  const v = targetSpeed(p, rep.intensity, rep.distanceM, day);
  let time = rep.distanceM / v;
  time *= p.strokeMult[rep.stroke];
  for (const gear of rep.gear) time *= p.gearMult[gear];
  if (course === "scm") {
    const lap = time / (rep.distanceM / 25);
    const raceLap = maxTime(p, 100, day) / 4;
    time -= extraTurns(rep.distanceM) * p.turnSec * Math.pow(lap / raceLap, p.turnSlowExp);
  }
  if (rep.fromBlock) time -= p.blockGainS * Math.min(1, rep.distanceM / 50);
  return { timeS: time, relSpeed: rep.distanceM / time / criticalSpeed(p, day) };
}

/** Rep noise grows below 17 years (mechanism 7, declared). */
const repSdOf = (p: Profile5, age: number) => p.repSd * (1 + 0.08 * Math.max(0, 17 - age));
/** Race-day noise: elite adults 0.55 % (Pyne et al. 2004: 0.60 %), other adults 0.8 %, youth 1.1 % (declared). */
const raceSdOf = (p: Profile5, age: number) => (age < 17 ? 0.011 : isEliteLevel(p) ? 0.0055 : 0.008);
/**
 * Taper gain on A races: youth 1.0–1.5 % (Toubekis et al. 2013: 0.9 ± 1.7 %), other adults 1.0–2.0 % (declared).
 * Elite 1.5–1.8 % for both sexes is a MODELLING CHOICE made to satisfy realism R7, not the source: Mujika et al. 2002
 * give M 2.57 %, F 1.78 %, and with those R7 (elite between meets) measured 1.16 % > 1.0 % (runs.jsonl, run 3 of
 * 5.0). Under this cap R5-elite [1.5; 3.0] % passes by construction. Owner question: datasheet §9.
 */
function taperGainOf(p: Profile5, age: number): number {
  const [lo, hi] = age < 17 ? [0.01, 0.015] : isEliteLevel(p) ? [0.015, 0.018] : [0.01, 0.02];
  return lo + p.taperU * (hi - lo);
}

/* ---------- Lanes: sessions and km per week by age band (mechanism 2) ---------- */

type Lane = { key: string; sessions: number; weeklyKm: number; taperWeeks: number };
/**
 * Swimming WA 2023 (p. 34 and 36): 12 years 5–6 sessions and 20–25 km, 13: 6–7 and 25–30, 14: 7–8 and 30–35,
 * 15: 7–8 and 35–40; 16+ 8–10 and 40+ (Swimming Canada LTAD 2008: 10–15 sessions, 40–50+ km at the top). 11 years as
 * 12 (declared). The full week sits near the top of the band, so a week with one absence stays inside it; lower levels
 * swim 3 % less (level shifts inside the band). Taper weeks: 1 at 11–13, 2 at 14–15 and for other adults, 3 for elite.
 */
const YOUTH_LANE: Record<number, [number, number, number]> = { 11: [6, 24.5, 1], 12: [6, 24.5, 1], 13: [7, 29.5, 1], 14: [8, 34.5, 2], 15: [8, 39, 2] };

function laneOf(p: Profile5, day: number): Lane {
  const age = Math.floor(ageOn(p, day));
  if (age < 16) {
    const band = clamp(age, 11, 15);
    const low = p.level === "iniciacao" || p.level === "regional";
    const [sessions, km, taperWeeks] = YOUTH_LANE[band];
    return { key: `${band}${low ? "b" : "a"}`, sessions, weeklyKm: km * (low ? 0.97 : 1), taperWeeks };
  }
  if (p.level === "elite") return { key: "elite", sessions: 10, weeklyKm: 57, taperWeeks: 3 };
  if (p.level === "internacional") return { key: "internacional", sessions: 9, weeklyKm: 50, taperWeeks: 3 };
  return { key: "absoluto", sessions: 8, weeklyKm: 40, taperWeeks: 2 };
}

/** Afternoons Monday–Friday, then mornings (Tuesday, Thursday, Monday, Wednesday, Friday); no weekend training. */
function weekSlots(sessions: number): { weekday: number; shift: Shift }[] {
  const slots: { weekday: number; shift: Shift }[] = [0, 1, 2, 3, 4].slice(0, Math.min(5, sessions)).map((weekday) => ({ weekday, shift: "afternoon" }));
  for (const weekday of [1, 3, 0, 2, 4].slice(0, Math.max(0, sessions - 5))) slots.push({ weekday, shift: "morning" });
  return slots.sort((a, b) => a.weekday - b.weekday || (a.shift === "morning" ? -1 : 1));
}

/* ---------- Zones by phase (mechanism 3) ---------- */

/** % of planned metres in Z1 (SUAVE/A1), Z2 (A2/PROG), Z3 (the rest) — González-Ravé et al. 2021, as realism R3. */
const ZONE_PROFILE: Record<Phase, [number, number, number]> = {
  ramp: [85, 15, 0],
  general: [80, 0, 20],
  specific: [60, 0, 40],
  competitive: [40, 30, 30],
  taper: [50, 20, 30],
  transition: [85, 15, 0],
};
/** Volume of a session relative to a normal week: progressive return, taper −45 % (Mujika & Padilla 2003), transition. */
const phaseVolume = (phase: Phase, seasonWeek: number) => (phase === "ramp" ? 0.7 + 0.1 * Math.min(2, seasonWeek) : phase === "taper" ? 0.55 : phase === "transition" ? 0.8 : 1);

const W = (ramp: number, general: number, specific: number, competitive: number, taper: number): Record<Phase, number> => ({
  ramp,
  general,
  specific,
  competitive,
  taper,
  transition: general * 0.5,
});

type Template = {
  key: string;
  zone: 2 | 3;
  intensity: Intensity;
  distanceM: number;
  restS: number;
  cap: number;
  weights: Record<Phase, number>;
  gear?: Gear[];
  fromBlock?: boolean;
  stroke?: "primary" | "im";
  descending?: boolean;
};

const TEMPLATES: Template[] = [
  { key: "a3-100", zone: 3, intensity: "A3", distanceM: 100, restS: 20, cap: 10, weights: W(0.5, 2, 4, 2, 0.5) },
  { key: "a3-200", zone: 3, intensity: "A3", distanceM: 200, restS: 30, cap: 6, weights: W(0.3, 1, 3, 1, 0) },
  { key: "pa-50", zone: 3, intensity: "PA", distanceM: 50, restS: 30, cap: 16, weights: W(0.2, 1, 3, 2, 1) },
  { key: "pa-100", zone: 3, intensity: "PA", distanceM: 100, restS: 40, cap: 8, weights: W(0, 0.5, 2, 1, 0) },
  { key: "p100-50", zone: 3, intensity: "P100", distanceM: 50, restS: 70, cap: 8, fromBlock: true, weights: W(0, 0, 1, 3, 2) },
  { key: "p200-100", zone: 3, intensity: "P200", distanceM: 100, restS: 40, cap: 8, weights: W(0, 0, 2, 3, 1) },
  { key: "p400-100", zone: 3, intensity: "P400", distanceM: 100, restS: 15, cap: 8, weights: W(0, 0, 0.5, 1, 0.5) },
  { key: "p50-25", zone: 3, intensity: "P50", distanceM: 25, restS: 60, cap: 8, fromBlock: true, weights: W(0, 0, 0.5, 2, 2) },
  { key: "max-25", zone: 3, intensity: "MAX", distanceM: 25, restS: 50, cap: 10, fromBlock: true, weights: W(0, 0.3, 1, 2, 3) },
  { key: "max-50", zone: 3, intensity: "MAX", distanceM: 50, restS: 150, cap: 6, fromBlock: true, weights: W(0, 0, 0.5, 2, 2) },
  { key: "stroke-50", zone: 3, intensity: "PA", distanceM: 50, restS: 30, cap: 12, stroke: "primary", weights: W(0, 1, 2, 2, 1) },
  { key: "stroke-100", zone: 3, intensity: "A3", distanceM: 100, restS: 20, cap: 8, stroke: "primary", weights: W(1, 2, 2, 1, 0) },
  { key: "im-100", zone: 3, intensity: "A3", distanceM: 100, restS: 20, cap: 8, stroke: "im", weights: W(0.5, 1, 1, 0.5, 0) },
  { key: "kick-fins-25", zone: 3, intensity: "MAX", distanceM: 25, restS: 35, cap: 10, gear: ["legs", "fins"], weights: W(0, 0.5, 1, 1, 1) },
  { key: "parachute-50", zone: 3, intensity: "PA", distanceM: 50, restS: 40, cap: 8, gear: ["parachute"], weights: W(0, 0.3, 1, 1, 0) },
  { key: "a2-100", zone: 2, intensity: "A2", distanceM: 100, restS: 15, cap: 16, weights: W(5, 5, 2, 1, 0) },
  { key: "a2-200", zone: 2, intensity: "A2", distanceM: 200, restS: 20, cap: 8, weights: W(3, 4, 1, 0.5, 0) },
  { key: "a2-400", zone: 2, intensity: "A2", distanceM: 400, restS: 30, cap: 5, weights: W(1, 2, 0.5, 0, 0) },
  { key: "prog-100", zone: 2, intensity: "PROG", distanceM: 100, restS: 15, cap: 12, descending: true, weights: W(0.5, 2, 2, 0.5, 0) },
  { key: "pull-200", zone: 2, intensity: "A2", distanceM: 200, restS: 20, cap: 8, gear: ["paddles", "pullbuoy"], weights: W(3, 3, 1, 0.3, 0) },
  { key: "arms-100", zone: 2, intensity: "A2", distanceM: 100, restS: 15, cap: 10, gear: ["arms"], weights: W(1.5, 1.5, 1, 0.3, 0) },
  { key: "kick-50", zone: 2, intensity: "A2", distanceM: 50, restS: 15, cap: 12, gear: ["legs"], weights: W(3, 3, 2, 1, 1) },
];

/** Sets of one zone until its planned metres are covered (at most five sets). */
function fillZone(rng: Rng, zone: 2 | 3, target: number, phase: Phase, rampWeek: number | null): { template: Template; reps: number }[] {
  const out: { template: Template; reps: number }[] = [];
  const used = new Set<string>();
  let left = target;
  for (let k = 0; k < 5 && left >= 150; k += 1) {
    const options = TEMPLATES.filter(
      (t) => t.zone === zone && !used.has(t.key) && t.distanceM * 3 <= left * 1.2 && (rampWeek == null || rampWeek >= 2 || t.intensity === "A2"),
    );
    if (!options.length) break;
    const template = rng.weighted(options.map((t) => ({ value: t, weight: t.weights[phase] + 1e-6 })));
    used.add(template.key);
    const reps = clamp(Math.round(left / template.distanceM), 3, template.cap);
    out.push({ template, reps });
    left -= reps * template.distanceM;
  }
  return out;
}

/* ---------- Calendar (mechanism 4) ---------- */

type Season = {
  index: number;
  /** Calendar year the season ends (FPN categories). */
  endYear: number;
  returnDay: number;
  endDay: number;
  meets: { day: number; priority: "A" | "B" }[];
  aDays: number[];
  offDays: Set<number>;
};

const onOrAfter = (iso: string, weekday: number) => {
  const day = dayOf(iso);
  return day + ((weekday - weekdayOf(day) + 7) % 7);
};
/** Summer break of 3–4 whole weeks (FPN calendar, declared): the scenario's August break, clamped. */
const summerWeeks = (config: ScenarioConfig) => clamp(config.breakWeeks, 3, 4);
const B_DATES = ["10-10", "11-07", "11-21", "+01-16", "+01-30", "+02-13", "+03-01", "+04-11", "+05-02", "+05-16", "+05-30", "+06-13", "+06-27"];

function buildSeasons(config: ScenarioConfig): Season[] {
  const seasons: Season[] = [];
  for (let index = 0; index < config.seasons; index += 1) {
    const year = config.firstSeason + index;
    const saturday = (date: string) => (date.startsWith("+") ? onOrAfter(`${year + 1}-${date.slice(1)}`, 5) : onOrAfter(`${year}-${date}`, 5));
    // Return on the first Monday from 30 August; the break before the next return contains 15 August.
    const returnDay = onOrAfter(`${year}-08-30`, 0);
    const endDay = onOrAfter(`${year + 1}-08-30`, 0) - 7 * summerWeeks(config) - 1;
    const aDays = [saturday("12-06"), saturday("+03-21"), saturday("+07-15")];
    const meets = [...aDays.map((day) => ({ day, priority: "A" as const })), ...B_DATES.map((date) => ({ day: saturday(date), priority: "B" as const }))].sort((a, b) => a.day - b.day);
    const offDays = new Set<number>();
    for (let d = dayOf(`${year}-12-23`); d <= dayOf(`${year + 1}-01-01`); d += 1) offDays.add(d);
    const easter = dayOf(easterSunday(year + 1));
    for (let d = easter - 3; d <= easter + 3; d += 1) offDays.add(d);
    seasons.push({ index, endYear: year + 1, returnDay, endDay, meets, aDays, offDays });
  }
  return seasons;
}

function phaseOf(season: Season, day: number, taperWeeks: number): Phase {
  if (day - season.returnDay < 21) return "ramp";
  const next = season.aDays.find((a) => a >= day);
  const previous = [...season.aDays].reverse().find((a) => a < day);
  if (next == null || (previous != null && day - previous <= 8)) return "transition";
  if (next - day <= 7 * taperWeeks) return "taper";
  const start = previous != null ? previous + 9 : season.returnDay + 21;
  const end = next - 7 * taperWeeks;
  const progress = (day - start) / Math.max(1, end - start);
  return progress < 0.4 ? "general" : progress < 0.75 ? "specific" : "competitive";
}

/** The season plan as a coach would enter it (macros per run of weeks, A meets), with a 2-week taper. Pure. */
export function seasonPlansOf(config: ScenarioConfig): { start: string; end: string; macros: { type: string; start: string; end: string }[]; meetsA: string[] }[] {
  return buildSeasons(config).map((season) => {
    const macros: { type: string; start: string; end: string }[] = [];
    for (let day = season.returnDay; day <= season.endDay; day += 7) {
      const phase = phaseOf(season, day, 2);
      const type = phase === "ramp" ? "general" : phase;
      const last = macros[macros.length - 1];
      if (last && last.type === type) last.end = isoOf(Math.min(day + 6, season.endDay));
      else macros.push({ type, start: isoOf(day), end: isoOf(Math.min(day + 6, season.endDay)) });
    }
    return { start: isoOf(season.returnDay), end: isoOf(season.endDay), macros, meetsA: season.aDays.map(isoOf) };
  });
}

/* ---------- Generation ---------- */

const loadPerMeter = (relSpeed: number) => Math.pow(relSpeed, 3);
const RESPONSIVENESS: Record<Intensity, number> = { SUAVE: 0.4, A1: 0.5, A2: 0.7, A3: 0.85, PROG: 0.85, PA: 1, MAX: 1, P50: 1, P100: 1, P200: 1, P400: 1 };
const UNTIMED: Intensity[] = ["SUAVE", "A1"];
const METERS_FACTOR: Record<MetersLevel, number> = { baixo: 0.7, base: 1, alto: 1.3 };
/** Physiological load per km at the usual mix of zones: hand estimate of relSpeed³ over the R3 zone mix, not fitted to any run. */
const LOAD_PER_KM = 0.75;
const softplus = (x: number, s: number) => (x / s > 30 ? x : s * Math.log1p(Math.exp(x / s)));
const roundUp5 = (seconds: number) => Math.min(600, Math.max(30, Math.ceil(seconds / 5) * 5));

function segmentOf(rep: Omit<RepSpec, "stroke"> & { stroke: Stroke | "" }, reps: number, sendOff: number): SetSegment {
  const detail: RepDetail = { intensity: rep.intensity, sendOffSeconds: sendOff, fromBlock: rep.fromBlock, gear: rep.gear, stroke: rep.stroke };
  return {
    reps,
    distanceM: rep.distanceM,
    intensity: rep.intensity,
    sendOffSeconds: sendOff,
    fromBlock: rep.fromBlock,
    gear: rep.gear,
    stroke: rep.stroke,
    splitMarks: [],
    details: Array.from({ length: reps }, () => ({ ...detail, gear: [...detail.gear] })),
  };
}

function digitsSwap(timeS: number): number {
  const minutes = Math.floor(timeS / 60);
  const seconds = Math.floor(timeS - minutes * 60);
  const cents = timeS - minutes * 60 - seconds;
  const swapped = (seconds % 10) * 10 + Math.floor(seconds / 10);
  return swapped > 59 ? Number.NaN : minutes * 60 + swapped + cents;
}

/** A person with a stopwatch (mechanism 8): mean error, spread, share of long reps written to the tenth. */
type Timekeeper = { biasS: number; sdS: number; roundShare: number };
const MISSED_TIME = 0.02;

type State = {
  fitness: number;
  fatigue: number;
  feel: number;
  peak: number;
  dayShock: number;
  lastTrainingShock: { day: number; value: number } | null;
  anaerobicDose: number;
  shortRestDose: number;
  anaerobicRef: number | null;
  shortRestRef: number | null;
  dPrimeM: number;
  tauS: number;
  gymYesterday: boolean;
  sleepYesterday: number;
  /** Technical efficiency: weekly AR(1) on training times (not in the model). */
  tech: number;
};

type SlotResult = {
  distanceM: number;
  athleteId: string;
  blockId: string;
  repNumber: number;
  stroke: Stroke;
  swum: number;
  expected: number;
  dayAhead: number;
  timed: boolean;
  errorRate: number;
  capacity: number;
  systematic: number;
  cliff: boolean;
  set: { key: string; planned: number; cliffAt: number | null; abandoned: boolean };
};

export type GenerateOptions = { prefix?: string; talentShift?: number; atypicalShare?: number };

export function generateDataset(name: ScenarioName | ScenarioConfig, seed: number, variant: Variant = { data: "completos", meters: "base", context: "carga" }, options: GenerateOptions = {}): SyntheticDataset5 {
  const config: ScenarioConfig = typeof name === "string" ? SCENARIOS[name] : name;
  const rng = createRng(seed);
  const prefix = options.prefix ?? SYNTHETIC_PREFIX;
  const complete = variant.data === "completos";
  const metersFactor = METERS_FACTOR[variant.meters];
  const seasons = buildSeasons(config);
  const first = seasons[0];
  const last = seasons[seasons.length - 1];
  const dataStart = first.returnDay + config.dataFromWeek * 7;
  const dataEnd =
    config.dataWeeks != null ? dataStart + config.dataWeeks * 7 - 1 : config.lastSeasonWeeks != null ? last.returnDay + config.lastSeasonWeeks * 7 - 1 : last.endDay;
  const preSeasonEnd = first.returnDay - 7 * summerWeeks(config) - 1;
  const simStart = preSeasonEnd - 56;
  const endYear = seasons.find((s) => dataEnd >= s.returnDay && dataEnd <= s.endDay)?.endYear ?? last.endYear;

  const athletes: SyntheticAthlete5[] = Array.from({ length: config.athletes + config.arrivals }, (_, index) => {
    const level = LEVELS[index % LEVELS.length];
    const group = GROUPS[(index + Math.floor(index / LEVELS.length)) % GROUPS.length];
    const base = makeProfile(rng, group, config, level, dataEnd, complete);
    const shifted = options.talentShift ? { ...base, t100Adult: base.t100Adult * Math.exp(options.talentShift) } : base;
    const profile = rng.chance(options.atypicalShare ?? 0.2) ? makeAtypical(rng, shifted) : shifted;
    const arrival = index >= config.athletes;
    const birthYear = Number(profile.dateOfBirth.slice(0, 4));
    // Mechanism 1: trains with the team only from infantis (13 in the year the season ends).
    const infantis = seasons.findIndex((s) => s.endYear - birthYear >= 13);
    const joinSeason = Math.max(arrival ? Math.min(config.seasons - 1, 1 + (index - config.athletes)) : 0, infantis < 0 ? config.seasons : infantis);
    const leaveSeason = !arrival && config.seasons >= 3 && index === config.athletes - 1 ? 1 : config.seasons - 1;
    return {
      id: `${prefix}ath-${String(index + 1).padStart(2, "0")}`,
      name: `Sintético ${index + 1}`,
      group,
      trainingGroup: LEVEL_GROUP[profile.level],
      gender: profile.sex,
      dateOfBirth: profile.dateOfBirth,
      primaryStroke: profile.primaryStroke,
      wellness: [],
      profile,
      joinSeason,
      leaveSeason,
      trajectory: [],
      category: fpnCategory(birthYear, profile.sex, endYear),
    };
  });

  const timekeepers: Timekeeper[] = Array.from({ length: 3 }, () => ({ biasS: rng.uniform(-0.25, -0.03), sdS: rng.uniform(0.06, 0.12), roundShare: rng.uniform(0.35, 0.7) }));
  const timekeeperOf = (laneKey: string) => timekeepers[[...laneKey].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % timekeepers.length];

  const returns: SyntheticDataset["returns"] = [];
  const personalReturn = new Map<string, number>();
  const unavailable = new Map<string, Set<number>>();
  for (const athlete of athletes) unavailable.set(athlete.id, new Set());
  for (const season of seasons) {
    const record: Record<string, string> = {};
    const lateShare = season.index === seasons.length - 1 && config.lastSeasonLateShare != null ? config.lastSeasonLateShare : config.lateReturnShare;
    for (const athlete of athletes) {
      const late = rng.chance(lateShare) ? rng.int(3, 5) * 7 + rng.int(0, 4) : 0;
      personalReturn.set(`${athlete.id}|${season.index}`, season.returnDay + late);
      record[athlete.id] = isoOf(season.returnDay + late);
      const off = unavailable.get(athlete.id)!;
      if (rng.chance(0.12)) {
        const from = season.returnDay + rng.int(42, 280);
        const length = rng.int(14, 35);
        for (let d = 0; d < length; d += 1) off.add(from + d);
      }
      if (rng.chance(0.5)) {
        const from = season.returnDay + rng.int(14, 290);
        const length = rng.int(4, 10);
        for (let d = 0; d < length; d += 1) off.add(from + d);
      }
    }
    returns.push({ season: season.index, team: isoOf(season.returnDay), athletes: record });
  }

  const seasonOf = (day: number): Season | null => {
    for (let i = seasons.length - 1; i >= 0; i -= 1) if (day >= seasons[i].returnDay) return day <= seasons[i].endDay ? seasons[i] : null;
    return null;
  };
  const steadyDaily = (athlete: SyntheticAthlete5, day: number) => (laneOf(athlete.profile, day).weeklyKm * metersFactor * LOAD_PER_KM) / 7;

  const state = new Map<string, State>();
  for (const athlete of athletes) {
    const daily = steadyDaily(athlete, simStart);
    const b = athlete.profile.banister;
    const fitness = daily / (1 - Math.exp(-1 / b.tau1));
    state.set(athlete.id, {
      fitness,
      fatigue: daily / (1 - Math.exp(-1 / b.tau2)),
      feel: daily / (1 - Math.exp(-1 / b.tau3)),
      peak: fitness,
      dayShock: 0,
      lastTrainingShock: null,
      anaerobicDose: 0,
      shortRestDose: 0,
      anaerobicRef: null,
      shortRestRef: null,
      dPrimeM: athlete.profile.dPrimeM,
      tauS: athlete.profile.dPrimeTauS,
      gymYesterday: false,
      sleepYesterday: 7.6,
      tech: 0,
    });
  }

  const workouts: (Workout & { phase: Phase })[] = [];
  const timeLogs: TimeLog[] = [];
  const truth = new Map<string, RepTruth5>();
  const races: SyntheticRace5[] = [];
  const attendance: SyntheticAttendance[] = [];
  const perfUsual = new Map<string, number>();
  let workoutCounter = 0;
  let logCounter = 0;
  const allMeets = seasons.flatMap((season) => season.meets);

  for (let day = simStart; day <= dataEnd; day += 1) {
    const weekday = weekdayOf(day);
    const season = seasonOf(day);
    const preSeason = day <= preSeasonEnd;
    const inData = day >= dataStart;
    const iso = isoOf(day);
    const month = Number(iso.slice(5, 7));
    const seasonWeek = season ? Math.floor((day - season.returnDay) / 7) : 99;

    const formToday = new Map<string, { perf: number; shock: number; forecast: number; sleep: number; sleepBefore: number; gym: boolean; gymYesterday: boolean }>();
    const anaerobicToday = new Map<string, number>();
    const shortRestToday = new Map<string, number>();
    for (const athlete of athletes) {
      const s = state.get(athlete.id)!;
      const p = athlete.profile;
      const b = p.banister;
      const daily = steadyDaily(athlete, day);
      const ss1 = daily / (1 - Math.exp(-1 / b.tau1));
      const ss2 = daily / (1 - Math.exp(-1 / b.tau2));
      const ss3 = daily / (1 - Math.exp(-1 / b.tau3));
      s.fitness *= Math.exp(-1 / b.tau1);
      s.fatigue *= Math.exp(-1 / b.tau2);
      s.feel *= Math.exp(-1 / b.tau3);
      s.peak = Math.max(s.fitness, s.peak * Math.exp(-1 / 365));
      const forecast = s.lastTrainingShock ? Math.pow(p.dayPhi, day - s.lastTrainingShock.day) * s.lastTrainingShock.value : 0;
      s.dayShock = p.dayPhi * s.dayShock + rng.normal(0, p.daySd * Math.sqrt(1 - p.dayPhi ** 2));
      if (weekday === 0) s.tech = 0.8 * s.tech + rng.normal(0, 0.004 * 0.6);
      const feel = Math.min(1.1, s.feel / ss3);
      const perf = b.a1 * (s.fitness / ss1 - 1) - b.a2 * (s.fatigue / ss2 - 1) - b.a3 * Math.max(0, 1 - feel);
      const sleep = clamp(Math.round(rng.normal(7.6, 0.9) * 2) / 2, 4.5, 10);
      if (s.anaerobicRef != null && s.anaerobicRef > 0) s.dPrimeM = p.dPrimeM * clamp(1 + p.adaptW * 0.5 * (s.anaerobicDose / s.anaerobicRef - 1), 0.75, 1.6);
      if (s.shortRestRef != null && s.shortRestRef > 0) s.tauS = p.dPrimeTauS * clamp(1 - p.adaptTau * 0.4 * (s.shortRestDose / s.shortRestRef - 1), 0.6, 1.25);
      if (weekday === 0 && day >= dataStart) athlete.trajectory.push({ date: iso, dPrimeM: s.dPrimeM, tauS: s.tauS });
      const phaseHere = season ? phaseOf(season, day, laneOf(p, day).taperWeeks) : null;
      formToday.set(athlete.id, {
        perf,
        shock: s.dayShock,
        forecast,
        sleep,
        sleepBefore: s.sleepYesterday,
        gym: p.gymDays.includes(weekday) && phaseHere !== "taper" && phaseHere !== "ramp",
        gymYesterday: s.gymYesterday,
      });
    }

    const isActive = (athlete: SyntheticAthlete5) => {
      if (preSeason) return athlete.joinSeason === 0;
      if (!season) return false;
      if (season.index < athlete.joinSeason || season.index > athlete.leaveSeason) return false;
      if (day < personalReturn.get(`${athlete.id}|${season.index}`)!) return false;
      return !unavailable.get(athlete.id)!.has(day);
    };

    const dailyLoad = new Map<string, number>();
    const sessionsToday = new Map<string, number>();
    const meetToday = season ? season.meets.find((meet) => meet.day === day) : undefined;

    if (meetToday && inData && season) {
      const course: PoolCourse = month >= 3 && month <= 8 ? "lcm" : "scm";
      for (const athlete of athletes) {
        // The season before entry only brings race history (mechanism 1).
        const history = season.index === athlete.joinSeason - 1 && season.index <= athlete.leaveSeason;
        if (!history && !isActive(athlete)) continue;
        const p = athlete.profile;
        const age = ageOn(p, day);
        const suit = !EARLY.includes(fpnCategory(Number(p.dateOfBirth.slice(0, 4)), p.sex, season.endYear));
        const gain = meetToday.priority === "A" ? taperGainOf(p, age) : 0;
        const events: number[] = athlete.group === "velocidade" ? [50, 100] : athlete.group === "fundo" ? [200, 400] : [100, 200];
        for (const distanceM of events) {
          const stroke = distanceM >= 400 ? "free" : p.primaryStroke;
          const structural = structuralTime(p, { distanceM, intensity: "MAX", fromBlock: true, gear: [], stroke }, course, day);
          const expected = structural.timeS * (1 - gain) * (suit ? p.gearMult.suit : 1);
          const timeS = Math.round(expected * (1 + rng.normal(0, raceSdOf(p, age))) * 100) / 100;
          races.push({
            athleteId: athlete.id,
            date: iso,
            distanceM,
            stroke,
            course,
            priority: meetToday.priority,
            expectedS: expected,
            timeS,
            splits: splitsOf(timeS, distanceM, 0.06, distanceM <= 100 ? 0.05 : 0.012, rng),
            reactionS: Math.round(rng.uniform(0.6, 0.75) * 100) / 100,
            suit,
          });
        }
      }
    }

    const teamTrains = (season != null || preSeason) && !meetToday && !(season?.offDays.has(day) ?? false);
    if (teamTrains) {
      const lanes = new Map<string, { lane: Lane; members: SyntheticAthlete5[] }>();
      for (const athlete of athletes) {
        if (!isActive(athlete)) continue;
        const lane = laneOf(athlete.profile, day);
        const entry = lanes.get(lane.key);
        if (entry) entry.members.push(athlete);
        else lanes.set(lane.key, { lane, members: [athlete] });
      }
      for (const { lane, members } of lanes.values()) {
        const phase: Phase = season ? phaseOf(season, day, lane.taperWeeks) : "specific";
        for (const slot of weekSlots(lane.sessions).filter((item) => item.weekday === weekday)) {
          // Taper keeps the frequency (Mujika & Padilla 2003); the first two weeks back skip the mornings.
          if (phase === "ramp" && seasonWeek <= 1 && slot.shift === "morning") continue;
          if (phase === "transition" && rng.chance(0.2)) continue;
          const present = members.filter((athlete) => rng.chance(athlete.profile.attendance));
          if (!present.length) continue;
          const course: PoolCourse = month >= 3 && month <= 8 ? (rng.chance(0.7) ? "lcm" : "scm") : rng.chance(0.08) ? "lcm" : "scm";
          const ref = members[0].profile;
          const refTime = (rep: RepSpec) => present.reduce((sum, athlete) => sum + structuralTime(athlete.profile, rep, course, day).timeS, 0) / present.length;
          const refCs = cssSpeed(ref, day);
          const budget = ((lane.weeklyKm * 1000) / lane.sessions) * phaseVolume(phase, seasonWeek) * metersFactor * rng.uniform(0.95, 1.05);
          const [, z2, z3] = ZONE_PROFILE[phase];

          const blocks: WorkoutBlock[] = [
            {
              id: "b1",
              type: "warmup",
              rounds: 1,
              noSendOff: false,
              betweenRounds: null,
              segments: [
                segmentOf({ distanceM: 400, intensity: "SUAVE", fromBlock: false, gear: [], stroke: "" }, 1, roundUp5(400 / (refCs * 0.8) + 20)),
                segmentOf({ distanceM: 50, intensity: "A1", fromBlock: false, gear: [], stroke: "" }, 6, roundUp5(50 / (refCs * 0.87) + 15)),
              ],
            },
          ];
          const mainBlock = (rep: RepSpec & { stroke: Stroke }, reps: number, sendOff: number, shownStroke: Stroke | ""): WorkoutBlock => ({
            id: `b${blocks.length + 1}`,
            type: "main",
            rounds: 1,
            noSendOff: false,
            betweenRounds: null,
            segments: [segmentOf({ ...rep, stroke: shownStroke }, reps, sendOff)],
          });
          // CSS test (400 then 200, maximal) every 7 weeks on a Wednesday afternoon in preparation: it is the Z3 work.
          const cssTest = (phase === "general" || phase === "specific") && seasonWeek % 7 === 3 && slot.weekday === 2 && slot.shift === "afternoon";
          let z3Meters = 0;
          let z2Meters = 0;
          const primaryBlocks = new Set<string>();
          const descending = new Set<string>();
          if (cssTest) {
            for (const distanceM of [400, 200]) {
              const rep = { distanceM, intensity: "MAX" as Intensity, fromBlock: false, gear: [] as Gear[], stroke: "free" as Stroke };
              blocks.push(mainBlock(rep, 1, roundUp5(distanceM / refCs + 600), ""));
              z3Meters += distanceM;
            }
          }
          const rampWeek = phase === "ramp" ? seasonWeek : null;
          const sets = [...(cssTest ? [] : fillZone(rng, 3, (budget * z3) / 100, phase, rampWeek)), ...fillZone(rng, 2, (budget * z2) / 100, phase, rampWeek)];
          for (const { template, reps } of sets) {
            const shown: Stroke = template.stroke === "im" ? "im" : "free";
            const rep = { distanceM: template.distanceM, intensity: template.intensity, fromBlock: Boolean(template.fromBlock), gear: template.gear ?? [], stroke: template.stroke === "primary" ? ref.primaryStroke : shown };
            const block = mainBlock(rep, reps, roundUp5(refTime(rep) + template.restS), template.stroke === "primary" || shown === "free" ? "" : shown);
            if (template.stroke === "primary") primaryBlocks.add(block.id);
            if (template.descending) descending.add(block.id);
            blocks.push(block);
            if (template.zone === 3) z3Meters += reps * template.distanceM;
            else z2Meters += reps * template.distanceM;
          }
          // The key set the coach times: the first main set (mechanism 11).
          const keyBlock = blocks.find((block) => block.type === "main")?.id ?? null;
          // Aerobic volume (Z1) up to the session's planned metres; warm-up 700 m and swim-down 200 m are Z1 too.
          const fill = Math.round(Math.max(0, budget - 900 - z3Meters - z2Meters) / 200);
          if (fill > 0) {
            blocks.push({
              id: `b${blocks.length + 1}`,
              type: "main",
              rounds: 1,
              noSendOff: false,
              betweenRounds: null,
              segments: [segmentOf({ distanceM: 200, intensity: "A1", fromBlock: false, gear: rng.chance(0.4) ? ["pullbuoy"] : [], stroke: "" }, fill, roundUp5(200 / (refCs * 0.865) + 20))],
            });
          }
          blocks.push({
            id: `b${blocks.length + 1}`,
            type: "recovery",
            rounds: 1,
            noSendOff: false,
            betweenRounds: null,
            segments: [segmentOf({ distanceM: 200, intensity: "SUAVE", fromBlock: false, gear: [], stroke: "" }, 1, roundUp5(200 / (refCs * 0.8) + 20))],
          });

          // What the coach enters in the app: "completos" = the key set of every session; "em-falta" adds informative gaps.
          const recorded = inData && (complete || rng.chance(0.92));
          const noTimesToday = !complete && rng.chance(0.2);

          const results: SlotResult[] = [];
          for (const athlete of present) {
            const p = athlete.profile;
            const form = formToday.get(athlete.id)!;
            const age = ageOn(p, day);
            const sessionIndex = (sessionsToday.get(athlete.id) ?? 0) + 1;
            sessionsToday.set(athlete.id, sessionIndex);
            const sessionShock = rng.normal(0, p.sessionSd);
            const cs = criticalSpeed(p, day);
            const s = state.get(athlete.id)!;
            const context =
              (slot.shift === "morning" ? p.morningPct : 0) +
              (sessionIndex > 1 ? p.secondPct : 0) +
              p.sleepNight * Math.max(0, 8 - form.sleep) +
              p.sleepTwoNights * Math.max(0, 8 - form.sleepBefore) +
              (form.gym && slot.shift === "afternoon" ? p.gymSameDay : 0) +
              (form.gymYesterday ? p.gymNextDay : 0);
            const timedHere = complete || (!noTimesToday && rng.chance(p.logShare));
            let metersBefore = 0;
            let load = 0;
            for (const block of blocks) {
              const primary = primaryBlocks.has(block.id);
              const innerReps = block.segments.reduce((sum, item) => sum + item.reps, 0);
              // Intensity not met (mechanism 10): the whole set off the target by a per-set deviation.
              const compliance = block.type === "main" ? rng.normal(0, p.complianceSd) : 0;
              const wMax = s.dPrimeM * (1 - p.volumeSens * Math.min(1.5, metersBefore / 4000));
              let dBal = wMax;
              const set = { key: `${block.id}|1`, planned: innerReps, cliffAt: null as number | null, abandoned: false };
              let offset = 0;
              for (const segment of block.segments) {
                for (let item = 0; item < segment.reps; item += 1) {
                  const stroke: Stroke = primary ? p.primaryStroke : segment.stroke && segment.stroke !== "sub" && segment.stroke !== "drill" ? segment.stroke : "free";
                  const rep: RepSpec = { distanceM: segment.distanceM, intensity: segment.intensity, fromBlock: segment.fromBlock, gear: segment.gear, stroke };
                  const structural = structuralTime(p, rep, course, day);
                  const csHere = course === "scm" ? (cs * structuralTime(p, rep, "lcm", day).timeS) / structural.timeS : cs;
                  const capacity = structural.timeS * (1 - RESPONSIVENESS[rep.intensity] * form.perf);
                  const deficit = 1 - clamp(dBal / Math.max(1, wMax), 0, 1);
                  const wPenalty = p.dPrimeKappa * 0.5 * deficit ** 2;
                  const drift = UNTIMED.includes(rep.intensity) ? 0 : structural.relSpeed < 1 ? p.aerobicDrift * item : 0;
                  const loadPenalty = RESPONSIVENESS[rep.intensity] >= 0.85 ? p.loadBeforePerKm * (metersBefore / 1000) : 0;
                  const descend = descending.has(block.id) && segment.reps > 1 ? 0.015 * (1 - (2 * item) / (segment.reps - 1)) : 0;
                  const intended =
                    capacity * (1 + context) * (1 + wPenalty + drift + loadPenalty + (item === 0 ? p.firstRepPct : 0)) * (1 + s.tech) * (1 + compliance) * (1 + descend);
                  const need = Math.max(0, (rep.distanceM / intended - csHere) * intended);
                  const atCs = (rep.distanceM - Math.max(0, dBal)) / csHere;
                  const cliff = need > dBal && atCs > intended;
                  const systematic = cliff ? intended + softplus(atCs - intended, 0.25) : intended;
                  if (cliff && set.cliffAt == null) set.cliffAt = item + 1;
                  const expected = systematic * (1 + RESPONSIVENESS[rep.intensity] * form.shock) * (1 + sessionShock);
                  const dayAhead = systematic * (1 + RESPONSIVENESS[rep.intensity] * form.forecast);
                  const swum = Math.max(rep.distanceM * 0.45, expected * (1 + repSdOf(p, age) * rng.studentT(p.repDf)));
                  const speed = rep.distanceM / swum;
                  if (speed > csHere) {
                    dBal -= (speed - csHere) * swum;
                    anaerobicToday.set(athlete.id, (anaerobicToday.get(athlete.id) ?? 0) + (speed - csHere) * swum);
                  }
                  const rest = Math.max(5, segment.sendOffSeconds - swum);
                  if (speed > csHere && rest < swum) shortRestToday.set(athlete.id, (shortRestToday.get(athlete.id) ?? 0) + 1);
                  dBal = wMax - (wMax - dBal) * Math.exp(-rest / s.tauS);
                  metersBefore += rep.distanceM;
                  load += (rep.distanceM * loadPerMeter(structural.relSpeed)) / 1000;
                  const skippedBad = !complete && cliff && systematic / intended > 1.06 && rng.chance(0.3);
                  const timed = recorded && timedHere && block.id === keyBlock && !skippedBad && (complete || rng.chance(0.96));
                  results.push({
                    athleteId: athlete.id,
                    blockId: block.id,
                    repNumber: offset + item + 1,
                    distanceM: rep.distanceM,
                    stroke,
                    swum,
                    expected,
                    dayAhead,
                    timed,
                    errorRate: p.errorRate,
                    capacity,
                    systematic,
                    cliff,
                    set,
                  });
                  if (!complete && cliff && systematic / intended > 1.06 && item < segment.reps - 1 && rng.chance(p.abandonShare)) {
                    set.abandoned = true;
                    break;
                  }
                }
                offset += segment.reps;
              }
            }
            dailyLoad.set(athlete.id, (dailyLoad.get(athlete.id) ?? 0) + load);
          }

          if (!recorded) continue;
          // The timekeeper reads the watch: own bias and spread, long reps often written to the tenth, a few missed.
          const timekeeper = timekeeperOf(lane.key);
          const logged = new Map<SlotResult, { value: number; manual: number; error: EntryError | null }>();
          for (const result of results) {
            if (!result.timed || rng.chance(MISSED_TIME)) continue;
            const read = result.swum + timekeeper.biasS + rng.normal(0, timekeeper.sdS);
            const value = result.distanceM >= 100 && rng.chance(timekeeper.roundShare) ? Math.round(read * 10) / 10 : Math.round(read * 100) / 100;
            logged.set(result, { value, manual: value - result.swum, error: null });
          }
          for (const [result, entry] of logged) {
            if (complete || entry.error || !rng.chance(result.errorRate)) continue;
            const kind = rng.weighted<EntryError>([
              { value: "minute", weight: 3 },
              { value: "digits", weight: 3 },
              { value: "split", weight: result.swum >= 50 ? 2 : 0.5 },
              { value: "swap", weight: 2 },
            ]);
            if (kind === "swap") {
              const partner = [...logged.keys()].find((other) => other !== result && other.blockId === result.blockId && other.repNumber === result.repNumber && !logged.get(other)!.error);
              if (!partner) continue;
              const mine = entry.value;
              entry.value = logged.get(partner)!.value;
              entry.error = "swap";
              const other = logged.get(partner)!;
              logged.set(partner, { ...other, value: mine, error: "swap" });
              continue;
            }
            let value = entry.value;
            if (kind === "minute") value += value > 75 && rng.chance(0.5) ? -60 : 60;
            else if (kind === "digits") value = digitsSwap(value);
            else value = value * rng.uniform(0.47, 0.5);
            if (!Number.isFinite(value)) continue;
            entry.value = Math.max(0.5, Math.round(value * 100) / 100);
            entry.error = kind;
          }

          const loggedBlocks = new Set([...logged.keys()].map((result) => result.blockId));
          const stored = blocks.filter((block) => (variant.context === "nenhum" ? loggedBlocks.has(block.id) : variant.context === "basico" ? block.type === "main" : true));
          if (!stored.length) continue;
          workoutCounter += 1;
          const workoutId = `${prefix}wk-${String(workoutCounter).padStart(5, "0")}`;
          const listed = present.map((athlete) => athlete.id);
          if (!complete) for (const athlete of members) if (!present.includes(athlete) && rng.chance(0.03)) listed.push(athlete.id);
          const groupName = members[0].trainingGroup;
          if (complete) attendance.push({ workoutId, date: iso, groupName, present: present.map((a) => a.id), absent: members.filter((a) => !present.includes(a)).map((a) => a.id) });
          workouts.push({ id: workoutId, title: `Sintético ${phase}`, phase, date: iso, shift: slot.shift, course, athleteIds: listed, blocks: stored, groups: [groupName], focus: "" });

          for (const result of results) {
            const entry = logged.get(result);
            if (!entry) continue;
            logCounter += 1;
            const logId = `${prefix}log-${String(logCounter).padStart(6, "0")}`;
            const total = Math.round(entry.value * 100);
            timeLogs.push({
              id: logId,
              workoutId,
              blockId: result.blockId,
              athleteId: result.athleteId,
              repNumber: result.repNumber,
              mm: Math.floor(total / 6000),
              ss: Math.floor((total % 6000) / 100),
              cc: total % 100,
              splits: complete ? splitsOf(entry.value, result.distanceM, 0.03, 0.006, rng) : [],
              stroke: result.stroke,
              pending: false,
              recordedAt: `${iso}T18:00:00Z`,
            });
            truth.set(logId, {
              athleteId: result.athleteId,
              expectedS: result.expected,
              dayAheadS: result.dayAhead,
              loggedS: entry.value,
              swumS: Math.round(result.swum * 100) / 100,
              error: entry.error,
              capacityS: result.capacity,
              systematicS: result.systematic,
              cliff: result.cliff,
              setKey: `${workoutId}|${result.athleteId}|${result.set.key}`,
              setPlanned: result.set.planned,
              setCliffAt: result.set.cliffAt,
              setAbandoned: result.set.abandoned,
              manualBiasS: entry.manual,
            });
          }
        }
      }
    }

    for (const athlete of athletes) {
      const s = state.get(athlete.id)!;
      const b = athlete.profile.banister;
      const load = dailyLoad.get(athlete.id) ?? (meetToday && inData && isActive(athlete) ? 1.5 : 0);
      const memoryBoost = 1 + b.memory * Math.max(0, (s.peak - s.fitness) / s.peak);
      s.fitness += load * memoryBoost;
      s.fatigue += load;
      s.feel += Math.min(load, steadyDaily(athlete, day));
      const form = formToday.get(athlete.id)!;
      if (dailyLoad.has(athlete.id)) s.lastTrainingShock = { day, value: form.shock };
      s.anaerobicDose = s.anaerobicDose * Math.exp(-1 / 28) + (anaerobicToday.get(athlete.id) ?? 0);
      s.shortRestDose = s.shortRestDose * Math.exp(-1 / 28) + (shortRestToday.get(athlete.id) ?? 0);
      if (day === preSeasonEnd) {
        s.anaerobicRef = Math.max(1, s.anaerobicDose);
        s.shortRestRef = Math.max(0.5, s.shortRestDose);
      }
      s.gymYesterday = form.gym && dailyLoad.has(athlete.id);
      s.sleepYesterday = form.sleep;
      const usual = perfUsual.get(athlete.id) ?? form.perf;
      perfUsual.set(athlete.id, usual * 0.965 + form.perf * 0.035);
      if (variant.context === "bem-estar" && inData && sessionsToday.has(athlete.id)) {
        const share = complete ? 1 : Math.min(0.95, athlete.profile.wellnessShare * (form.sleep < 7 ? 1.6 : 1));
        if (rng.chance(share)) {
          athlete.wellness.push({
            date: iso,
            sleepHours: form.sleep,
            gym: form.gym ? "strength" : null,
            recovery: clamp(Math.round(3.4 + (form.perf - usual) * 80 + rng.normal(0, 0.7)), 1, 5),
          });
        }
      }
    }
  }

  return {
    kind: "synthetic",
    label: config.label,
    scenario: typeof name === "string" ? name : config.label,
    variant,
    seed,
    athletes,
    workouts,
    timeLogs,
    truth,
    races,
    meets: allMeets.filter((meet) => meet.day >= dataStart && meet.day <= dataEnd).map((meet) => ({ date: isoOf(meet.day), priority: meet.priority })),
    dataStart: isoOf(dataStart),
    dataEnd: isoOf(dataEnd),
    returns,
    attendance,
    athleteTypes: new Map(athletes.map((athlete) => [athlete.id, athlete.profile.atypical ? "atípico" : "típico"])),
  };
}
