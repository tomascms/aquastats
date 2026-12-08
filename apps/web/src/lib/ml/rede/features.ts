import { isPlausibleRep, type TrainingRep } from "../../training-context";
import type { GymType, Intensity, RaceSession, SeasonPlan, WellnessEntry } from "../../types";
import { dayNumber, isPlanned, sessionKey, type TeamData } from "../backtest";
import { plannedRest, V3_R } from "../v3";
import type { BaseDay } from "./base";

/*
 * Features da camada da rede (spec §6.3), uma linha por rep, só com dados do clube. Formas cruas; em falta = NaN, nunca 0.
 * Causais: só dias anteriores ao da rep, exceto a estrutura planeada da sessão e da série (posição, descanso, km antes, turno,
 * 2.ª sessão) e o bem-estar do próprio dia (sono, recuperação, ginásio). Formas do contexto do v4, sem cortes.
 * - reserveDeficit: k·max(0, 1 − descanso/R) do pacote 1 do v3, k = posição na série (0 na 1.ª rep).
 * - grpPrev: média de log(timeS) − log(base.mean) do grupo de treino no último dia anterior em que o grupo tem resíduo.
 * - groupKm7: km médios por atleta dos grupos da sessão nos 7 dias anteriores (atletas com treino registado).
 * - groupHardFrac3: fração das sessões do grupo nos 3 dias anteriores com uma série acima de A2.
 * - Clube = a equipa inteira nos 28 dias anteriores; ativo = com treino registado na janela.
 */
export const REDE_FEATURE_VERSION = "1";

export const REDE_GENERAL = [
  "repInSet", "plannedRestS", "restOverPredicted", "reserveDeficit",
  "f_structural", "f_form", "f_returnDeficit", "f_day", "f_session", "f_set",
  "loadBeforeKm", "weeklyKm", "consecutiveDays", "groupKm7", "groupHardFrac3",
  "afternoon", "secondSession", "gymBefore", "gymAfter", "gymType", "gymYesterday",
  "daysSinceLastRep", "ageYears", "sex", "seasonPhase", "daysToNextCompetition", "daysSinceLastRace",
  "grpPrev", "clubWeeklyKmPerAthlete28", "clubSessionsPerWeek28", "clubActiveAthletes",
] as const;
export const REDE_HEALTH = ["sleepDelta", "sleepPrevDelta", "recoveryDelta"] as const;
export const REDE_COLUMNS = [...REDE_GENERAL, ...REDE_HEALTH] as const;
export const REDE_CATEGORICAL = ["gymType", "sex", "seasonPhase"] as const;

const GYM_CODE: Record<GymType, number> = { strength: 0, mobility: 1, explosive: 2 };
/** gymType of a day with a wellness entry and no gym logged. */
export const NO_GYM = 3;
const SEX_CODE: Record<string, number> = { F: 0, M: 1 };
const PHASE_CODE: Record<string, number> = { general: 0, specific: 1, competitive: 2, taper: 3, transition: 4 };

const BELOW_A3: ReadonlySet<Intensity> = new Set<Intensity>(["SUAVE", "A1", "A2"]);
const WELLNESS_DAYS = 28;
const CLUB_DAYS = 28;

export type RedeInput = { team: TeamData; plans: SeasonPlan[]; races: RaceSession[]; base: Map<string, BaseDay> };
export type RedeFeatureRow = { general: Float32Array; health: Float32Array };

