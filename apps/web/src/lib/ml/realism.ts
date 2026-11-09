/**
 * Realism battery R1–R11 for the synthetic generator: targets fixed from published sources BEFORE tuning
 * (docs/ml/datasheet-gerador.md §8, docs/auditoria/ml-dados-mlops.md §2) and the statistics that check them.
 * Pure: no I/O. An "assumption" is a target with no source that supports it; it stays declared as such.
 */
import { workoutMeters } from "../rankings";
import type { Intensity } from "../types";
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

type Ctx = { data: SyntheticDataset[]; athletes: Map<string, SyntheticAthlete>; races: SyntheticRace[] };

/* ---------- R1, R2: sessions and km per week ---------- */

const AGE_BANDS = [11, 12, 13, 14, 15] as const;
const R1_BOUNDS: Record<string, [number, number]> = { 11: [5, 6], 12: [5, 6], 13: [6, 7], 14: [7, 8], 15: [7, 8], elite: [8, 15] };
const R2_BOUNDS: Record<string, [number, number]> = { 11: [20, 25], 12: [20, 25], 13: [25, 30], 14: [30, 35], 15: [35, 40], elite: [40, 60] };

function weeklyLoad(ctx: Ctx) {
  const sessions = new Map<string, number[]>();
  const km = new Map<string, number[]>();
  for (const data of ctx.data) {
    const weeks = new Map<string, { athlete: SyntheticAthlete; day: number; n: number; m: number }>();
    for (const workout of data.workouts) {
      const day = dayOf(workout.date);
      const week = day - ((((day + 3) % 7) + 7) % 7);
      const meters = workoutMeters(workout);
      for (const id of workout.athleteIds) {
        const athlete = ctx.athletes.get(id);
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
        push(sessions, band, n);
        push(km, band, m / 1000);
      }
    }
  }
  return { sessions, km };
}

function bandCheck(id: string, values: Map<string, number[]>, bounds: Record<string, [number, number]>, spread: boolean): RealismCheck {
  const parts: string[] = [];
  let pass = true;
  for (const [band, [lo, hi]] of Object.entries(bounds)) {
    const list = values.get(band) ?? [];
    const med = median(list);
    const p10 = quantile(list, 0.1);
    const p90 = quantile(list, 0.9);
    const ok = within(med, lo, hi) && (!spread || p90 > p10);
    pass &&= ok;
    parts.push(`${band}: ${fmt(med)} [${fmt(p10)}–${fmt(p90)}] n=${list.length}${ok ? "" : " ✗"}`);
  }
  return { id, pass, measured: parts.join("; ") };
}

/* ---------- R3: zones by phase ---------- */

const PROFILE: Record<string, [number, number, number]> = { general: [80, 0, 20], specific: [60, 0, 40], competitive: [40, 30, 30], taper: [50, 20, 30] };
const zoneOf = (intensity: Intensity) => (intensity === "SUAVE" || intensity === "A1" ? 0 : intensity === "A2" || intensity === "PROG" ? 1 : 2);

function r3(ctx: Ctx): RealismCheck {
  const meters = new Map<string, [number, number, number]>();
  for (const data of ctx.data) {
    for (const workout of data.workouts) {
      const phase = /^Sintético (\w+)$/.exec(workout.title)?.[1];
      if (!phase || !PROFILE[phase]) continue;
      const zones = meters.get(phase) ?? [0, 0, 0];
      for (const block of workout.blocks) {
        for (const segment of block.segments) zones[zoneOf(segment.intensity)] += Math.max(1, block.rounds) * segment.reps * segment.distanceM;
      }
      meters.set(phase, zones);
    }
  }
  if (!meters.size) return { id: "R3", pass: false, measured: "—", reason: "campo ausente (fase do treino)" };
  let pass = true;
  const parts = Object.entries(PROFILE).map(([phase, target]) => {
    const zones = meters.get(phase);
    if (!zones) {
      pass = false;
      return `${phase}: sem dados ✗`;
    }
    const total = zones[0] + zones[1] + zones[2];
    const pct = zones.map((z) => (100 * z) / total);
    const ok = pct.every((value, i) => Math.abs(value - target[i]) <= 10);
    pass &&= ok;
    return `${phase}: ${pct.map((v) => v.toFixed(0)).join("/")}${ok ? "" : " ✗"}`;
  });
  return { id: "R3", pass, measured: parts.join("; ") };
}

/* ---------- R4: calendar ---------- */

