"use client";

import { Legend } from "@/components/charts/legend";
import { VisitRange } from "@/components/charts/visit-range";
import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import { clock } from "@/lib/race-story";
import type { SetTrend } from "@/lib/set-evolution";
import type { Dashboard } from "@/lib/training-dashboard";
import type { Athlete } from "@/lib/types";
import { dayMonth, joinNodes, Lnk, Panel, setName, signedPct, type T } from "./texto";

const ARROW: Record<RepState, string> = { faster: "▲ ", normal: "", slower: "▼ " };
const WORD = { faster: "mais rápido", normal: "igual", slower: "mais lento" } as const;
const STATE_CLASS: Record<RepState, string> = { faster: "text-faster", normal: "text-mute", slower: "text-slower" };

/** "▲ −2,1 % mais rápido". */
const change = (trend: SetTrend, t: T) => `${ARROW[trend.state]}${signedPct(trend.pct)} ${t(WORD[trend.state])}`;

/** Which visits were compared: the 2 first against the 2 last, or the first against the last (spec 6.6). */
function compared(trend: SetTrend, t: T): [string, string] {
  const first = trend.firstBestWritten;
  const last = trend.lastBestWritten;
  return trend.window === 2
    ? [t("melhor repetição das 2 primeiras vezes: {time}", { time: first }), t("das 2 últimas: {time}", { time: last })]
    : [t("melhor repetição da primeira vez: {time}", { time: first }), t("da última: {time}", { time: last })];
}

/** Is the athlete getting faster on the same kind of set (spec 6.6)? */
export function Evolucao({
  dashboard,
  athletes,
  team,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  team: boolean;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const trendsOf = (athleteId: string) => dashboard.trends.get(athleteId) ?? [];
  const none = t("Nenhum tipo de série nadado 2 ou mais vezes neste período.");

  if (team) {
    const title = t("Quem está a ficar mais rápido?");
    const types = [...new Map(athletes.flatMap((a) => trendsOf(a.id)).map((trend) => [trend.key, trend])).values()];
    if (!types.length) return <Panel title={title} answer={none} />;
    const rows = athletes.map((a) => {
      const list = trendsOf(a.id);
      return { a, list, f: list.filter((x) => x.state === "faster").length, s: list.filter((x) => x.state === "slower").length };
    });
    const name = (a: Athlete) => <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>;
    const up = rows.filter((row) => row.list.length && row.f >= row.list.length / 2);
    // Half faster and half slower counts once, as faster.
    const down = rows.filter((row) => row.list.length && row.s >= row.list.length / 2 && !up.includes(row));
    const answer = (
      <>
        {t("Mais rápidos em pelo menos metade dos tipos de série:")} <b>{up.length ? joinNodes(up.map((row) => name(row.a))) : t("ninguém")}</b>.{" "}
        {down.length ? (
          <>
            {t("Mais lentos:")} <b>{joinNodes(down.map((row) => name(row.a)))}</b>.
          </>
        ) : (
          t("Ninguém ficou mais lento na maioria.")
        )}
      </>
    );
    return (
      <Panel title={title} answer={answer}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th className="px-2 py-1 text-left font-medium">{t("Atleta")}</th>
                {types.map((type) => (
                  <th key={type.key} className="px-2 py-1 text-right font-medium">
                    {setName(type, t)}
                  </th>
                ))}
                <th className="px-2 py-1 text-left font-medium">{t("Resumo")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ a, list, f, s }) => (
                <tr key={a.id} className="border-t border-line">
                  <th className="px-2 py-1.5 text-left font-normal">{name(a)}</th>
                  {types.map((type) => {
                    const trend = list.find((x) => x.key === type.key);
                    if (!trend)
                      return (
                        <td key={type.key} className="px-2 py-1.5 text-right text-mute" title={t("nadou este tipo de série menos de 2 vezes no período")}>
                          —
                        </td>
                      );
                    const tip = [`${signedPct(trend.pct)} · ${a.name}`, setName(trend, t), ...compared(trend, t), t("{n} vezes no período", { n: trend.visits.length })];
                    return (
                      <td key={type.key} className={`whitespace-nowrap px-2 py-1.5 text-right ${STATE_CLASS[trend.state]}`} title={tip.join("\n")}>
                        {change(trend, t)}
                      </td>
                    );
                  })}
                  <td className="whitespace-nowrap px-2 py-1.5 text-mist">
                    {list.length
                      ? `${t("{a} de {b} mais rápidos", { a: f, b: list.length })}${s ? ` · ${t("{n} mais lentos", { n: s })}` : ""}`
                      : t("sem dados suficientes")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    );
  }

  const a = athletes[0];
  const title = t("{name} está a ficar mais rápido?", { name: a.name });
  const list = [...trendsOf(a.id)].sort((p, q) => p.pct - q.pct);
  if (!list.length) return <Panel title={title} answer={none} />;
  const faster = list.filter((x) => x.state === "faster");
  const slower = list.filter((x) => x.state === "slower");
  const answer = [
    t("Mais rápido em {a} de {b} tipos de série", { a: faster.length, b: list.length }),
    faster.length ? ` (${t("o que mais melhorou: {set}, {pct}", { set: setName(faster[0], t), pct: signedPct(faster[0].pct) })})` : "",
    slower.length ? `; ${t("mais lento em {n} ({sets})", { n: slower.length, sets: slower.map((x) => setName(x, t)).join(", ") })}` : "",
    ".",
  ].join("");
  return (
    <Panel title={title} answer={answer}>
      <Legend
        items={[
          { label: t("melhor repetição de cada vez"), fill: "var(--aqua)", shape: "dot" },
          { label: t("até à pior"), fill: "var(--line-strong)" },
        ]}
      />
      <p className="text-xs text-mute">{t("mais rápido em cima")}</p>
      {list.map((trend) => (
        <div key={trend.key} className="space-y-1 border-t border-line pt-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <b>{setName(trend, t)}</b>
            <span className={`text-sm ${STATE_CLASS[trend.state]}`}>{change(trend, t)}</span>
          </div>
          <VisitRange
            label={setName(trend, t)}
            visits={trend.visits.map((visit) => ({
              label: dayMonth(visit.date),
              bestS: visit.bestS,
              worstS: visit.worstS,
              bestWritten: visit.bestWritten,
              worstWritten: visit.worstWritten,
              tip: [t("{time} melhor repetição", { time: visit.bestWritten }), t("pior {time}", { time: visit.worstWritten }), dayMonth(visit.date)],
            }))}
          />
          <p className="text-xs text-mute">{compared(trend, t).join(" → ")}</p>
        </div>
      ))}
    </Panel>
  );
}
