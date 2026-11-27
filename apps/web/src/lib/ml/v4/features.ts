import type { Intensity, WellnessEntry } from "../../types";
import { dayNumber, isPlanned, sessionKey, type TeamData } from "../backtest";
import { plannedRest, V3_R } from "../v3";

/*
 * Contexto x do v4 (spec §7.2), uma linha por rep, só com o passado. Campos em falta valem 0.
 * - reserveDeficit: o défice do pacote 1 do v3, k·max(0, 1 − descanso/R), com o descanso planeado (`plannedRest`) e
 *   k = posição na série − 1. No v3 k é `repNumber − 1`, mas o v3 centra na série e o desvio constante anula-se; aqui não
 *   há centragem, por isso k é a posição dentro da série (o mesmo k a menos dessa constante).
 * - groupPrevIntensity: fração das sessões do grupo de treino nos 3 dias anteriores que têm uma série ≥ limiar (A3).
 * - consecutiveDays: dias seguidos de treino antes do dia da rep (treino registado ou reps), até 7.
 * - sleepBelow: sono do dia < mediana do próprio atleta nos 28 dias anteriores − 1 h.
 * - returnFromBreak: ≥ 7 dias seguidos sem reps antes do dia da rep.
 */
export const CONTEXT_COLUMNS = [
  "reserveDeficit",
  "repInSet",
  "loadBeforeKm",
  "weeklyKm",
  "consecutiveDays",
  "groupPrevIntensity",
  "secondSession",
  "gymBefore",
  "gymAfter",
  "sleepBelow",
  "afternoon",
  "returnFromBreak",
] as const;
export const P = CONTEXT_COLUMNS.length;

const BELOW_THRESHOLD: ReadonlySet<Intensity> = new Set<Intensity>(["SUAVE", "A1", "A2"]);
const STREAK_CAP = 7;
const BREAK_DAYS = 7;
const SLEEP_DAYS = 28;

const finite = (value: number) => (Number.isFinite(value) ? value : 0);
const groupOf = (team: TeamData, id: string) => team.athletes.get(id)?.group ?? "";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** O contexto de todas as reps, linha a linha pela ordem de `team.rows` (atleta a atleta, pela ordem nadada). */
export function contextMatrix(team: TeamData): Float64Array {
  // Sessões de cada grupo de treino por dia: forte = alguma série ≥ limiar.
  const strong = new Map<string, Map<number, Map<string, boolean>>>();
  let total = 0;
  for (const [id, rows] of team.rows) {
    total += rows.length;
    const byDay = strong.get(groupOf(team, id)) ?? new Map<number, Map<string, boolean>>();
    strong.set(groupOf(team, id), byDay);
    for (const row of rows) {
      const day = dayNumber(row.date);
      const sessions = byDay.get(day) ?? new Map<string, boolean>();
      byDay.set(day, sessions);
      sessions.set(sessionKey(row), (sessions.get(sessionKey(row)) ?? false) || !BELOW_THRESHOLD.has(row.intensity));
    }
  }

  const out = new Float64Array(total * P);
  let i = 0;
  for (const [id, rows] of team.rows) {
    const byDay = strong.get(groupOf(team, id))!;
    // Uma rep planeada (tempo NaN) envenenaria a média de `plannedRest` dos dias seguintes: as registadas vão sem elas e
    // cada dia planeado vai com as registadas (só as de dias anteriores contam para a média).
    const logged = rows.filter((row) => !isPlanned(row));
    const rest = plannedRest(logged);
    for (const date of new Set(rows.filter(isPlanned).map((row) => row.date))) {
      for (const [id, value] of plannedRest([...logged.filter((row) => row.date < date), ...rows.filter((row) => isPlanned(row) && row.date === date)])) rest.set(id, value);
    }
    const wellness = new Map<number, WellnessEntry>();
    for (const entry of team.athletes.get(id)?.wellness ?? []) if (!wellness.has(dayNumber(entry.date))) wellness.set(dayNumber(entry.date), entry);
    const trained = new Set<number>([...(team.load.get(id)?.keys() ?? [])].map(dayNumber));
    for (const row of rows) if (!isPlanned(row)) trained.add(dayNumber(row.date));
    const streak = new Map<number, number>();
    for (const day of [...trained].sort((a, b) => a - b)) streak.set(day, (streak.get(day - 1) ?? 0) + 1);

    let currentDay = Number.NaN;
    let currentHasReps = false;
    let lastRepDay = Number.NaN;
    const dayRow = new Float64Array(P);
    for (const row of rows) {
      const day = dayNumber(row.date);
      if (day !== currentDay) {
        if (currentHasReps) lastRepDay = currentDay;
        currentDay = day;
        currentHasReps = false;
        dayRow.fill(0);
        dayRow[4] = Math.min(STREAK_CAP, streak.get(day - 1) ?? 0);
        let sessions = 0;
        let hard = 0;
        for (let t = day - 3; t < day; t += 1) {
          for (const isStrong of byDay.get(t)?.values() ?? []) {
            sessions += 1;
            if (isStrong) hard += 1;
          }
        }
        dayRow[5] = sessions ? hard / sessions : 0;
        const today = wellness.get(day);
        dayRow[7] = today?.gym && today.gymWhen === "before" ? 1 : 0;
        dayRow[8] = today?.gym && today.gymWhen === "after" ? 1 : 0;
        if (today?.sleepHours != null) {
          const past: number[] = [];
          for (let t = day - SLEEP_DAYS; t < day; t += 1) {
            const sleep = wellness.get(t)?.sleepHours;
            if (sleep != null) past.push(sleep);
          }
          dayRow[9] = past.length && today.sleepHours < median(past) - 1 ? 1 : 0;
        }
        dayRow[11] = Number.isFinite(lastRepDay) && day - lastRepDay - 1 >= BREAK_DAYS ? 1 : 0;
      }
      if (!isPlanned(row)) currentHasReps = true;
      const o = i * P;
      out.set(dayRow, o);
      const r = rest.get(row.log.id);
      const position = Math.max(0, row.repInSegment - 1);
      out[o] = r != null && Number.isFinite(r) ? position * Math.max(0, 1 - r / V3_R) : 0;
      out[o + 1] = position;
      out[o + 2] = finite(row.loadBeforeM / 1000);
      out[o + 3] = finite(row.weeklyLoadM / 1000);
      out[o + 6] = row.trainedEarlierToday ? 1 : 0;
      out[o + 10] = row.shift === "afternoon" ? 1 : 0;
      i += 1;
    }
  }
  return out;
}