function r4(ctx: Ctx): RealismCheck {
  const parts: string[] = [];
  let pass = true;
  const aMeets = ctx.data.flatMap((data) => data.meets.filter((meet) => meet.priority === "A").map((meet) => meet.date));
  for (const [month, name] of [[3, "março"], [7, "julho"]] as const) {
    const dates = new Set(aMeets.filter((date) => monthOf(date) === month));
    const lcm = [...dates].filter((date) => {
      const races = ctx.races.filter((race) => race.date === date);
      return races.length > 0 && races.every((race) => race.course === "lcm");
    }).length;
    const ok = dates.size > 0 && lcm === dates.size;
    pass &&= ok;
    parts.push(`A ${name} em PL ${lcm}/${dates.size}`);
  }
  const winter = ctx.races.filter((race) => [10, 11, 12, 1, 2].includes(monthOf(race.date)));
  const scmShare = winter.length ? winter.filter((race) => race.course === "scm").length / winter.length : NaN;
  pass &&= within(scmShare, 0.9, 1);
  parts.push(`out–fev em PC ${fmt(100 * scmShare)} %`);

  const christmas: number[] = [];
  const easter: number[] = [];
  const summer: number[] = [];
  let missing = 0;
  for (const data of ctx.data) {
    const days = [...new Set(data.workouts.map((workout) => dayOf(workout.date)))].sort((a, b) => a - b);
    if (days.length < 2) continue;
    const gaps: [number, number][] = [];
    for (let i = 1; i < days.length; i += 1) if (days[i] - days[i - 1] - 1 >= 4) gaps.push([days[i - 1] + 1, days[i] - 1]);
    const gapAround = (from: number, to: number) => gaps.find(([start, end]) => start <= from && end >= to);
    const first = days[0];
    const last = days[days.length - 1];
    for (let year = Number(isoOf(first).slice(0, 4)); year <= Number(isoOf(last).slice(0, 4)); year += 1) {
      const xmas = [dayOf(`${year}-12-24`), dayOf(`${year + 1}-01-01`)];
      if (xmas[0] > first && xmas[1] < last) {
        const gap = gapAround(xmas[0], xmas[1]);
        if (gap) christmas.push(gap[1] - gap[0] + 1);
        else missing += 1;
      }
      const sunday = dayOf(easterSunday(year));
      if (sunday > first && sunday < last) {
        const gap = gapAround(sunday, sunday);
        if (gap) easter.push(gap[1] - gap[0] + 1);
        else missing += 1;
      }
      const august = dayOf(`${year}-08-15`);
      if (august > first && august < last) {
        const gap = gapAround(august, august);
        if (gap) summer.push(gap[1] - gap[0] + 1);
        else missing += 1;
      }
    }
  }
  const breaksOk = missing === 0 && christmas.every((d) => within(d, 7, 14)) && easter.every((d) => within(d, 5, 9)) && summer.every((d) => within(d, 21, 35));
  pass &&= breaksOk && christmas.length > 0 && easter.length > 0;
  parts.push(`Natal ${christmas.join(",") || "—"} d; Páscoa ${easter.join(",") || "—"} d; verão ${summer.join(",") || "—"} d; pausas em falta ${missing}`);
  return { id: "R4", pass, measured: parts.join("; ") };
}

/* ---------- R5: taper ---------- */

const raceKey = (race: SyntheticRace) => `${race.athleteId}|${race.distanceM}|${race.stroke}|${race.course}`;

function r5(ctx: Ctx): RealismCheck {
  const byKey = new Map<string, SyntheticRace[]>();
  for (const race of ctx.races) if (race.priority === "B") push(byKey, raceKey(race), race);
  const young: number[] = [];
  const elite: number[] = [];
  for (const race of ctx.races) {
    if (race.priority !== "A") continue;
    const day = dayOf(race.date);
    const earlier = (byKey.get(raceKey(race)) ?? []).filter((b) => dayOf(b.date) < day && day - dayOf(b.date) <= 56).map((b) => b.timeS);
    const athlete = ctx.athletes.get(race.athleteId);
    if (!earlier.length || !athlete) continue;
    const gain = (median(earlier) / race.timeS - 1) * 100;
    const age = ageOn(athlete, day);
    if (age < 17) young.push(gain);
    else if (isElite(athlete)) elite.push(gain);
  }
  const y = median(young);
  const e = median(elite);
  return {
    id: "R5",
    pass: within(y, -0.8, 2.6) && within(e, 1.5, 3.0),
    measured: `jovens ${fmt(y)} % (n=${young.length}); elite ${fmt(e)} % (n=${elite.length})`,
  };
}

/* ---------- R6: annual progression ---------- */

