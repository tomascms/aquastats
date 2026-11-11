/**
 * Realism battery R1–R11 for the synthetic generator: targets fixed from published sources BEFORE tuning
 * (docs/ml/datasheet-gerador.md §8, docs/auditoria/ml-dados-mlops.md §2) and the statistics that check them.
 * Pure: no I/O. An "assumption" is a target with no source that supports it; it stays declared as such.
 */
import { workoutMeters } from "../rankings";
import type { Intensity, Workout } from "../types";
import { dayOf, isoOf, type SyntheticAthlete, type SyntheticDataset, type SyntheticRace } from "./synthetic";

export type RealismTarget = {
  id: "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9" | "R10" | "R11";
  statistic: string;
  accept: string;
  source: string;
  assumption: boolean;
};

const SWA = "Barclay G., Managing Athlete Training Load, Swimming WA Conference 2023 — https://wa.swimming.org.au/sites/default/files/assets/documents/SWA%20Conference%202023%20-%20Managing%20Athlete%20Training%20Load.pdf";
const SNC = "Swimming Canada, Long Term Athlete Development Strategy, 2008 — https://swimbc.ca/wp-content/uploads/SNC-LTAD-strategy-1.pdf";
const PYNE = "Pyne, Trewin & Hopkins, J Sports Sci 2004;22(7):613–620, doi:10.1080/02640410310001655822 — https://www.researchgate.net/publication/8345203";
const FPN_UNVERIFIED = "não aberto (fpnatacao.pt devolve 403); idades por pesquisa web, por verificar";

