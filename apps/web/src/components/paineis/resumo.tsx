"use client";

import { useT } from "@/i18n/provider";
import { type Dashboard, sessionId } from "@/lib/training-dashboard";
import type { Athlete } from "@/lib/types";
import { flagText, hasNormal, joinNodes, Lnk, num, pts, visibleFlags } from "./texto";

/** Summary (spec 6.1.1): tiles that answer a question, never archive counts or averages, and two sentences. */
export function Resumo({
  dashboard,
  athletes,
  team,
  weeks,
  costVisible,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  team: boolean;
  weeks: number;
  costVisible: boolean;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const sessionsOf = (id: string) => dashboard.workouts.map((w) => dashboard.sessions.get(sessionId(id, w.id))).filter((s) => s?.present);
  const km = (id: string) => sessionsOf(id).reduce((sum, s) => sum + (s?.metres ?? 0), 0) / 1000;
  const trend = (id: string) => {
    const list = dashboard.trends.get(id) ?? [];
    return { faster: list.filter((x) => x.state === "faster").length, slower: list.filter((x) => x.state === "slower").length, n: list.length };
  };
  const flagsOf = (id: string) => visibleFlags(dashboard.flags.get(id), costVisible);
  const judged = athletes.some((a) => hasNormal(dashboard.judged.get(a.id), costVisible));
  // While the history loads, or before anyone has a normal, the flags are not known: "—", never "0".
  const outCount = (n: number) => (dashboard.loading || (!judged && !n) ? "—" : String(n));
  const name = (athlete: Athlete) => <Lnk onClick={onAthlete && (() => onAthlete(athlete.id))}>{athlete.name}</Lnk>;

  let tiles: [string, string][];
  let evolution;
  let attention;
  if (team) {
    const kms = athletes.map((a) => km(a.id));
    const lo = Math.min(...kms);
    const hi = Math.max(...kms);
    const digits = hi < 10 ? 1 : 0;
    const up = athletes.filter((a) => trend(a.id).n && trend(a.id).faster >= trend(a.id).n / 2);
    // Half faster and half slower counts once, as faster.
    const down = athletes.filter((a) => trend(a.id).n && trend(a.id).slower >= trend(a.id).n / 2 && !up.includes(a));
    const flagged = athletes.filter((a) => flagsOf(a.id).length);
    tiles = [
      [kms.length ? (lo === hi ? num(lo, digits) : `${num(lo, digits)}–${num(hi, digits)}`) : "—", t("km por atleta")],
      [String(up.length), t("a ficar mais rápidos")],
      [outCount(flagged.length), t("fora do seu normal")],
    ];
    evolution = (
      <>
        {t("A ficar mais rápidos em pelo menos metade dos tipos de série:")} {up.length ? joinNodes(up.map(name)) : t("ninguém")}.
        {down.length ? (
          <>
            {" "}
            {t("Mais lentos:")} {joinNodes(down.map(name))}.
          </>
        ) : null}
      </>
    );
    attention = flagged.length ? (
      <>
        {t("Fora do seu normal nos últimos 3 treinos:")}{" "}
        {joinNodes(
          flagged.map((a) => (
            <span key={a.id}>
              {name(a)} ({flagsOf(a.id).map((f) => flagText(f, t)).join("; ")})
            </span>
          )),
        )}
        .
      </>
    ) : (
      t(judged ? "Ninguém fora do seu normal nos últimos 3 treinos." : "Ainda não dá para dizer: sem habitual para comparar.")
    );
  } else {
    const a = athletes[0];
    const { faster, slower, n } = trend(a.id);
    const flags = flagsOf(a.id);
    const costs = sessionsOf(a.id).map((s) => s?.cost?.ml ?? 0);
    tiles = [
      [num(km(a.id), 1), t("km nadados")],
      [t("{a} de {b}", { a: faster, b: n }), t("tipos de série mais rápidos")],
      [outCount(flags.length), t("fora do seu normal")],
    ];
    if (costVisible) tiles.push([costs.length ? pts(Math.max(...costs)) : "—", t("custo mais alto (0 a 10)")]);
    evolution = n
      ? slower
        ? t("Mais rápido em {a} de {n} tipos de série, mais lento em {s}, desde o início do período.", { a: faster, n, s: slower })
        : t("Mais rápido em {a} de {n} tipos de série, desde o início do período.", { a: faster, n })
      : t("Ainda sem tipos de série repetidos no período.");
    attention = flags.length
      ? `${t("Fora do seu normal nos últimos 3 treinos:")} ${flags.map((f) => flagText(f, t)).join("; ")}.`
      : t(judged ? "Nos últimos 3 treinos esteve dentro do seu normal." : "Ainda não dá para dizer: sem habitual para comparar.");
  }

  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <h2 className="text-lg font-semibold">
        {team ? t("Resumo da equipa") : t("Resumo de {name}", { name: athletes[0]?.name ?? "" })}{" "}
        <span className="text-sm font-normal text-mute">· {t("últimas {n} semanas", { n: weeks })}</span>
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(([value, label]) => (
          <div key={label} className="rounded-xl border border-line bg-panel-2 px-3 py-2">
            <div className="metric-value text-2xl">{value}</div>
            <div className="text-xs text-mute">{label}</div>
          </div>
        ))}
      </div>
      <p className="text-sm leading-relaxed">
        <b>{t("Evolução.")}</b> {evolution}
      </p>
      {dashboard.loading ? null : (
        <p className="text-sm leading-relaxed">
          <b>{t("Atenção.")}</b> {attention}
        </p>
      )}
    </section>
  );
}
