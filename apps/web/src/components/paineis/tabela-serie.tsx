"use client";

import { STATE_FILL } from "@/components/charts/legend";
import { intlLocale, type MessageKey } from "@/i18n";
import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import type { REDE_COLUMNS } from "@/lib/ml/rede/features";
import type { Entrada } from "@/lib/ml/rede/predict";
import { clock } from "@/lib/race-story";
import { formatSendOff } from "@/lib/send-off";
import type { RepCell, Session, SetRead } from "@/lib/training-dashboard";
import { num, signedPct, type T } from "./texto";

const WORD: Record<RepState, MessageKey> = { faster: "mais rápido", normal: "dentro", slower: "mais lento" };
const COUNT: Record<RepState, MessageKey> = { faster: "{count} mais rápidas", normal: "{count} dentro", slower: "{count} mais lentas" };
const ITEM: Record<Entrada, MessageKey> = { sono: "o sono", recuperacao: "a recuperação", ginasio: "o ginásio" };

/**
 * The input behind each key of a prediction's porque (REDE_COLUMNS and the base's terms), in words. A phrase names the
 * input, never which way it pushed the time: that comes only from the prediction's own seconds. Where the panel has the
 * rep's value, `frase` says it instead ("dormiu 5 h").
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

/** The phrase of one porque key for rep `rep` of `set`; null for a key this screen does not know. */
function frase(key: string, rep: number, set: SetRead, session: Session, t: T): string | null {
  if (key === "repInSet") return t("{n}.ª repetição da série", { n: rep });
  if (key === "plannedRestS" && set.restSeconds != null) return t("saída de {rest}", { rest: formatSendOff(set.restSeconds) });
  if (key === "afternoon") return t(session.workout.shift === "afternoon" ? "treino de tarde" : "treino de manhã");
  if (key === "sleepDelta") return session.sleep == null ? t("sono não registado") : t("dormiu {h} h", { h: num(session.sleep, session.sleep % 1 ? 1 : 0) });
  if (key === "recoveryDelta") return session.recovery == null ? t("recuperação não registada") : t("recuperação {v}", { v: num(session.recovery, 0) });
  return key in FRASE ? t(FRASE[key as keyof typeof FRASE]) : null;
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
  const why = new Map<string, number>();
  for (const item of p?.porque ?? []) {
    const text = frase(item.key, first!.rep, set, session, t);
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