export const REALISM_TARGETS: readonly RealismTarget[] = [
  {
    id: "R1",
    statistic: "Sessões/semana, mediana por atleta-semana (≥ 2 sessões), por idade e elite (internacional/elite, ≥ 16 anos)",
    accept: "11 ∈ [5,6] (PRESSUPOSTO: extrapolado dos 12); 12 ∈ [5,6]; 13 ∈ [6,7]; 14 ∈ [7,8]; 15 ∈ [7,8]; elite ∈ [8,15]",
    source: `${SWA} (p. 36); ${SNC} (p. 30 e 32); elite = união 8–10 (SWA 15+) e 10–15 (SNC)`,
    assumption: false,
  },
  {
    id: "R2",
    statistic: "km/semana, mediana por idade e elite; p10 < p90 em cada faixa",
    accept: "11 ∈ [20,25] (PRESSUPOSTO: extrapolado dos 12); 12 ∈ [20,25]; 13 ∈ [25,30]; 14 ∈ [30,35]; 15 ∈ [35,40]; elite ∈ [40,60] (limite 60: PRESSUPOSTO)",
    source: `${SWA} (p. 34: 12 20–25, 13 25–30, 14 30–35, 15 35–40, 16+ 40+); ${SNC} (p. 30 e 32: 40–50+ km/sem)`,
    assumption: false,
  },
  {
    id: "R3",
    statistic: "% de metros planeados por zona (Z1 SUAVE/A1, Z2 A2/PROG, Z3 resto) e fase",
    accept: "±10 pp de geral 80/0/20, específica 60/0/40, pré-competição 40/30/30, taper 50/20/30",
    source: "González-Ravé et al., IJSPP 2021;16(7):913–926 — https://www.researchgate.net/publication/351351342 ; perfil por fase não confirmado no texto (PRESSUPOSTO)",
    assumption: true,
  },
  {
    id: "R4",
    statistic: "Calendário: piscina das provas e pausas da equipa (≥ 4 dias sem treino)",
    accept: "provas A de março e julho em PL; ≥ 90 % das provas out–fev em PC; Natal contém 24 dez–1 jan (7–14 d); Páscoa contém o domingo (5–9 d); verão 21–35 d",
    source: `FPN, Calendário de Competições Nacionais 2025/2026 — https://fpnatacao.pt/uploads/Calend%C3%A1rio_de_Competi%C3%A7%C3%B5es_Nacionais_2025-2026.pdf (${FPN_UNVERIFIED})`,
    assumption: true,
  },
  {
    id: "R5",
    statistic: "Ganho de taper: prova A vs mediana das provas B das 8 semanas anteriores (mesmo atleta, prova e piscina)",
    accept: "jovens (< 17 anos) ∈ [−0,8; 2,6] % (média ± 1 DP, não significativo); elite (internacional/elite, ≥ 17) ∈ [1,5; 3,0] %",
    source: "Toubekis et al., J Hum Kinet 2013;38:125–134 (0,9 ± 1,7 %, n.s.) — https://pmc.ncbi.nlm.nih.gov/articles/PMC3827763/ ; Mujika, Padilla & Pyne, Int J Sports Med 2002;23(8):582–587 (M 2,57 %, F 1,78 %) — https://www.thieme-connect.de/products/ejournals/pdf/10.1055/s-2002-35526.pdf",
    assumption: false,
  },
  {
    id: "R6",
    statistic: "Progressão anual do melhor tempo da época em PL (mesmo atleta e prova), mediana por sexo e idade a 1 jan",
    accept: "F 11–14 decrescente e ∈ [2; 13] %; F ≥ 16 ≤ 1,5 %; M patamar (1.ª idade com mediana ≤ 1 %/ano, +1; limiar PRESSUPOSTO) ∈ [18,5; 20]; adultos internacional/elite dos 19 ao pico (F < 22, M < 24) ∈ [0,3; 1,2] % (limite 0,3 PRESSUPOSTO)",
    source: `Ferreira, Costa & Santos, Sports 2026;14(4):164 — https://pmc.ncbi.nlm.nih.gov/articles/PMC13120615/ ; Dormehl, Robertson & Williams, Sports 2016;4(1):2 — https://pmc.ncbi.nlm.nih.gov/articles/PMC5968939/ ; ${PYNE} ; Ruiz-Navarro & Born, JFMK 2025;10(3):297 — https://pmc.ncbi.nlm.nih.gov/articles/PMC12372078/`,
    assumption: false,
  },
  {
    id: "R7",
    statistic: "CV em prova: mesma competição (tempo ÷ esperado do dia) e entre competições (resíduo à tendência linear por atleta/prova/piscina/época)",
    accept: "elite: mesma competição ∈ [0,5; 0,7] %, entre competições ∈ [0,7; 1,0] %; jovens > elite (PRESSUPOSTO)",
    source: `${PYNE} (0,60 % e 0,80 %); jovens > elite sem número (pesquisa.md §2.2)`,
    assumption: true,
  },
  {
    id: "R8",
    statistic: "CV das reps dentro da série (mesmo atleta, série e distância, ≥ 4 reps, sem a 1.ª, sem precipício nem erro), mediana",
    accept: "∈ [1; 3] %",
    source: "PRESSUPOSTO: sem fonte com número (pesquisa.md §2.2); a validar com o treinador",
    assumption: true,
  },
  {
    id: "R9",
    statistic: "Cronometragem manual em treino: viés médio (registado − verdade) e tempos ≥ 200 m sem centésimos",
    accept: "viés ∈ [−0,3; 0] s; ≥ 30 % dos tempos ≥ 200 m múltiplos de 0,1 s (ambos PRESSUPOSTO)",
    source: "Godolphin & Faux, J Swimming Research 2020;27(2), p. 4 e 8–9 (manual sem viés; não dá −0,3 s nem 30 %) — https://cdn.ymaws.com/swimmingcoach.org/resource/resmgr/swimresearch/Godolphin-Faux-manuscript.pdf",
    assumption: true,
  },
  {
    id: "R10",
    statistic: "Fato: provas com fato antes de juvenis (FPN, < 15 anos no ano em que a época acaba, igual por sexo) e efeito do fato",
    accept: "0 provas com fato antes de juvenis; efeito ∈ [1; 3] %",
    source: `FPN, Regulamento NP 2025/26 — https://fpnatacao.pt/uploads/Regulamento_Competicoes_Nacionais_NP_2025-2026.pdf (${FPN_UNVERIFIED}); efeito 1–3 % de fonte comercial (pesquisa.md §2.2)`,
    assumption: true,
  },
  {
    id: "R11",
    statistic: "Reps cronometradas por atleta-sessão com tempos, mediana",
    accept: "∈ [5; 15] (PRESSUPOSTO até haver piloto)",
    source: "PRESSUPOSTO: sem fonte pública; a medir no piloto",
    assumption: true,
  },
];

