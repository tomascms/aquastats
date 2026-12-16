"use client";

import { Fragment, type ReactNode } from "react";
import { intlLocale, type MessageKey } from "@/i18n";
import type { useT } from "@/i18n/provider";
import { weekdayIndexMonday, WEEKDAYS, weekStartMonday } from "@/lib/dates";
import { formatDistance } from "@/lib/distances";
import { SHIFT_LABEL } from "@/lib/labels";
import type { RepState } from "@/lib/explained-times";
import type { Flag, MetricKey } from "@/lib/normal-band";
import { formatSendOff } from "@/lib/send-off";
import { INTENSITY_LABEL } from "@/lib/set";
import { COST_LEVELS, costLevel, costPoints } from "@/lib/training-cost";
import type { SetRead } from "@/lib/training-dashboard";
import type { Intensity, Workout } from "@/lib/types";

/* Wording shared by the training dashboards: numbers, workout labels, signals. */

export type T = ReturnType<typeof useT>;

export const num = (value: number, digits = 1) =>
  new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
/** Cost shown as points with one decimal ("7,7"). */
export const pts = (ml: number) => num(costPoints(ml), 1);
export const levelName = (ml: number, t: T) => t(COST_LEVELS[costLevel(costPoints(ml))]);
export const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

/** "Ter 17/11", plus "manhã"/"tarde" when that day has two workouts (spec 6.10). */
export function workoutLabel(workout: Workout, all: Workout[]): { label: string; sub?: string; long: string } {
  const two = all.some((other) => other.id !== workout.id && other.date === workout.date);
  const shift = two ? SHIFT_LABEL[workout.shift].toLowerCase() : undefined;
  const long = `${WEEKDAYS[weekdayIndexMonday(workout.date)]} ${dayMonth(workout.date)}${shift ? ` ${shift}` : ""}`;
  return { label: dayMonth(workout.date), sub: shift, long };
}

/** Columns of the Dia / Semana views: one per workout, or one per week (by its Monday). */
export type Col = { id: string; label: string; sub?: string; long: string; workouts: Workout[] };
export function columns(workouts: Workout[], weekly: boolean, t: T): Col[] {
  if (!weekly) return workouts.map((w) => ({ id: w.id, ...workoutLabel(w, workouts), workouts: [w] }));
  const weeks = new Map<string, Workout[]>();
  for (const w of workouts) {
    const monday = weekStartMonday(w.date);
    weeks.set(monday, [...(weeks.get(monday) ?? []), w]);
  }
  return [...weeks].map(([monday, list]) => ({ id: monday, label: dayMonth(monday), long: t("semana de {d}", { d: dayMonth(monday) }), workouts: list }));
}

/** "4×100 A2 a 1'30": a kind of set as the coach writes it. */
export function setName(set: { reps: number; distanceM: number; intensity: Intensity; restSeconds: number | null }, t: T): string {
  const base = `${set.reps}×${formatDistance(set.distanceM)} ${INTENSITY_LABEL[set.intensity] || set.intensity}`;
  return set.restSeconds == null ? base : `${base} ${t("a {time}", { time: formatSendOff(set.restSeconds) })}`;
}

/** What a set is compared with (spec §6.7): the athlete's usual or the predicted range. */
export type Vs = "habitual" | "previsto";
const READ: Record<Vs, Record<RepState | "none", MessageKey>> = {
  habitual: {
    faster: "{a} de {b} mais rápidas do que costuma",
    slower: "{a} de {b} mais lentas do que costuma",
    normal: "dentro do habitual",
    none: "ainda sem habitual para comparar",
  },
  previsto: {
    faster: "{a} de {b} mais rápidas do que o previsto",
    slower: "{a} de {b} mais lentas do que o previsto",
    normal: "dentro do previsto",
    none: "sem previsão",
  },
};

/** "1 de 4 mais lentas do que costuma, 1 saída atrasada": one athlete's read of one main set. */
export function readSetBody(set: SetRead, t: T, vs: Vs = "habitual"): string {
  const prev = vs === "previsto";
  const state = prev ? (set.statePrevisto ?? null) : set.state;
  const read = state ? t(READ[vs][state], { a: set.cells.filter((cell) => (prev ? cell.vsPrevisto : cell.state) === state).length, b: set.cells.length }) : t(READ[vs].none);
  const late = set.cells.filter((cell) => cell.late).length;
  return `${read}${!late ? "" : late === 1 ? t(", 1 saída atrasada") : t(", {n} saídas atrasadas", { n: late })}`;
}
/** "4×100 A2 a 1'30: 1 de 4 mais lentas do que costuma, 1 saída atrasada". */
export const readSet = (set: SetRead, t: T, vs: Vs = "habitual") => `${setName(set, t)}: ${readSetBody(set, t, vs)}`;

/** "+3,0 %" / "−2,1 %" (true minus sign). */
export const signedPct = (pct: number) => `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${num(Math.abs(pct), 1)} %`;

export function flagText(flag: Flag, t: T): string {
  return `${flagValue(flag, t)} (${dayMonth(flag.date)})`;
}

function flagValue(flag: Flag, t: T): string {
  if (flag.metric === "sleep") return t("sono {v} h", { v: num(flag.value, 1) });
  if (flag.metric === "recovery") return t("recuperação {v}", { v: num(flag.value, 0) });
  if (flag.metric === "cost") return t("custo {v}", { v: pts(flag.value) });
  return t("{v} % das repetições mais lentas", { v: num(flag.value, 0) });
}

/** The flags the screen may show: the cost ones only while the cost is visible (spec 6.5.5). */
export const visibleFlags = (flags: Flag[] | undefined, costVisible: boolean) => (flags ?? []).filter((flag) => costVisible || flag.metric !== "cost");

/** Whether any measure this viewer sees has enough values for a normal; without one, say so instead of "within normal". */
export const hasNormal = (judged: MetricKey[] | undefined, costVisible: boolean) => (judged ?? []).some((metric) => costVisible || metric !== "cost");

/** A name or a date inside a sentence that opens something; plain text when there is nothing to open. */
export function Lnk({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  if (!onClick) return <b>{children}</b>;
  return (
    <button type="button" onClick={onClick} className="font-semibold text-pool underline decoration-dotted underline-offset-2 hover:text-aqua">
      {children}
    </button>
  );
}

export function joinNodes(nodes: ReactNode[], separator = ", "): ReactNode {
  return nodes.map((node, i) => (
    <Fragment key={i}>
      {i ? separator : null}
      {node}
    </Fragment>
  ));
}

export function Panel({ title, answer, children }: { title: ReactNode; answer?: ReactNode; children?: ReactNode }) {
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {answer ? <p className="text-[0.95rem] leading-relaxed text-mist">{answer}</p> : null}
      {children}
    </section>
  );
}
