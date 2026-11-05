"use client";

import Link from "next/link";
import { GoalsPanel } from "@/components/goals/goals-panel";
import { LastSessionCard } from "@/components/workouts/last-session-card";
import { WellnessCalendar } from "@/components/wellness/wellness-calendar";
import { BLOCK_LABEL, COURSE_LABEL, SHIFT_LABEL, displayTitle, formatDatePt, strokeLabel } from "@/lib/labels";
import { flattenInner, formatSet, needsClockTime, splitRepNumber } from "@/lib/set";
import { todayIso } from "@/lib/dates";
import { athleteVolumeM, formatMeters } from "@/lib/rankings";
import { TeamJoinCode } from "@/components/team/team-join-code";
import { periodComparison } from "@/lib/morning";
import { useAppState } from "@/lib/store";
import { useT } from "@/i18n/provider";

export default function SwimmerHomePage() {
  const t = useT();
  const { athletes, swimmerId, workouts, timeLogs, teamName, attendance } = useAppState();
  const me = athletes.find((athlete) => athlete.id === swimmerId) ?? athletes[0];
  if (!teamName) {
    return (
      <div className="space-y-5">
        <section className="rounded-xl border border-line bg-panel p-5">
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">{t("Ainda sem equipa")}</h1>
          <p className="mt-3 text-sm leading-relaxed text-mute">
            {t("Enquanto esperas, podes preencher a tua ficha e recordes pessoais em Definições. Quando tiveres o código ou link do treinador, entra na equipa abaixo.")}
          </p>
          <Link href="/swimmer/definicoes" className="mt-4 flex h-11 items-center justify-center rounded-2xl border border-line text-sm font-semibold">
            {t("Abrir definições")}
          </Link>
        </section>
        <TeamJoinCode />
      </div>
    );
  }
  const today = workouts.find((workout) => workout.date === todayIso()) ?? workouts[0];
  // Falls back to the latest session: then "today" would be wrong.
  const isToday = today?.date === todayIso();
  const mine = timeLogs.filter((log) => log.athleteId === me?.id && log.workoutId === today?.id);
  // Only reps that actually needed a time count towards the stats (warm-up/cool-down/easy never do).
  const timedBlockOf = (blockId: string) => today?.blocks.find((block) => block.id === blockId);
  const isTimedLog = (log: (typeof mine)[number]) => {
    const block = timedBlockOf(log.blockId);
    if (!block) return false;
    const inners = flattenInner(block);
    const inner = inners[splitRepNumber(log.repNumber, inners.length || 1).innerRep - 1];
    return inner ? needsClockTime(inner.intensity, block.type) : false;
  };
  const mineTimed = mine.filter(isTimedLog);
  const week = me
    ? periodComparison(
        workouts.filter((workout) => workout.athleteIds.includes(me.id)),
        timeLogs.filter((log) => log.athleteId === me.id),
        [],
        todayIso(),
        "week",
      )
    : null;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-aqua/20 bg-panel p-5">
        <p className="text-xs font-semibold text-aqua">
          {me?.name ? t("Olá, {name}", { name: me.name.split(" ")[0] }) : t("Olá")}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{today ? displayTitle(today.title) : t("Ainda sem treino")}</h1>
        <p className="mt-2 text-sm text-mute">
          {today
            ? `${formatDatePt(today.date)} · ${SHIFT_LABEL[today.shift]}${today.course === "scm" || today.course === "lcm" ? ` · ${COURSE_LABEL[today.course]}` : ""}`
            : ""}
          {me && strokeLabel(me.primaryStroke) ? ` · ${strokeLabel(me.primaryStroke)}` : ""}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-ink-2 px-3 py-3">
            <p className="text-xs tracking-[0.16em] text-mute">{t("Volume total")}</p>
            <p className="font-mono text-xl text-aqua">{formatMeters(me ? athleteVolumeM(workouts, me.id, undefined, undefined, attendance) : 0)}</p>
          </div>
          <div className="rounded-2xl bg-ink-2 px-3 py-3">
            <p className="text-xs tracking-[0.16em] text-mute">{t(isToday ? "Tempos hoje" : "Tempos neste treino")}</p>
            <p className="text-xl font-semibold tracking-tight">{mineTimed.length}</p>
          </div>
        </div>
        {today ? (
          <Link
            href={`/swimmer/workout/${today.id}`}
            className="mt-5 flex h-12 items-center justify-center rounded-2xl bg-aqua text-sm font-medium text-ink"
          >
            {t("Ver a minha série")}
          </Link>
        ) : (
          <p className="mt-5 text-sm text-mute">{t("Quando o treinador te convocar, o treino aparece aqui.")}</p>
        )}
        <Link href="/swimmer/provas" className="mt-3 flex h-11 items-center justify-center rounded-2xl border border-line text-sm font-semibold">
          {t("As minhas provas")}
        </Link>
      </section>

      {me ? <LastSessionCard athlete={me} /> : null}

      {week ? (
        <section className="rounded-2xl border border-line bg-panel px-4 py-3" aria-labelledby="semana-atleta">
          <h2 id="semana-atleta" className="font-semibold">{t("A tua semana vs. a anterior (mesmos dias)")}</h2>
          <table className="mt-2 w-full text-sm">
            <caption className="sr-only">{t("A tua semana vs. a anterior (mesmos dias)")}</caption>
            <thead>
              <tr className="text-left text-xs text-mute">
                <th scope="col" className="font-medium"><span className="sr-only">{t("Métrica")}</span></th>
                <th scope="col" className="font-medium">{t("Esta semana")}</th>
                <th scope="col" className="font-medium">{t("Semana anterior")}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              <tr>
                <th scope="row" className="py-1 text-left font-normal text-mute">{t("Treinos")}</th>
                <td>{week.current.sessions}</td>
                <td>{week.previous.sessions}</td>
              </tr>
              <tr>
                <th scope="row" className="py-1 text-left font-normal text-mute">{t("Volume")}</th>
                <td>{formatMeters(week.current.meters)}</td>
                <td>{formatMeters(week.previous.meters)}</td>
              </tr>
              <tr>
                <th scope="row" className="py-1 text-left font-normal text-mute">{t("Tempos registados")}</th>
                <td>{week.current.times}</td>
                <td>{week.previous.times}</td>
              </tr>
            </tbody>
          </table>
        </section>
      ) : null}

      {me ? <WellnessCalendar athlete={me} editable /> : null}

      {me ? <GoalsPanel athleteId={me.id} role="swimmer" /> : null}

      <section className="rounded-2xl border border-line bg-panel px-4 py-3 text-sm" aria-labelledby="privacidade-atleta">
        <h2 id="privacidade-atleta" className="font-semibold">{t("O que o teu treinador vê")}</h2>
        <p className="mt-1 text-mute">
          {t("Os teus tempos de treino e de prova, objetivos, sono e recuperação, ginásio e frequência cardíaca que juntares. Os teus colegas não veem nada disto. Ao sair da equipa podes apagar tudo.")}
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">{t(isToday ? "Blocos de hoje" : "Blocos do treino")}</h2>
        <div className="space-y-2">
          {today?.blocks.map((block) => {
            const count = mineTimed.filter((log) => log.blockId === block.id).length;
            return (
              <div key={block.id} className="rounded-2xl border border-line bg-panel px-4 py-3">
                <p className="text-sm font-semibold">{BLOCK_LABEL[block.type]}</p>
                <p className="text-xs text-mute">
                  {formatSet(block)}
                  {block.type === "main" ? ` · ${t("{count} tempos teus", { count })}` : ""}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