export type RealismCheck = { id: string; pass: boolean; measured: string; reason?: string };

/** Easter Sunday (Gregorian), Meeus/Jones/Butcher algorithm. */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export type FpnCategory = "cadetes_c" | "cadetes_b" | "cadetes_a" | "infantis_b" | "infantis_a" | "juvenis_b" | "juvenis_a" | "juniores" | "seniores";

/**
 * FPN category from the age reached in the calendar year the season ends (2025/26 → 2026). 2025/26 uses the same
 * ages for both sexes (web search; PDF not verified — datasheet §8), so `sex` does not change the result.
 */
export function fpnCategory(birthYear: number, sex: "M" | "F", seasonYear: number): FpnCategory {
  const age = seasonYear - birthYear;
  if (age <= 9) return "cadetes_c";
  if (age <= 11) return "cadetes_b";
  if (age === 12) return "cadetes_a";
  if (age === 13) return "infantis_b";
  if (age === 14) return "infantis_a";
  if (age === 15) return "juvenis_b";
  if (age === 16) return "juvenis_a";
  return age <= 18 ? "juniores" : "seniores";
}

/* ---------- small statistics ---------- */

const quantile = (values: number[], q: number) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((x, y) => x - y);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (pos - lo);
};
const median = (values: number[]) => quantile(values, 0.5);
const within = (value: number, lo: number, hi: number) => Number.isFinite(value) && value >= lo && value <= hi;
const fmt = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : "sem dados");
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};
const sd = (values: number[]) => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1));
};

const ageOn = (athlete: SyntheticAthlete, day: number) => (day - dayOf(athlete.dateOfBirth)) / 365.25;
const isElite = (athlete: SyntheticAthlete) => athlete.profile.level === "internacional" || athlete.profile.level === "elite";
/** Season start year (September → July). */
const seasonOf = (iso: string) => (Number(iso.slice(5, 7)) >= 9 ? Number(iso.slice(0, 4)) : Number(iso.slice(0, 4)) - 1);
const monthOf = (iso: string) => Number(iso.slice(5, 7));

/* ---------- samples: one pass per dataset, small enough to keep for every seed ---------- */

/** What the battery needs from one dataset. Numbers add up and lists concatenate when seeds are merged. */
export type RealismSamples = {
  sessions: Record<string, number[]>;
  km: Record<string, number[]>;
  /** Planned meters by `${phase}|${zone}`; `phases` counts workouts whose phase was known. */
  zoneMeters: Record<string, number>;
  phases: number;
  aMarch: number;
  aMarchLcm: number;
  aJuly: number;
  aJulyLcm: number;
  winterRaces: number;
  winterScm: number;
  christmas: number[];
  easter: number[];
  summer: number[];
  missingBreaks: number;
  taperYoung: number[];
  taperElite: number[];
  progression: Record<string, number[]>;
  adults: number[];
  withinElite: number[];
  betweenSs: Record<string, number>;
  betweenDof: Record<string, number>;
  setCvs: number[];
  biasSum: number;
  biasN: number;
  long: number;
  longRounded: number;
  perSession: number[];
  suitEarly: number;
  races: number;
  suitEffect: number[];
};