/** O contexto de cada rep, pelo id da rep, na ordem de `CONTEXT_COLUMNS`. */
export function contextOf(team: TeamData): Map<string, Float64Array> {
  const matrix = contextMatrix(team);
  const out = new Map<string, Float64Array>();
  let i = 0;
  for (const rows of team.rows.values()) for (const row of rows) out.set(row.log.id, matrix.subarray(i * P, ++i * P));
  return out;
}

/** Km médios por atleta do grupo de treino nos 7 dias anteriores à sessão (atletas com treino registado nesses dias), por `sessionKey`. */
export function groupLoad7(team: TeamData): Map<string, number> {
  const members = new Map<string, string[]>();
  for (const id of new Set([...team.athletes.keys(), ...team.rows.keys()])) members.set(groupOf(team, id), [...(members.get(groupOf(team, id)) ?? []), id]);
  const meters = new Map<string, Map<number, number>>();
  for (const [id, days] of team.load) meters.set(id, new Map([...days].map(([date, load]) => [dayNumber(date), load.meters])));
  const sessions = new Map<string, { day: number; groups: Set<string> }>();
  for (const [id, rows] of team.rows) {
    for (const row of rows) {
      const key = sessionKey(row);
      const session = sessions.get(key) ?? { day: dayNumber(row.date), groups: new Set<string>() };
      session.groups.add(groupOf(team, id));
      sessions.set(key, session);
    }
  }
  const out = new Map<string, number>();
  for (const [key, { day, groups }] of sessions) {
    let sum = 0;
    let n = 0;
    for (const group of groups) {
      for (const id of members.get(group) ?? []) {
        const days = meters.get(id);
        let km = 0;
        let active = false;
        for (let t = day - 7; t < day; t += 1) {
          const value = days?.get(t);
          if (value == null) continue;
          km += finite(value) / 1000;
          active = true;
        }
        if (active) {
          sum += km;
          n += 1;
        }
      }
    }
    out.set(key, n ? sum / n : 0);
  }
  return out;
}
