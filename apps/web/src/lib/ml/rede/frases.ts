import type { MessageKey } from "@/i18n";
import type { REDE_COLUMNS } from "./features";

/**
 * The input behind each key of a prediction's porque (REDE_COLUMNS and the base's terms), in words. A phrase names the
 * input, never which way it pushed the time: that comes only from the prediction's own seconds. With the rep's own value
 * (ScreenPrediction.valores), `comValor` says it instead ("semana de 42 km"); these are for a missing value (NaN).
 */
export const FRASE: Record<(typeof REDE_COLUMNS)[number] | "form" | "returnDeficit" | "day" | "set", MessageKey> = {
  form: "forma do momento",
  returnDeficit: "regresso de uma paragem",
  day: "estado dos últimos dias",
  set: "posição na série",
  repInSet: "posição na série",
  plannedRestS: "saída da série",
  restOverPredicted: "descanso face ao tempo da repetição",
  reserveDeficit: "falta de descanso acumulada na série",
  f_structural: "tipo de repetição (distância, estilo, zona)",
  f_form: "forma do momento",
  f_returnDeficit: "regresso de uma paragem",
  f_day: "estado dos últimos dias",
  f_session: "a sessão do dia",
  f_set: "posição na série",
  loadBeforeKm: "metros nadados antes desta série",
  weeklyKm: "carga da semana",
  consecutiveDays: "dias seguidos de treino",
  groupKm7: "carga do grupo nos últimos 7 dias",
  groupHardFrac3: "treinos fortes do grupo nos últimos 3 dias",
  afternoon: "turno do treino",
  secondSession: "2.º treino do dia (sim/não)",
  gymBefore: "ginásio antes do treino (sim/não)",
  gymAfter: "ginásio depois do treino (sim/não)",
  gymType: "tipo de ginásio do dia",
  gymYesterday: "ginásio na véspera (sim/não)",
  daysSinceLastRep: "dias desde o último treino com tempos",
  ageYears: "idade",
  sex: "sexo",
  seasonPhase: "fase da época",
  daysToNextCompetition: "dias até à próxima competição",
  daysSinceLastRace: "dias desde a última prova",
  grpPrev: "como o grupo nadou no último treino",
  clubWeeklyKmPerAthlete28: "carga do clube nas últimas 4 semanas",
  clubSessionsPerWeek28: "treinos por semana do clube nas últimas 4 semanas",
  clubActiveAthletes: "atletas ativos no clube",
  sleepDelta: "sono da noite face ao costume",
  sleepPrevDelta: "sono de há duas noites face ao costume",
  recoveryDelta: "recuperação face ao costume",
};
