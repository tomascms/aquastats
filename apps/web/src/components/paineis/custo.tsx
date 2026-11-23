"use client";

import { useState } from "react";
import { CostNote, CostScale } from "@/components/charts/cost-scale";
import { HeatGrid } from "@/components/charts/heat-grid";
import { COST_FILL, EXTRA_FILL, GYM_FILL, Legend, shade, ZONE_FILL } from "@/components/charts/legend";
import { StackedBars } from "@/components/charts/stacked-bars";
import { useT } from "@/i18n/provider";
import { weekStartMonday } from "@/lib/dates";
import { COST_LEVELS, costLevel, costPoints, type ZoneGroup } from "@/lib/training-cost";
import { type Dashboard, type Session, sessionId } from "@/lib/training-dashboard";
import type { Athlete, Workout } from "@/lib/types";
import { dayMonth, joinNodes, levelName, Lnk, num, Panel, pts, type T, workoutLabel } from "./texto";

/** Below ~0,1 point the orange is noise (prototype). */
const EXTRA_MIN_ML = 50;
const ZONES = [
  ["leve", "suave e A1"],
  ["A2", "A2"],
  ["A3", "A3"],
  ["alta", "PA e velocidade"],
] as const satisfies readonly (readonly [ZoneGroup, string])[];

type Col = { id: string; label: string; sub?: string; long: string; workouts: Workout[] };
type Agg = { assigned: boolean; present: number; ml: number; metres: number; extra: number; gym: number; zones: Record<ZoneGroup, number>; times: number; plan: number };

function columns(workouts: Workout[], weekly: boolean, t: T): Col[] {
  if (!weekly) return workouts.map((w) => ({ id: w.id, ...workoutLabel(w, workouts), workouts: [w] }));
  const weeks = new Map<string, Workout[]>();
  for (const w of workouts) {
    const monday = weekStartMonday(w.date);
    weeks.set(monday, [...(weeks.get(monday) ?? []), w]);
  }
  return [...weeks].map(([monday, list]) => ({ id: monday, label: dayMonth(monday), long: t("semana de {d}", { d: dayMonth(monday) }), workouts: list }));
}

function aggregate(dashboard: Dashboard, athleteId: string, col: Col): Agg {
  const out: Agg = { assigned: false, present: 0, ml: 0, metres: 0, extra: 0, gym: 0, zones: { leve: 0, A2: 0, A3: 0, alta: 0 }, times: 0, plan: 0 };
  for (const w of col.workouts) {
    const s = dashboard.sessions.get(sessionId(athleteId, w.id));
    if (!s) continue;
    out.assigned = true;
    if (!s.present) continue;
    out.present += 1;
    out.metres += s.metres;
    if (!s.cost) continue;
    out.ml += s.cost.ml;
    out.extra += s.cost.extraMl;
    out.gym += s.cost.gymMl;
    for (const [zone] of ZONES) out.zones[zone] += s.cost.byGroup[zone];
    if (s.cost.source === "times") out.times += 1;
    else out.plan += 1;
  }
  return out;
}

const metresText = (m: number) => `${num(m, 0)} m`;

function sourceText(g: Agg, t: T) {
  if (g.times && g.plan) return t("pelos tempos e pelo plano escrito");
  return g.times ? t("pelos tempos") : t("pelo plano escrito");
}