function r6(ctx: Ctx): RealismCheck {
  const best = new Map<string, number>();
  for (const race of ctx.races) {
    if (race.course !== "lcm") continue;
    const key = `${race.athleteId}#${race.distanceM}#${race.stroke}#${seasonOf(race.date)}`;
    best.set(key, Math.min(best.get(key) ?? Infinity, race.timeS));
  }
  const progression = new Map<string, number[]>();
  const adults: number[] = [];
  for (const [key, time] of best) {
    const [athleteId, distance, stroke, season] = key.split("#");
    const next = best.get(`${athleteId}#${distance}#${stroke}#${Number(season) + 1}`);
    const athlete = ctx.athletes.get(athleteId);
    if (next == null || !athlete) continue;
    const value = (time / next - 1) * 100;
    const age = Math.floor(ageOn(athlete, dayOf(`${Number(season) + 1}-01-01`)));
    push(progression, `${athlete.gender}|${age}`, value);
    if (age >= 19 && age < (athlete.gender === "F" ? 22 : 24) && isElite(athlete)) adults.push(value);
  }
  const med = (sex: string, age: number) => median(progression.get(`${sex}|${age}`) ?? []);
  const female = [11, 12, 13, 14].map((age) => med("F", age));
  const femaleOk = female.every((v) => within(v, 2, 13)) && female.every((v, i) => i === 0 || v <= female[i - 1]);
  const olderF = median([...progression].filter(([key]) => key.startsWith("F|") && Number(key.slice(2)) >= 16).flatMap(([, list]) => list));
  const maleAges = [...progression.keys()].filter((key) => key.startsWith("M|")).map((key) => Number(key.slice(2))).filter((age) => age >= 14).sort((a, b) => a - b);
  const plateauAge = maleAges.find((age) => med("M", age) <= 1);
  const plateau = plateauAge == null ? NaN : plateauAge + 1;
  const adult = median(adults);
  return {
    id: "R6",
    pass: femaleOk && olderF <= 1.5 && within(plateau, 18.5, 20) && within(adult, 0.3, 1.2),
    measured: `F 11–14 ${female.map(fmt).join("/")} %; F ≥ 16 ${fmt(olderF)} %; M patamar ${Number.isFinite(plateau) ? plateau : "sem dados"} anos; adultos elite ${fmt(adult)} % (n=${adults.length})`,
  };
}

/* ---------- R7: race variability ---------- */

function r7(ctx: Ctx): RealismCheck {
  const withinElite: number[] = [];
  const groups = new Map<string, SyntheticRace[]>();
  for (const race of ctx.races) {
    const athlete = ctx.athletes.get(race.athleteId);
    if (!athlete) continue;
    if (isElite(athlete) && ageOn(athlete, dayOf(race.date)) >= 17) withinElite.push(race.timeS / race.expectedS - 1);
    push(groups, `${raceKey(race)}|${seasonOf(race.date)}`, race);
  }
  // Pooled residual SD of ln(time) around a linear trend per athlete/event/pool/season (≥ 3 races).
  const pooled = { young: [0, 0], elite: [0, 0] };
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const athlete = ctx.athletes.get(list[0].athleteId)!;
    const age = ageOn(athlete, dayOf(list[0].date));
    const kind = age < 17 ? "young" : isElite(athlete) ? "elite" : null;
    if (!kind) continue;
    const xs = list.map((race) => dayOf(race.date));
    const ys = list.map((race) => Math.log(race.timeS));
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    const slope = sxx ? xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx : 0;
    pooled[kind][0] += ys.reduce((a, y, i) => a + (y - my - slope * (xs[i] - mx)) ** 2, 0);
    pooled[kind][1] += list.length - 2;
  }
  const between = (kind: "young" | "elite") => (pooled[kind][1] ? 100 * Math.sqrt(pooled[kind][0] / pooled[kind][1]) : NaN);
  const inside = withinElite.length > 1 ? 100 * sd(withinElite) : NaN;
  const elite = between("elite");
  const young = between("young");
  return {
    id: "R7",
    pass: within(inside, 0.5, 0.7) && within(elite, 0.7, 1.0) && young > elite,
    measured: `elite mesma competição ${fmt(inside)} %; elite entre competições ${fmt(elite)} %; jovens entre competições ${fmt(young)} %`,
  };
}

/* ---------- R8, R9, R11: training times ---------- */