/** `general` seguido de `health`, pela ordem de `REDE_COLUMNS` (o `x` das árvores). */
export function redeVector(row: RedeFeatureRow): Float32Array {
  const x = new Float32Array(REDE_COLUMNS.length);
  x.set(row.general);
  x.set(row.health, REDE_GENERAL.length);
  return x;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Primeiro índice de `sorted` com valor ≥ `value`. */
function lowerBound(sorted: number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const lastBefore = (sorted: number[], value: number) => sorted[lowerBound(sorted, value) - 1] ?? Number.NaN;
const sortedDays = (days: Iterable<number>) => [...new Set(days)].sort((a, b) => a - b);

function memo<A extends unknown[], V>(fn: (...args: A) => V): (...args: A) => V {
  const cache = new Map<string, V>();
  return (...args) => {
    const key = JSON.stringify(args);
    if (!cache.has(key)) cache.set(key, fn(...args));
    return cache.get(key)!;
  };
}

/** Valor do dia menos a mediana do próprio nos 28 dias anteriores (NaN sem valor no dia ou sem passado). */
function deltaVsMedian(byDay: Map<number, WellnessEntry>, day: number, pick: (entry: WellnessEntry) => number | null | undefined): number {
  const today = byDay.has(day) ? pick(byDay.get(day)!) : null;
  if (today == null) return Number.NaN;
  const past: number[] = [];
  for (let t = day - WELLNESS_DAYS; t < day; t += 1) {
    const value = byDay.has(t) ? pick(byDay.get(t)!) : null;
    if (value != null) past.push(value);
  }
  return past.length ? today - median(past) : Number.NaN;
}

export function redeFeatures(input: RedeInput, want: (row: TrainingRep) => boolean): Map<string, RedeFeatureRow> {
  const { team, plans, races, base } = input;
  const groupOf = (id: string) => team.athletes.get(id)?.group ?? "";
  const metersOf = new Map([...team.load].map(([id, days]) => [id, new Map([...days].map(([date, load]) => [dayNumber(date), load.meters]))]));

  // Por grupo e dia: sessões (forte = alguma série acima de A2) e resíduos da base. Por dia: sessões do clube.
  const hard = new Map<string, Map<number, Map<string, boolean>>>();
  const residuals = new Map<string, Map<number, number[]>>();
  const clubSessions = new Map<number, Set<string>>();
  const sessionGroups = new Map<string, { day: number; groups: Set<string> }>();
  for (const [id, rows] of team.rows) {
    const group = groupOf(id);
    for (const row of rows) {
      const day = dayNumber(row.date);
      const key = sessionKey(row);
      const byDay = hard.get(group) ?? new Map<number, Map<string, boolean>>();
      hard.set(group, byDay);
      const sessions = byDay.get(day) ?? new Map<string, boolean>();
      byDay.set(day, sessions);
      sessions.set(key, (sessions.get(key) ?? false) || !BELOW_A3.has(row.intensity));
      clubSessions.set(day, (clubSessions.get(day) ?? new Set<string>()).add(key));
      const session = sessionGroups.get(key) ?? { day, groups: new Set<string>() };
      session.groups.add(group);
      sessionGroups.set(key, session);
      const b = base.get(row.log.id);
      if (!b || isPlanned(row) || row.log.skipped || !isPlausibleRep(row)) continue;
      const y = Math.log(row.timeS) - Math.log(b.mean);
      if (!Number.isFinite(y)) continue;
      const days = residuals.get(group) ?? new Map<number, number[]>();
      residuals.set(group, days);
      if (days.has(day)) days.get(day)!.push(y);
      else days.set(day, [y]);
    }
  }
  const residualDays = new Map([...residuals].map(([group, days]) => [group, sortedDays(days.keys())]));

  const grpPrev = memo((group: string, day: number) => {
    const prev = lastBefore(residualDays.get(group) ?? [], day);
    const values = residuals.get(group)?.get(prev);
    return values ? values.reduce((sum, v) => sum + v, 0) / values.length : Number.NaN;
  });

  const groupHardFrac3 = memo((group: string, day: number) => {
    let sessions = 0;
    let strong = 0;
    for (let t = day - 3; t < day; t += 1) {
      for (const isStrong of hard.get(group)?.get(t)?.values() ?? []) {
        sessions += 1;
        if (isStrong) strong += 1;
      }
    }
    return sessions ? strong / sessions : Number.NaN;
  });

  const members = new Map<string, string[]>();
  for (const id of new Set([...team.athletes.keys(), ...team.rows.keys()])) members.set(groupOf(id), [...(members.get(groupOf(id)) ?? []), id]);
  const groupKm7 = memo((key: string) => {
    const { day, groups } = sessionGroups.get(key)!;
    let sum = 0;
    let n = 0;
    for (const group of groups) {
      for (const id of members.get(group) ?? []) {
        let km = 0;
        let active = false;
        for (let t = day - 7; t < day; t += 1) {
          const meters = metersOf.get(id)?.get(t);
          if (meters == null) continue;
          km += meters / 1000;
          active = true;
        }
        if (active) {
          sum += km;
          n += 1;
        }
      }
    }
    return n ? sum / n : Number.NaN;
  });

  const club = memo((day: number) => {
    let km = 0;
    let active = 0;
    for (const days of metersOf.values()) {
      let trained = false;
      for (let t = day - CLUB_DAYS; t < day; t += 1) {
        const meters = days.get(t);
        if (meters == null) continue;
        km += meters / 1000;
        trained = true;
      }
      if (trained) active += 1;
    }
    let sessions = 0;
    for (let t = day - CLUB_DAYS; t < day; t += 1) sessions += clubSessions.get(t)?.size ?? 0;
    const weeks = CLUB_DAYS / 7;
    return active ? { km: km / active / weeks, sessions: sessions / weeks, active } : { km: Number.NaN, sessions: Number.NaN, active: Number.NaN };
  });

  const phase = memo((date: string) => {
    for (const plan of plans) {
      if (date < plan.start || date > plan.end) continue;
      const macro = plan.macros.find((m) => m.start <= date && date <= m.end);
      if (macro) return PHASE_CODE[macro.type] ?? Number.NaN;
    }
    return Number.NaN;
  });
  const competitions = sortedDays(plans.flatMap((plan) => plan.competitions.map((event) => dayNumber(event.date))));
  const raceDays = new Map<string, number[]>();
  for (const race of races) raceDays.set(race.athleteId, [...(raceDays.get(race.athleteId) ?? []), dayNumber(race.date.slice(0, 10))]);
  for (const [id, days] of raceDays) raceDays.set(id, sortedDays(days));

  const out = new Map<string, RedeFeatureRow>();
  for (const [id, rows] of team.rows) {
    const wanted = rows.filter(want);
    if (!wanted.length) continue;
    const info = team.athletes.get(id);
    const group = groupOf(id);

    // Uma rep planeada (tempo NaN) envenenaria a média de `plannedRest` dos dias seguintes: as registadas vão sem elas e
    // cada dia planeado vai com as registadas (só as de dias anteriores contam para a média).
    const logged = rows.filter((row) => !isPlanned(row));
    const rest = plannedRest(logged);
    for (const date of new Set(rows.filter(isPlanned).map((row) => row.date))) {
      for (const [repId, value] of plannedRest([...logged.filter((row) => row.date < date), ...rows.filter((row) => isPlanned(row) && row.date === date)])) rest.set(repId, value);
    }

    const wellness = new Map<number, WellnessEntry>();
    for (const entry of info?.wellness ?? []) if (!wellness.has(dayNumber(entry.date))) wellness.set(dayNumber(entry.date), entry);
    const trained = new Set<number>(metersOf.get(id)?.keys() ?? []);
    for (const row of logged) trained.add(dayNumber(row.date));
    const streak = new Map<number, number>();
    for (const day of sortedDays(trained)) streak.set(day, (streak.get(day - 1) ?? 0) + 1);
    const repDays = sortedDays(logged.map((row) => dayNumber(row.date)));
    const ownRaces = raceDays.get(id) ?? [];
    const birth = info?.dateOfBirth ? dayNumber(info.dateOfBirth.slice(0, 10)) : Number.NaN;

    for (const row of wanted) {
      const day = dayNumber(row.date);
      const b = base.get(row.log.id);
      const r = rest.get(row.log.id) ?? Number.NaN;
      const position = Math.max(0, row.repInSegment - 1);
      const today = wellness.get(day);
      const yesterday = wellness.get(day - 1);
      const gymWhen = (when: "before" | "after") => (!today ? Number.NaN : !today.gym ? 0 : today.gymWhen ? (today.gymWhen === when ? 1 : 0) : Number.NaN);
      const nextCompetition = competitions[lowerBound(competitions, day)] ?? Number.NaN;
      const { km, sessions, active } = club(day);
      const f: Record<(typeof REDE_GENERAL)[number], number> = {
        repInSet: position,
        plannedRestS: r,
        restOverPredicted: b ? r / b.mean : Number.NaN,
        reserveDeficit: position * Math.max(0, 1 - r / V3_R),
        f_structural: b?.terms.structural ?? Number.NaN,
        f_form: b?.terms.form ?? Number.NaN,
        f_returnDeficit: b?.terms.returnDeficit ?? Number.NaN,
        f_day: b?.terms.day ?? Number.NaN,
        f_session: b?.terms.session ?? Number.NaN,
        f_set: b?.terms.set ?? Number.NaN,
        loadBeforeKm: row.loadBeforeM / 1000,
        weeklyKm: row.weeklyLoadM / 1000,
        consecutiveDays: streak.get(day - 1) ?? 0,
        groupKm7: groupKm7(sessionKey(row)),
        groupHardFrac3: groupHardFrac3(group, day),
        afternoon: row.shift === "afternoon" ? 1 : 0,
        secondSession: row.trainedEarlierToday ? 1 : 0,
        gymBefore: gymWhen("before"),
        gymAfter: gymWhen("after"),
        gymType: !today ? Number.NaN : today.gym ? (GYM_CODE[today.gym] ?? Number.NaN) : NO_GYM,
        gymYesterday: !yesterday ? Number.NaN : yesterday.gym ? 1 : 0,
        daysSinceLastRep: day - lastBefore(repDays, day),
        ageYears: (day - birth) / 365.25,
        sex: SEX_CODE[info?.gender ?? ""] ?? Number.NaN,
        seasonPhase: phase(row.date),
        daysToNextCompetition: nextCompetition - day,
        daysSinceLastRace: day - lastBefore(ownRaces, day),
        grpPrev: grpPrev(group, day),
        clubWeeklyKmPerAthlete28: km,
        clubSessionsPerWeek28: sessions,
        clubActiveAthletes: active,
      };
      out.set(row.log.id, {
        general: Float32Array.from(REDE_GENERAL, (name) => f[name]),
        health: Float32Array.of(
          deltaVsMedian(wellness, day, (e) => e.sleepHours),
          deltaVsMedian(wellness, day - 1, (e) => e.sleepHours),
          deltaVsMedian(wellness, day, (e) => e.recovery),
        ),
      });
    }
  }
  return out;
}