const AGE_BANDS = [11, 12, 13, 14, 15] as const;
const R1_BOUNDS: Record<string, [number, number]> = { 11: [5, 6], 12: [5, 6], 13: [6, 7], 14: [7, 8], 15: [7, 8], elite: [8, 15] };
const R2_BOUNDS: Record<string, [number, number]> = { 11: [20, 25], 12: [20, 25], 13: [25, 30], 14: [30, 35], 15: [35, 40], elite: [40, 60] };
const PROFILE: Record<string, [number, number, number]> = { general: [80, 0, 20], specific: [60, 0, 40], competitive: [40, 30, 30], taper: [50, 20, 30] };
const zoneOf = (intensity: Intensity) => (intensity === "SUAVE" || intensity === "A1" ? 0 : intensity === "A2" || intensity === "PROG" ? 1 : 2);
const raceKey = (race: SyntheticRace) => `${race.athleteId}|${race.distanceM}|${race.stroke}|${race.course}`;
const add = (record: Record<string, number>, key: string, value: number) => {
  record[key] = (record[key] ?? 0) + value;
};
const append = (record: Record<string, number[]>, key: string, value: number) => {
  (record[key] ??= []).push(value);
};

function weeklySamples(data: SyntheticDataset, athletes: Map<string, SyntheticAthlete>, s: RealismSamples) {
  const weeks = new Map<string, { athlete: SyntheticAthlete; day: number; n: number; m: number }>();
  for (const workout of data.workouts) {
    const day = dayOf(workout.date);
    const week = day - ((((day + 3) % 7) + 7) % 7);
    const meters = workoutMeters(workout);
    for (const id of workout.athleteIds) {
      const athlete = athletes.get(id);
      if (!athlete) continue;
      const key = `${id}|${week}`;
      const entry = weeks.get(key) ?? { athlete, day: week, n: 0, m: 0 };
      entry.n += 1;
      entry.m += meters;
      weeks.set(key, entry);
    }
  }
  for (const { athlete, day, n, m } of weeks.values()) {
    if (n < 2) continue;
    const age = Math.floor(ageOn(athlete, day));
    const bands: string[] = [];
    if ((AGE_BANDS as readonly number[]).includes(age)) bands.push(String(age));
    if (isElite(athlete) && age >= 16) bands.push("elite");
    for (const band of bands) {
      append(s.sessions, band, n);
      append(s.km, band, m / 1000);
    }
  }
}

function zoneSamples(data: SyntheticDataset, s: RealismSamples) {
  for (const workout of data.workouts) {
    // A generator that stores the phase as data wins; 4.0 only has it in the title ("Sintético <phase>").
    const phase = (workout as Workout & { phase?: string }).phase ?? /^Sintético (\w+)$/.exec(workout.title)?.[1];
    if (!phase || !PROFILE[phase]) continue;
    s.phases += 1;
    for (const block of workout.blocks) {
      for (const segment of block.segments) add(s.zoneMeters, `${phase}|${zoneOf(segment.intensity)}`, Math.max(1, block.rounds) * segment.reps * segment.distanceM);
    }
  }
}

