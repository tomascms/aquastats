"use client";

import { Fragment, type ReactNode } from "react";
import { intlLocale } from "@/i18n";
import type { useT } from "@/i18n/provider";
import { weekdayIndexMonday, WEEKDAYS } from "@/lib/dates";
import { SHIFT_LABEL } from "@/lib/labels";
import type { Flag } from "@/lib/normal-band";
import { COST_LEVELS, costLevel, costPoints } from "@/lib/training-cost";
import type { Workout } from "@/lib/types";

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

export function flagText(flag: Flag, t: T): string {
  if (flag.metric === "sleep") return t("sono {v} h", { v: num(flag.value, 1) });
  if (flag.metric === "recovery") return t("recuperação {v}", { v: num(flag.value, 0) });
  if (flag.metric === "cost") return t("custo {v}", { v: pts(flag.value) });
  return t("{v} % das repetições mais lentas", { v: num(flag.value, 0) });
}

/** The flags the screen may show: the cost ones only while the cost is visible (spec 6.5.5). */
export const visibleFlags = (flags: Flag[] | undefined, costVisible: boolean) => (flags ?? []).filter((flag) => costVisible || flag.metric !== "cost");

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