/** Cost panel (spec 6.1.2, 6.5): team grid athlete × workout, or one athlete's bars by zone with "o costume". */
export function Custo({
  dashboard,
  athletes,
  team,
  weekly,
  costVisible,
  onWorkout,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  team: boolean;
  weekly: boolean;
  costVisible: boolean;
  onWorkout?: (id: string) => void;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const [metric, setMetric] = useState<"cost" | "m">("cost");
  const isC = costVisible && metric === "cost";
  const abs = isC && !weekly;
  const one = athletes[0];
  const title = team ? t("Quanto custou cada treino a cada atleta?") : t("Quanto custou cada treino a {name}?", { name: one?.name ?? "" });
  const sessionOf = (athleteId: string, w: Workout) => dashboard.sessions.get(sessionId(athleteId, w.id));
  const val = (s: Session) => (isC ? (s.cost?.ml ?? 0) : s.metres);
  const fv = (v: number) => (isC ? pts(v) : metresText(v));
  const long = (w: Workout) => workoutLabel(w, dashboard.workouts).long;
  const open = (w: Workout) => onWorkout && (() => onWorkout(w.id));
  const name = (a: Athlete) => <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>;

  // Team: every workout of the period. One athlete: only the workouts they swam (absences show only in team view).
  const shownWorkouts = team ? dashboard.workouts : dashboard.workouts.filter((w) => one && sessionOf(one.id, w)?.present);
  const cols = columns(shownWorkouts, weekly, t);
  const aggs = new Map<string, Agg>();
  for (const a of athletes) for (const col of cols) aggs.set(`${a.id}|${col.id}`, aggregate(dashboard, a.id, col));
  const aggOf = (athleteId: string, colId: string) => aggs.get(`${athleteId}|${colId}`)!;
  const colOf = new Map(cols.map((col) => [col.id, col]));
  const valueOf = (g: Agg) => (isC ? g.ml : g.metres);

  function tip(g: Agg, col: Col, who?: string): string[] {
    const head = isC ? `${t("custo {v}", { v: pts(g.ml) })}${weekly ? "" : ` · ${levelName(g.ml, t)}`}` : metresText(g.metres);
    const lines = [head, ...(who ? [who] : []), weekly ? `${col.long} (${t("{n} treinos", { n: g.present })})` : col.long];
    if (isC) {
      lines.push(t("{m} m nadados", { m: num(g.metres, 0) }));
      const parts = ZONES.filter(([z]) => g.zones[z] > 0).map(([z, label]) => `${t(label)} ${pts(g.zones[z])}`);
      if (g.gym) parts.push(`${t("ginásio")} ${pts(g.gym)}`);
      if (parts.length) lines.push(parts.join(" · "));
      if (g.extra >= EXTRA_MIN_ML) lines.push(t("esforço extra por nadar abaixo do seu normal: +{v}", { v: pts(g.extra) }));
      lines.push(sourceText(g, t));
    }
    if (!weekly) lines.push(t("clica para abrir este treino"));
    return lines;
  }

  const present = athletes.flatMap((a) => dashboard.workouts.flatMap((w) => (sessionOf(a.id, w)?.present ? [{ a, w, s: sessionOf(a.id, w)! }] : [])));
  let answer;
  if (!present.length) answer = t("Ainda sem treinos neste período.");
  else if (team) {
    const top = present.reduce((best, row) => (val(row.s) > val(best.s) ? row : best));
    const last = [...dashboard.workouts].reverse().find((w) => present.some((row) => row.w.id === w.id))!;
    const onLast = present.filter((row) => row.w.id === last.id).sort((p, q) => val(p.s) - val(q.s));
    const lo = onLast[0];
    const hi = onLast[onLast.length - 1];
    const extra = onLast.filter((row) => (row.s.cost?.extraMl ?? 0) >= EXTRA_MIN_ML);
    answer = (
      <>
        {isC ? t("O treino mais exigente foi") : t("O treino mais longo foi")} <Lnk onClick={open(top.w)}>{long(top.w)}</Lnk>
        {isC ? ` ${t("(até {v}, {l})", { v: pts(val(top.s)), l: levelName(val(top.s), t) })}` : ""}. {t("No último,")} <Lnk onClick={open(last)}>{long(last)}</Lnk>,{" "}
        {onLast.length > 1 ? t("foi de {lo} ({a}) a {hi} ({b}).", { lo: fv(val(lo.s)), a: lo.a.name, hi: fv(val(hi.s)), b: hi.a.name }) : t("foi {v} ({a}).", { v: fv(val(lo.s)), a: lo.a.name })}
        {isC && extra.length ? (
          <>
            {" "}
            {t("Esforço extra por nadar abaixo do seu normal:")} {joinNodes(extra.map((row) => name(row.a)))}.
          </>
        ) : null}
      </>
    );
  } else {
    const top = present.reduce((best, row) => (val(row.s) > val(best.s) ? row : best));
    const slow = isC ? present.filter((row) => (row.s.cost?.extraMl ?? 0) >= EXTRA_MIN_ML) : [];
    answer = (
      <>
        {isC ? t("O treino mais exigente foi") : t("O treino mais longo foi")} <Lnk onClick={open(top.w)}>{long(top.w)}</Lnk>:{" "}
        <b>{isC ? `${t("custo {v}", { v: pts(val(top.s)) })} (${levelName(val(top.s), t)}) ${t("para {m} m", { m: num(top.s.metres, 0) })}` : metresText(top.s.metres)}</b>.
        {slow.length ? (
          <>
            {" "}
            {slow.length === 1
              ? t("Em 1 treino nadou abaixo do seu normal e isso somou esforço extra:")
              : t("Em {n} treinos nadou abaixo do seu normal e isso somou esforço extra:", { n: slow.length })}{" "}
            {joinNodes(
              slow.map((row) => (
                <span key={row.w.id}>
                  <Lnk onClick={open(row.w)}>{long(row.w)}</Lnk> (+{pts(row.s.cost!.extraMl)})
                </span>
              )),
            )}
            .
          </>
        ) : null}
      </>
    );
  }

  let chart = null;
  let legend = null;
  if (present.length && team) {
    const values = athletes.flatMap((a) => cols.map((col) => valueOf(aggOf(a.id, col.id)))).filter((v) => v > 0);
    const mn = Math.min(...values);
    const mx = Math.max(...values);
    chart = (
      <HeatGrid
        label={title}
        rows={athletes.map((a) => ({ id: a.id, label: a.name }))}
        cols={cols}
        onRow={onAthlete}
        onCol={weekly ? undefined : onWorkout}
        cell={(athleteId, colId) => {
          const g = aggOf(athleteId, colId);
          const col = colOf.get(colId)!;
          const who = athletes.find((a) => a.id === athleteId)?.name;
          if (!g.assigned) return null;
          if (!g.present) return { text: "–", fill: "var(--panel-2)", light: false, tip: [t("faltou"), who ?? "", col.long] };
          const v = valueOf(g);
          const rel = mx > mn ? (v - mn) / (mx - mn) : 0.5;
          const level = costLevel(costPoints(v));
          return {
            text: isC ? pts(v) : num(v / 1000, 1),
            fill: abs ? COST_FILL[level] : shade(0.06 + rel * 0.94),
            light: abs ? level > 2 : rel > 0.5,
            tip: tip(g, col, who),
          };
        }}
      />
    );
    if (!abs)
      legend = (
        <span className="inline-flex items-center gap-1 text-xs text-mute">
          {isC ? t("custo") : "km"} · {t("menos")}
          {[0.06, 0.3, 0.53, 0.76, 1].map((x) => (
            <i key={x} className="inline-block size-2.5 rounded-sm" style={{ background: shade(x) }} />
          ))}
          {t("mais")}
        </span>
      );
  } else if (present.length && one) {
    const stack = (colId: string) => {
      const g = aggOf(one.id, colId);
      if (!isC) return [{ key: "m", value: g.metres, fill: ZONE_FILL.A2 }];
      return [
        ...ZONES.map(([z]) => ({ key: z, value: costPoints(g.zones[z]), fill: ZONE_FILL[z] })),
        { key: "gym", value: costPoints(g.gym), fill: GYM_FILL },
        { key: "extra", value: g.extra >= EXTRA_MIN_ML ? costPoints(g.extra) : 0, fill: EXTRA_FILL },
      ];
    };
    const top = Math.max(...cols.map((col) => (isC ? costPoints(aggOf(one.id, col.id).ml) : aggOf(one.id, col.id).metres)));
    const step = isC ? (weekly ? 10 : 2) : weekly ? 5000 : 1000;
    const yMax = Math.max(abs ? 10 : 0, Math.ceil(top / step) * step) || step;
    const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
    const band = abs ? dashboard.costBand.get(one.id) : null;
    chart = (
      <StackedBars
        label={title}
        cols={cols}
        stack={stack}
        yMax={yMax}
        yTicks={ticks}
        yFormat={(v) => (isC ? num(v, 0) : v ? t("{n} mil", { n: num(v / 1000, 0) }) : "0")}
        rightLabels={abs ? COST_LEVELS.map((level, i) => ({ at: i * 2 + 1, text: t(level) })) : undefined}
        band={band ? { lo: costPoints(band.lo), hi: costPoints(band.hi) } : null}
        onCol={weekly ? undefined : onWorkout}
        tip={(colId) => {
          const g = aggOf(one.id, colId);
          const lines = tip(g, colOf.get(colId)!);
          if (!isC) return lines;
          const parts = stack(colId)
            .filter((part) => part.value > 0)
            .reverse()
            .map((part) => `${part.key === "gym" ? t("ginásio") : part.key === "extra" ? t("esforço extra") : t(ZONES.find(([z]) => z === part.key)![1])}: ${num(part.value, 1)}`);
          return [lines[0], lines[1], ...parts, `${metresText(g.metres)} · ${sourceText(g, t)}`, ...(weekly ? [] : [t("clica para abrir este treino")])];
        }}
      />
    );
    const used = ZONES.filter(([z]) => cols.some((col) => aggOf(one.id, col.id).zones[z] > 0));
    legend = (
      <Legend
        items={[
          ...(isC ? used.map(([z, label]) => ({ label: t(label), fill: ZONE_FILL[z] })) : []),
          ...(isC
            ? [
                { label: t("ginásio"), fill: GYM_FILL },
                { label: t("esforço extra"), fill: EXTRA_FILL },
              ]
            : []),
          ...(band ? [{ label: t("o seu normal (20 treinos anteriores)"), fill: "var(--pool-soft)" }] : []),
        ]}
      />
    );
  }

  return (
    <Panel title={title} answer={answer}>
      {isC ? (
        <div className="space-y-2">
          <CostScale coloured={abs && team} />
          <CostNote />
          {weekly ? <p className="text-xs text-mute">{t("Por semana: soma do custo dos treinos dessa semana.")}</p> : null}
        </div>
      ) : (
        <p className="text-xs text-mute">{t("Metros nadados em cada treino, só nos treinos em que o atleta esteve.")}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {costVisible ? (
          <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1" role="group" aria-label={t("Medida")}>
            {(
              [
                ["cost", t("Custo (0 a 10)")],
                ["m", t("Metros")],
              ] as const
            ).map(([value, text]) => (
              <button
                key={value}
                type="button"
                aria-pressed={metric === value}
                onClick={() => setMetric(value)}
                className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${metric === value ? "bg-aqua text-white" : "text-mute hover:text-mist"}`}
              >
                {text}
              </button>
            ))}
          </div>
        ) : null}
        {legend}
      </div>
      {chart}
    </Panel>
  );
}
