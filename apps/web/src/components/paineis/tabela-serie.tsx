"use client";

import { STATE_FILL } from "@/components/charts/legend";
import { intlLocale, type MessageKey } from "@/i18n";
import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import type { REDE_COLUMNS } from "@/lib/ml/rede/features";
import type { Entrada } from "@/lib/ml/rede/predict";
import { clock } from "@/lib/race-story";
import { PHASES } from "@/lib/season";
import type { RepCell, Session, SetRead } from "@/lib/training-dashboard";
import { num, signedPct, type T } from "./texto";

const WORD: Record<RepState, MessageKey> = { faster: "mais rápido", normal: "dentro", slower: "mais lento" };
const COUNT: Record<RepState, MessageKey> = { faster: "{count} mais rápidas", normal: "{count} dentro", slower: "{count} mais lentas" };
const ITEM: Record<Entrada, MessageKey> = { sono: "o sono", recuperacao: "a recuperação", ginasio: "o ginásio" };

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

/** features.ts codes: GYM_CODE (strength, mobility, explosive; NO_GYM = 3) and PHASE_CODE (the order of PHASES). */
const GYM_KIND: MessageKey[] = ["força", "mobilidade", "explosivo"];
const GYM_DAY: MessageKey[] = ["ginásio de força nesse dia", "mobilidade nesse dia", "ginásio explosivo nesse dia"];
const NO_GYM = 3;
/** "5" or "7,5". */
const n01 = (v: number) => num(v, Math.round(v * 10) % 10 ? 1 : 0);
/** A difference to the athlete's usual: less, more or the same (to one decimal). */
const vsUsual = (v: number, t: T, [less, more, same]: [MessageKey, MessageKey, MessageKey], key = "h") =>
  Math.round(v * 10) === 0 ? t(same) : t(v < 0 ? less : more, { [key]: n01(Math.abs(v)) });

/** The rep's own value of one input, said in words (units as in features.ts); null: no phrase with a value. */
function comValor(key: string, v: number, all: Record<string, number>, t: T): string | null {
  const count = Math.round(v);
  switch (key) {
    case "repInSet":
      return t("{n}.ª repetição da série", { n: count + 1 });
    case "plannedRestS":
      return t("cerca de {s} s de descanso", { s: count });
    case "restOverPredicted":
      return t("descanso de {pct} % do tempo da repetição", { pct: Math.round(v * 100) });
    case "reserveDeficit":
      return v === 0 ? t("sem falta de descanso acumulada") : null;
    case "loadBeforeKm":
      return t("{m} m antes da série", { m: num(Math.round(v * 1000), 0) });
    case "weeklyKm":
      return t("semana de {km} km", { km: num(v, 0) });
    case "consecutiveDays":
      return count ? t("{n}.º dia seguido de treino", { n: count + 1 }) : t("dia a seguir a uma folga");
    case "groupKm7":
      return t("grupo com {km} km nos últimos 7 dias", { km: num(v, 0) });
    case "groupHardFrac3":
      return t("{pct} % de treinos fortes do grupo nos últimos 3 dias", { pct: Math.round(v * 100) });
    case "afternoon":
      return t(v ? "treino de tarde" : "treino de manhã");
    case "secondSession":
      return t(v ? "2.ª sessão do dia" : "1.ª sessão do dia");
    case "gymBefore":
    case "gymAfter": {
      const before = key === "gymBefore";
      if (!v) return t(before ? "sem ginásio antes do treino" : "sem ginásio depois do treino");
      const kind = GYM_KIND[all.gymType];
      return kind ? t(before ? "ginásio antes ({tipo})" : "ginásio depois ({tipo})", { tipo: t(kind) }) : t(before ? "ginásio antes do treino" : "ginásio depois do treino");
    }
    case "gymType":
      return v === NO_GYM ? t("sem ginásio nesse dia") : GYM_DAY[v] ? t(GYM_DAY[v]) : null;
    case "gymYesterday":
      return t(v ? "ginásio na véspera" : "sem ginásio na véspera");
    case "daysSinceLastRep":
      return t("{count} dias desde o último treino com tempos", { count });
    case "ageYears":
      return t("{n} anos", { n: Math.floor(v) });
    case "sex":
      return v === 0 ? t("sexo feminino") : v === 1 ? t("sexo masculino") : null;
    case "seasonPhase":
      return PHASES[v] ? t("fase da época: {fase}", { fase: t(PHASES[v].label) }) : null;
    case "daysToNextCompetition":
      return t("{count} dias até à próxima competição", { count });
    case "daysSinceLastRace":
      return t("{count} dias desde a última prova", { count });
    case "grpPrev":
      return t("grupo a {pct} do previsto no último treino", { pct: signedPct((Math.exp(v) - 1) * 100) });
    case "clubWeeklyKmPerAthlete28":
      return t("clube com {km} km por atleta por semana", { km: num(v, 0) });
    case "clubSessionsPerWeek28":
      return t("clube com {n} treinos por semana", { n: num(v, 1) });
    case "clubActiveAthletes":
      return t("{count} atletas ativos no clube", { count });
    case "sleepDelta":
      return vsUsual(v, t, ["dormiu {h} h menos do que costuma", "dormiu {h} h mais do que costuma", "dormiu o que costuma"]);
    case "sleepPrevDelta":
      return vsUsual(v, t, ["há duas noites dormiu {h} h menos do que costuma", "há duas noites dormiu {h} h mais do que costuma", "há duas noites dormiu o que costuma"]);
    case "recoveryDelta":
      return vsUsual(v, t, ["recuperação {v} abaixo do costume", "recuperação {v} acima do costume", "recuperação como costuma"], "v");
  }
  return null;
}