function calendarSamples(data: SyntheticDataset, s: RealismSamples) {
  for (const meet of data.meets) {
    const month = monthOf(meet.date);
    if (meet.priority !== "A" || (month !== 3 && month !== 7)) continue;
    const races = data.races.filter((race) => race.date === meet.date);
    const lcm = races.length > 0 && races.every((race) => race.course === "lcm") ? 1 : 0;
    if (month === 3) {
      s.aMarch += 1;
      s.aMarchLcm += lcm;
    } else {
      s.aJuly += 1;
      s.aJulyLcm += lcm;
    }
  }
  for (const race of data.races) {
    if (![10, 11, 12, 1, 2].includes(monthOf(race.date))) continue;
    s.winterRaces += 1;
    if (race.course === "scm") s.winterScm += 1;
  }
  const days = [...new Set(data.workouts.map((workout) => dayOf(workout.date)))].sort((a, b) => a - b);
  if (days.length < 2) return;
  const gaps: [number, number][] = [];
  for (let i = 1; i < days.length; i += 1) if (days[i] - days[i - 1] - 1 >= 4) gaps.push([days[i - 1] + 1, days[i] - 1]);
  const first = days[0];
  const last = days[days.length - 1];
  const record = (list: number[], from: number, to: number) => {
    if (from <= first || to >= last) return;
    const gap = gaps.find(([start, end]) => start <= from && end >= to);
    if (gap) list.push(gap[1] - gap[0] + 1);
    else s.missingBreaks += 1;
  };
  for (let year = Number(isoOf(first).slice(0, 4)); year <= Number(isoOf(last).slice(0, 4)); year += 1) {
    record(s.christmas, dayOf(`${year}-12-24`), dayOf(`${year + 1}-01-01`));
    const sunday = dayOf(easterSunday(year));
    record(s.easter, sunday, sunday);
    const august = dayOf(`${year}-08-15`);
    record(s.summer, august, august);
  }
}

function raceSamples(data: SyntheticDataset, athletes: Map<string, SyntheticAthlete>, s: RealismSamples) {
  // R5: A race vs the median of the B races of the 8 weeks before (same athlete, event and pool).
  const bByKey = new Map<string, SyntheticRace[]>();
  for (const race of data.races) if (race.priority === "B") push(bByKey, raceKey(race), race);
  for (const race of data.races) {
    if (race.priority !== "A") continue;
    const day = dayOf(race.date);
    const earlier = (bByKey.get(raceKey(race)) ?? []).filter((b) => dayOf(b.date) < day && day - dayOf(b.date) <= 56).map((b) => b.timeS);
    const athlete = athletes.get(race.athleteId);
    if (!earlier.length || !athlete) continue;
    const gain = (median(earlier) / race.timeS - 1) * 100;
    if (ageOn(athlete, day) < 17) s.taperYoung.push(gain);
    else if (isElite(athlete)) s.taperElite.push(gain);
  }

  // R6: season-best LCM progression, labelled by sex and age on 1 January of the earlier season.
  const best = new Map<string, number>();
  for (const race of data.races) {
    if (race.course !== "lcm") continue;
    const key = `${race.athleteId}#${race.distanceM}#${race.stroke}#${seasonOf(race.date)}`;
    best.set(key, Math.min(best.get(key) ?? Infinity, race.timeS));
  }
  for (const [key, time] of best) {
    const [athleteId, distance, stroke, season] = key.split("#");
    const next = best.get(`${athleteId}#${distance}#${stroke}#${Number(season) + 1}`);
    const athlete = athletes.get(athleteId);
    if (next == null || !athlete) continue;
    const value = (time / next - 1) * 100;
    const age = Math.floor(ageOn(athlete, dayOf(`${Number(season) + 1}-01-01`)));
    append(s.progression, `${athlete.gender}|${age}`, value);
    if (age >= 19 && age < (athlete.gender === "F" ? 22 : 24) && isElite(athlete)) s.adults.push(value);
  }

  // R7: race-day noise (time ÷ the day's expected) and pooled residual SD of ln(time) around a linear trend
  // per athlete/event/pool/season (≥ 3 races).
  const groups = new Map<string, SyntheticRace[]>();
  for (const race of data.races) {
    const athlete = athletes.get(race.athleteId);
    if (!athlete) continue;
    if (isElite(athlete) && ageOn(athlete, dayOf(race.date)) >= 17) s.withinElite.push(race.timeS / race.expectedS - 1);
    push(groups, `${raceKey(race)}|${seasonOf(race.date)}`, race);
  }
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const athlete = athletes.get(list[0].athleteId)!;
    const kind = ageOn(athlete, dayOf(list[0].date)) < 17 ? "young" : isElite(athlete) ? "elite" : null;
    if (!kind) continue;
    const xs = list.map((race) => dayOf(race.date));
    const ys = list.map((race) => Math.log(race.timeS));
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    const slope = sxx ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx : 0;
    add(s.betweenSs, kind, ys.reduce((a, y, i) => a + (y - my - slope * (xs[i] - mx)) ** 2, 0));
    add(s.betweenDof, kind, list.length - 2);
  }

  // R10: 4.0 has no suit flag per race and applies the suit to every race (synthetic.ts, gearMult.suit).
  for (const race of data.races) {
    const athlete = athletes.get(race.athleteId);
    const suit = (race as SyntheticRace & { suit?: boolean }).suit ?? true;
    s.races += 1;
    if (!athlete || !suit) continue;
    const category = fpnCategory(Number(athlete.dateOfBirth.slice(0, 4)), athlete.gender, seasonOf(race.date) + 1);
    if (["cadetes_c", "cadetes_b", "cadetes_a", "infantis_b", "infantis_a"].includes(category)) s.suitEarly += 1;
  }
  for (const athlete of athletes.values()) s.suitEffect.push((1 - athlete.profile.gearMult.suit) * 100);
}