function trainingTimes(ctx: Ctx): RealismCheck[] {
  const setCvs: number[] = [];
  let biasSum = 0;
  let biasN = 0;
  let long = 0;
  let longRounded = 0;
  const perSession: number[] = [];
  for (const data of ctx.data) {
    const distances = new Map<string, number[]>();
    for (const workout of data.workouts) {
      for (const block of workout.blocks) distances.set(block.id, block.segments.flatMap((segment) => Array<number>(segment.reps).fill(segment.distanceM)));
    }
    const sets = new Map<string, { rep: number; s: number }[]>();
    const sessions = new Map<string, number>();
    for (const log of data.timeLogs) {
      sessions.set(`${log.workoutId}|${log.athleteId}`, (sessions.get(`${log.workoutId}|${log.athleteId}`) ?? 0) + 1);
      const truth = data.truth.get(log.id);
      if (!truth || truth.error) continue;
      biasSum += truth.loggedS - truth.expectedS;
      biasN += 1;
      const inner = distances.get(log.blockId);
      const distance = inner?.length ? inner[(log.repNumber - 1) % inner.length] : 0;
      if (distance >= 200) {
        long += 1;
        if (log.cc % 10 === 0) longRounded += 1;
      }
      if (truth.setKey && !truth.cliff) push(sets, `${truth.setKey}|${distance}`, { rep: log.repNumber, s: truth.loggedS });
    }
    for (const list of sets.values()) {
      if (list.length < 4) continue;
      const times = list.sort((a, b) => a.rep - b.rep).slice(1).map((item) => item.s);
      setCvs.push((100 * sd(times)) / (times.reduce((a, b) => a + b, 0) / times.length));
    }
    perSession.push(...sessions.values());
  }
  const cv = median(setCvs);
  const bias = biasN ? biasSum / biasN : NaN;
  const rounded = long ? (100 * longRounded) / long : NaN;
  const density = median(perSession);
  return [
    { id: "R8", pass: within(cv, 1, 3), measured: `CV ${fmt(cv)} % (n=${setCvs.length} séries)` },
    { id: "R9", pass: within(bias, -0.3, 0) && rounded >= 30, measured: `viés ${fmt(bias)} s (n=${biasN}); ≥ 200 m múltiplos de 0,1 s ${fmt(rounded)} % (n=${long})` },
    { id: "R11", pass: within(density, 5, 15), measured: `${fmt(density)} reps/atleta-sessão (n=${perSession.length})` },
  ];
}

/* ---------- R10: racing suit ---------- */

function r10(ctx: Ctx): RealismCheck {
  // 4.0 has no suit flag per race: it applies the suit to every race (synthetic.ts, gearMult.suit).
  let early = 0;
  for (const race of ctx.races) {
    const athlete = ctx.athletes.get(race.athleteId);
    const suit = (race as SyntheticRace & { suit?: boolean }).suit ?? true;
    if (!athlete || !suit) continue;
    const category = fpnCategory(Number(athlete.dateOfBirth.slice(0, 4)), athlete.gender, seasonOf(race.date) + 1);
    if (["cadetes_c", "cadetes_b", "cadetes_a", "infantis_b", "infantis_a"].includes(category)) early += 1;
  }
  const effect = median([...ctx.athletes.values()].map((athlete) => (1 - athlete.profile.gearMult.suit) * 100));
  return { id: "R10", pass: early === 0 && within(effect, 1, 3), measured: `provas com fato antes de juvenis ${early}/${ctx.races.length}; efeito ${fmt(effect)} %` };
}

/** One check per target, pooled over the datasets (e.g. seeds 1–5). */
export function realismReport(datasets: SyntheticDataset[]): RealismCheck[] {
  const athletes = new Map<string, SyntheticAthlete>();
  for (const data of datasets) for (const athlete of data.athletes) athletes.set(`${data.seed}|${athlete.id}`, athlete);
  // Ids repeat across seeds: key everything by seed.
  const scoped = datasets.map((data) => ({
    ...data,
    athletes: data.athletes.map((athlete) => ({ ...athlete, id: `${data.seed}|${athlete.id}` })),
    workouts: data.workouts.map((workout) => ({ ...workout, athleteIds: workout.athleteIds.map((id) => `${data.seed}|${id}`) })),
    races: data.races.map((race) => ({ ...race, athleteId: `${data.seed}|${race.athleteId}` })),
  }));
  const ctx: Ctx = { data: scoped, athletes, races: scoped.flatMap((data) => data.races) };
  const { sessions, km } = weeklyLoad(ctx);
  const [c8, c9, c11] = trainingTimes(ctx);
  return [
    bandCheck("R1", sessions, R1_BOUNDS, false),
    bandCheck("R2", km, R2_BOUNDS, true),
    r3(ctx),
    r4(ctx),
    r5(ctx),
    r6(ctx),
    r7(ctx),
    c8,
    c9,
    r10(ctx),
    c11,
  ];
}