/** The phrase of one porque key: with the rep's value when known, else the input's name; null for an unknown key. */
function frase(key: string, valores: Record<string, number>, t: T): string | null {
  const v = valores[key];
  const said = v != null && Number.isFinite(v) ? comValor(key, v, valores, t) : null;
  return said ?? (key in FRASE ? t(FRASE[key as keyof typeof FRASE]) : null);
}

const seconds = (s: number) => `${s > 0 ? "+" : "−"}${num(Math.abs(s), 1)} s`;

function Estado({ state, title }: { state: RepState | null; title?: string }) {
  const t = useT();
  return (
    <td className="whitespace-nowrap px-2 py-1.5" title={title}>
      {state ? (
        <>
          <i aria-hidden="true" className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: STATE_FILL[state] }}></i>
          {t(WORD[state])}
        </>
      ) : (
        "—"
      )}
    </td>
  );
}

/** "1 mais rápida · 2 dentro": the reps with a comparison, by state; "" when none has one. */
function counts(states: (RepState | null | undefined)[], t: T): string {
  return (["faster", "normal", "slower"] as const)
    .map((state) => ({ state, count: states.filter((s) => s === state).length }))
    .filter(({ count }) => count)
    .map(({ state, count }) => t(COUNT[state], { count }))
    .join(" · ");
}

/** Tabela A1 (spec §6.7): one main set rep by rep as written, against the usual (±1 %) and the predicted 80 % range. */
export function TabelaSerie({ set, session }: { set: SetRead; session: Session }) {
  const t = useT();
  const { cells } = set;
  const known = cells.find((cell) => cell.pct != null);
  const usual = known ? clock(known.timeS / (1 + known.pct! / 100)) : "—";
  const ranges = cells.flatMap((cell) => (cell.previsto?.lo != null && cell.previsto.hi != null ? [{ lo: cell.previsto.lo, hi: cell.previsto.hi }] : []));
  const range = ranges.length ? `${clock(Math.min(...ranges.map((r) => r.lo)))} – ${clock(Math.max(...ranges.map((r) => r.hi)))}` : "—";
  const mean = cells.reduce((sum, cell) => sum + cell.timeS, 0) / cells.length;
  // The why and the revised line are one rep's prediction (the first with one): the reps of a set can differ.
  const first = cells.find((cell) => cell.previsto);
  const p = first?.previsto;
  // The shift is the session's own; the rest of the values come with the prediction.
  const valores = { afternoon: session.workout.shift === "afternoon" ? 1 : 0, ...p?.valores };
  const why = new Map<string, number>();
  for (const item of p?.porque ?? []) {
    const text = frase(item.key, valores, t);
    // The base's term and its column in the network read the same: one phrase, the seconds of both.
    if (text) why.set(text, (why.get(text) ?? 0) + item.seconds);
  }
  const itens = p?.revistaCom.length ? new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(p.revistaCom.map((item) => t(ITEM[item]))) : "";
  return (
    <div className="space-y-2">
      <p className="text-sm text-mute">
        {t("habitual {time}", { time: usual })} · {t("previsto hoje {range}", { range })}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular">
          <thead>
            <tr className="text-xs text-mute">
              <th className="px-2 py-1 text-left font-medium">{t("Rep")}</th>
              <th className="px-2 py-1 text-right font-medium">{t("Tempo")}</th>
              <th className="px-2 py-1 text-left font-medium">{t("vs habitual")}</th>
              <th className="px-2 py-1 text-left font-medium">{t("vs previsto")}</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((cell: RepCell) => (
              <tr key={cell.logId} className="border-t border-line">
                <th className="px-2 py-1.5 text-left font-normal">R{cell.rep}</th>
                <td className="whitespace-nowrap px-2 py-1.5 text-right">
                  {cell.written}
                  {cell.late ? <span className="ml-0.5 text-slower" title={t("saída atrasada")}>●</span> : null}
                </td>
                <Estado state={cell.state} title={cell.pct == null ? undefined : signedPct(cell.pct)} />
                <Estado state={cell.vsPrevisto ?? null} title={cell.previsto?.lo != null && cell.previsto.hi != null ? `${clock(cell.previsto.lo)} – ${clock(cell.previsto.hi)}` : undefined} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong text-mute">
              <th className="px-2 py-1.5 text-left font-medium">{t("Média")}</th>
              <td className="px-2 py-1.5 text-right">{clock(mean)}</td>
              <td className="px-2 py-1.5">{counts(cells.map((cell) => cell.state), t) || t("ainda sem habitual para comparar")}</td>
              <td className="px-2 py-1.5">{counts(cells.map((cell) => cell.vsPrevisto), t) || t("ainda sem previsão")}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {why.size ? (
        <p className="text-sm text-mist">
          {t("Porquê do previsto (R{k}):", { k: first!.rep })}{" "}
          {[...why]
            .slice(0, 3)
            .map(([text, s]) => `${text} (${seconds(s)})`)
            .join(" · ")}
        </p>
      ) : null}
      {itens ? <p className="text-xs text-mute">{t("previsão revista com {itens} desse dia", { itens })}</p> : null}
    </div>
  );
}