function timeSamples(data: SyntheticDataset, s: RealismSamples) {
  // Rep → distance: repNumber counts across a block's segments, round after round (synthetic.ts, repNumber).
  // Block ids repeat across workouts (b1, b2, …): key by workout and block.
  const distances = new Map<string, number[]>();
  for (const workout of data.workouts) {
    for (const block of workout.blocks) distances.set(`${workout.id}|${block.id}`, block.segments.flatMap((segment) => Array<number>(segment.reps).fill(segment.distanceM)));
  }
  const sets = new Map<string, { rep: number; s: number }[]>();
  const sessions = new Map<string, number>();
  for (const log of data.timeLogs) {
    sessions.set(`${log.workoutId}|${log.athleteId}`, (sessions.get(`${log.workoutId}|${log.athleteId}`) ?? 0) + 1);
    const truth = data.truth.get(log.id);
    if (!truth || truth.error) continue;
    s.biasSum += truth.loggedS - truth.expectedS;
    s.biasN += 1;
    const inner = distances.get(`${log.workoutId}|${log.blockId}`);
    const distance = inner?.length ? inner[(log.repNumber - 1) % inner.length] : 0;
    if (distance >= 200) {
      s.long += 1;
      if (log.cc % 10 === 0) s.longRounded += 1;
    }
    if (truth.setKey && !truth.cliff) push(sets, `${truth.setKey}|${distance}`, { rep: log.repNumber, s: truth.loggedS });
  }
  for (const list of sets.values()) {
    if (list.length < 4) continue;
    const times = list.sort((a, b) => a.rep - b.rep).slice(1).map((item) => item.s);
    s.setCvs.push((100 * sd(times)) / (times.reduce((a, b) => a + b, 0) / times.length));
  }
  for (const count of sessions.values()) s.perSession.push(count);
}

const emptySamples = (): RealismSamples => ({
  sessions: {}, km: {}, zoneMeters: {}, phases: 0, aMarch: 0, aMarchLcm: 0, aJuly: 0, aJulyLcm: 0, winterRaces: 0, winterScm: 0,
  christmas: [], easter: [], summer: [], missingBreaks: 0, taperYoung: [], taperElite: [], progression: {}, adults: [], withinElite: [],
  betweenSs: {}, betweenDof: {}, setCvs: [], biasSum: 0, biasN: 0, long: 0, longRounded: 0, perSession: [], suitEarly: 0, races: 0, suitEffect: [],
});

