"use client";

import { useState } from "react";
import { Legend } from "@/components/charts/legend";
import { Sparkline } from "@/components/charts/sparkline";
import { useT } from "@/i18n/provider";
import { METRICS, type MetricKey, normalBand } from "@/lib/normal-band";
import { type Dashboard, type Session, sessionId } from "@/lib/training-dashboard";
import type { Athlete } from "@/lib/types";
import { flagText, hasNormal, joinNodes, Lnk, num, Panel, pts, type T, visibleFlags, workoutLabel } from "./texto";

const MEASURES: { key: MetricKey; label: "Sono" | "Recuperação" | "Custo do treino" | "Séries principais"; value: (s: Session) => number | null; format: (v: number, t: T) => string }[] = [
  { key: "sleep", label: "Sono", value: (s) => s.sleep, format: (v, t) => t("{v} h", { v: num(v, 1) }) },
  { key: "recovery", label: "Recuperação", value: (s) => s.recovery, format: (v, t) => t("{v} em 5", { v: num(v, 0) }) },
  { key: "cost", label: "Custo do treino", value: (s) => (s.present ? (s.cost?.ml ?? null) : null), format: (v, t) => t("{v} em 10", { v: pts(v) }) },
  { key: "slowReps", label: "Séries principais", value: (s) => s.slowPct, format: (v, t) => t("{v} % reps mais lentas", { v: num(v, 0) }) },
];

/** Each measure against the athlete's own last 12 workouts (spec 6.7); only the band and the last value are shown. */
export function ForaNormal({
  dashboard,
  athletes,
  team,
  costVisible,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  team: boolean;
  costVisible: boolean;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const [only, setOnly] = useState(true);
  const measures = MEASURES.filter((m) => costVisible || m.key !== "cost");
  const flagsOf = (athleteId: string) => visibleFlags(dashboard.flags.get(athleteId), costVisible);
  const judged = athletes.some((a) => hasNormal(dashboard.judged.get(a.id), costVisible));

  function read(athleteId: string, m: (typeof MEASURES)[number]) {
    const list = dashboard.workouts.map((w) => dashboard.sessions.get(sessionId(athleteId, w.id))).filter((s): s is Session => s != null);
    const values = list.map(m.value);
    const known = values.filter((v): v is number => v != null);
    const minSd = METRICS.find((x) => x.key === m.key)!.minSd;
    const flags = flagsOf(athleteId).filter((f) => f.metric === m.key);
    return {
      values,
      last: known.at(-1) ?? null,
      // The band the last value is read against: the values before it.
      band: normalBand(known.slice(0, -1), minSd),
      flags,
      // Sleep and recovery are per day (no workout): every workout that day shows that value.
      flagged: list.flatMap((s, i) => (flags.some((f) => (f.workoutId ? f.workoutId === s.workout.id : f.date === s.workout.date)) ? [i] : [])),
      tips: list.map((s, i) => {
        const v = values[i];
        return v == null ? [] : [m.format(v, t), `${t(m.label)} · ${workoutLabel(s.workout, dashboard.workouts).long}`];
      }),
    };
  }
  const legend = (
    <Legend
      items={[
        { label: t("o seu normal (12 treinos anteriores)"), fill: "var(--pool-soft)" },
        { label: t("fora do normal"), fill: "var(--slower)", shape: "dot" },
      ]}
    />
  );

  if (!team) {
    const a = athletes[0];
    const flags = flagsOf(a.id);
    const answer = flags.length
      ? `${t("Fora do seu normal nos últimos 3 treinos:")} ${flags.map((f) => flagText(f, t)).join("; ")}.`
      : t(judged ? "Nos últimos 3 treinos esteve dentro do seu normal." : "Ainda não dá para dizer: sem habitual para comparar.");
    return (
      <Panel title={t("{name} está dentro do seu normal?", { name: a.name })} answer={answer}>
        {legend}
        <table className="w-full text-sm">
          <tbody>
            {measures.map((m) => {
              const r = read(a.id, m);
              return (
                <tr key={m.key} className="border-t border-line">
                  <th className="py-2 pr-3 text-left font-normal">{t(m.label)}</th>
                  <td className="py-2">
                    <Sparkline label={t(m.label)} values={r.values} band={r.band} flagged={r.flagged} tips={r.tips} />
                  </td>
                  <td className="whitespace-nowrap py-2 pl-3 text-mute">
                    {t("último:")} <b className="text-mist">{r.last == null ? "—" : m.format(r.last, t)}</b>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    );
  }

  const name = (a: Athlete) => <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>;
  const signalled = athletes.filter((a) => flagsOf(a.id).length);
  const rows = [...(only ? signalled : athletes)].sort((p, q) => flagsOf(q.id).length - flagsOf(p.id).length || p.name.localeCompare(q.name));
  const answer = (
    <>
      <b>{t("{a} de {b}", { a: signalled.length, b: athletes.length })}</b> {t("atletas com sinais nos últimos 3 treinos")}
      {signalled.length ? <>: {joinNodes(signalled.map(name))}</> : null}.
    </>
  );
  return (
    <Panel title={t("Quem está fora do seu normal?")} answer={answer}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {legend}
        <label className="inline-flex items-center gap-1.5 text-xs text-mute">
          <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
          {t("só quem tem sinais")}
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-mute">
              <th className="px-2 py-1 text-left font-medium">{t("Atleta")}</th>
              {measures.map((m) => (
                <th key={m.key} className="px-2 py-1 text-left font-medium">
                  {t(m.label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-t border-line">
                <th className="px-2 py-1.5 text-left font-normal">{name(a)}</th>
                {measures.map((m) => {
                  const r = read(a.id, m);
                  return (
                    <td key={m.key} className="px-2 py-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkline small label={`${t(m.label)} · ${a.name}`} values={r.values} band={r.band} flagged={r.flagged} tips={r.tips} />
                        <span className="whitespace-nowrap text-xs text-mute">{r.last == null ? "—" : m.format(r.last, t)}</span>
                        {r.flags.length ? (
                          <span className="font-bold text-slower" title={r.flags.map((f) => flagText(f, t)).join("; ")}>
                            !
                          </span>
                        ) : null}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
            {!rows.length ? (
              <tr>
                <td colSpan={measures.length + 1} className="px-2 py-2 text-mute">
                  {t(judged ? "Ninguém fora do seu normal nos últimos 3 treinos." : "Ainda não dá para dizer: sem habitual para comparar.")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