/** One pass over a dataset; the dataset can be dropped afterwards (seeds are merged with `mergeSamples`). */
export function realismSamples(data: SyntheticDataset): RealismSamples {
  const athletes = new Map(data.athletes.map((athlete) => [athlete.id, athlete]));
  const s = emptySamples();
  weeklySamples(data, athletes, s);
  zoneSamples(data, s);
  calendarSamples(data, s);
  raceSamples(data, athletes, s);
  timeSamples(data, s);
  return s;
}

const mergeValue = (a: unknown, b: unknown): unknown => {
  if (typeof a === "number" && typeof b === "number") return a + b;
  if (Array.isArray(a) && Array.isArray(b)) return a.concat(b);
  if (a && b && typeof a === "object" && typeof b === "object") {
    const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
    for (const [key, value] of Object.entries(b)) out[key] = key in out ? mergeValue(out[key], value) : value;
    return out;
  }
  return b ?? a;
};

export function mergeSamples(list: RealismSamples[]): RealismSamples {
  return list.reduce((acc, item) => mergeValue(acc, item) as RealismSamples, emptySamples());
}

/* ---------- checks ---------- */

function bandCheck(id: string, values: Record<string, number[]>, bounds: Record<string, [number, number]>, spread: boolean): RealismCheck {
  const parts: string[] = [];
  let pass = true;
  for (const [band, [lo, hi]] of Object.entries(bounds)) {
    const list = values[band] ?? [];
    const med = median(list);
    const p10 = quantile(list, 0.1);
    const p90 = quantile(list, 0.9);
    const ok = within(med, lo, hi) && (!spread || p90 > p10);
    pass &&= ok;
    parts.push(`${band}: ${fmt(med)} [${fmt(p10)}–${fmt(p90)}] n=${list.length}${ok ? "" : " ✗"}`);
  }
  return { id, pass, measured: parts.join("; ") };
}

function r3(s: RealismSamples): RealismCheck {
  if (!s.phases) return { id: "R3", pass: false, measured: "—", reason: "campo ausente (fase do treino)" };
  let pass = true;
  const parts = Object.entries(PROFILE).map(([phase, target]) => {
    const zones = [0, 1, 2].map((zone) => s.zoneMeters[`${phase}|${zone}`] ?? 0);
    const total = zones[0] + zones[1] + zones[2];
    if (!total) {
      pass = false;
      return `${phase}: sem dados ✗`;
    }
    const pct = zones.map((z) => (100 * z) / total);
    const ok = pct.every((value, i) => Math.abs(value - target[i]) <= 10);
    pass &&= ok;
    return `${phase}: ${pct.map((v) => v.toFixed(0)).join("/")}${ok ? "" : " ✗"}`;
  });
  return { id: "R3", pass, measured: parts.join("; ") };
}

function r4(s: RealismSamples): RealismCheck {
  const scmShare = s.winterRaces ? s.winterScm / s.winterRaces : NaN;
  const breaksOk =
    s.missingBreaks === 0 && s.christmas.length > 0 && s.easter.length > 0 &&
    s.christmas.every((d) => within(d, 7, 14)) && s.easter.every((d) => within(d, 5, 9)) && s.summer.every((d) => within(d, 21, 35));
  const pass = s.aMarch > 0 && s.aMarchLcm === s.aMarch && s.aJuly > 0 && s.aJulyLcm === s.aJuly && within(scmShare, 0.9, 1) && breaksOk;
  return {
    id: "R4",
    pass,
    measured: `A março em PL ${s.aMarchLcm}/${s.aMarch}; A julho em PL ${s.aJulyLcm}/${s.aJuly}; out–fev em PC ${fmt(100 * scmShare)} %; Natal ${s.christmas.join(",") || "—"} d; Páscoa ${s.easter.join(",") || "—"} d; verão ${s.summer.join(",") || "—"} d; pausas em falta ${s.missingBreaks}`,
  };
}

function r6(s: RealismSamples): RealismCheck {
  const med = (key: string) => median(s.progression[key] ?? []);
  const female = [11, 12, 13, 14].map((age) => med(`F|${age}`));
  const femaleOk = female.every((v) => within(v, 2, 13)) && female.every((v, i) => i === 0 || v <= female[i - 1]);
  const olderF = median(Object.entries(s.progression).filter(([key]) => key.startsWith("F|") && Number(key.slice(2)) >= 16).flatMap(([, list]) => list));
  const maleAges = Object.keys(s.progression).filter((key) => key.startsWith("M|")).map((key) => Number(key.slice(2))).filter((age) => age >= 14).sort((a, b) => a - b);
  const plateauAge = maleAges.find((age) => med(`M|${age}`) <= 1);
  const plateau = plateauAge == null ? NaN : plateauAge + 1;
  const adult = median(s.adults);
  return {
    id: "R6",
    pass: femaleOk && olderF <= 1.5 && within(plateau, 18.5, 20) && within(adult, 0.3, 1.2),
    measured: `F 11–14 ${female.map(fmt).join("/")} %; F ≥ 16 ${fmt(olderF)} %; M patamar ${Number.isFinite(plateau) ? plateau : "sem dados"} anos; adultos elite ${fmt(adult)} % (n=${s.adults.length})`,
  };
}

function r7(s: RealismSamples): RealismCheck {
  const between = (kind: string) => (s.betweenDof[kind] ? 100 * Math.sqrt(s.betweenSs[kind] / s.betweenDof[kind]) : NaN);
  const inside = s.withinElite.length > 1 ? 100 * sd(s.withinElite) : NaN;
  const elite = between("elite");
  const young = between("young");
  return {
    id: "R7",
    pass: within(inside, 0.5, 0.7) && within(elite, 0.7, 1.0) && young > elite,
    measured: `elite mesma competição ${fmt(inside)} %; elite entre competições ${fmt(elite)} %; jovens entre competições ${fmt(young)} %`,
  };
}

/** One check per target from merged samples (e.g. seeds 1–5, one dataset in memory at a time). */
export function realismReportFromSamples(s: RealismSamples): RealismCheck[] {
  const young = median(s.taperYoung);
  const elite = median(s.taperElite);
  const cv = median(s.setCvs);
  const bias = s.biasN ? s.biasSum / s.biasN : NaN;
  const rounded = s.long ? (100 * s.longRounded) / s.long : NaN;
  const density = median(s.perSession);
  const effect = median(s.suitEffect);
  return [
    bandCheck("R1", s.sessions, R1_BOUNDS, false),
    bandCheck("R2", s.km, R2_BOUNDS, true),
    r3(s),
    r4(s),
    { id: "R5", pass: within(young, -0.8, 2.6) && within(elite, 1.5, 3.0), measured: `jovens ${fmt(young)} % (n=${s.taperYoung.length}); elite ${fmt(elite)} % (n=${s.taperElite.length})` },
    r6(s),
    r7(s),
    { id: "R8", pass: within(cv, 1, 3), measured: `CV ${fmt(cv)} % (n=${s.setCvs.length} séries)` },
    { id: "R9", pass: within(bias, -0.3, 0) && rounded >= 30, measured: `viés ${fmt(bias)} s (n=${s.biasN}); ≥ 200 m múltiplos de 0,1 s ${fmt(rounded)} % (n=${s.long})` },
    { id: "R10", pass: s.suitEarly === 0 && within(effect, 1, 3), measured: `provas com fato antes de juvenis ${s.suitEarly}/${s.races}; efeito ${fmt(effect)} %` },
    { id: "R11", pass: within(density, 5, 15), measured: `${fmt(density)} reps/atleta-sessão (n=${s.perSession.length})` },
  ];
}

/** One check per target, pooled over the datasets (e.g. seeds 1–5). */
export function realismReport(datasets: SyntheticDataset[]): RealismCheck[] {
  return realismReportFromSamples(mergeSamples(datasets.map(realismSamples)));
}
