"use client";

import { useT } from "@/i18n/provider";
import type { Athlete } from "@/lib/types";

export type Period = 2 | 4 | 8;
export type FiltrosValue = { period: Period; weekly: boolean; group: string; view: string | null };

const PERIODS: Period[] = [2, 4, 8];

export function Seg<V extends string | number | boolean>({ label, value, options, onChange }: { label: string; value: V; options: [V, string][]; onChange: (value: V) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-mute">{label}</span>
      <div className="inline-flex gap-1 rounded-xl border border-line bg-panel p-1" role="group" aria-label={label}>
        {options.map(([option, text]) => (
          <button
            key={String(option)}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${value === option ? "bg-aqua text-white" : "text-mute hover:text-mist"}`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One row above the panels (spec 5): period, day or week, group and view — the last two only for the coach. */
export function Filtros({
  role,
  period,
  weekly,
  group,
  groups,
  view,
  athletes,
  onChange,
}: FiltrosValue & { role: "coach" | "swimmer"; groups: string[]; athletes: Athlete[]; onChange: (next: Partial<FiltrosValue>) => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <Seg label={t("Período")} value={period} options={PERIODS.map((n) => [n, t("{n} semanas", { n })])} onChange={(next) => onChange({ period: next })} />
      <Seg
        label={t("Ver por")}
        value={weekly}
        options={[
          [false, t("Dia")],
          [true, t("Semana")],
        ]}
        onChange={(next) => onChange({ weekly: next })}
      />
      {role === "coach" ? (
        <>
          {groups.length > 1 ? (
            <select className="field max-w-48 py-1.5" aria-label={t("Grupo")} value={group} onChange={(event) => onChange({ group: event.target.value, view: null })}>
              <option value="">{t("Todos os grupos")}</option>
              {groups.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
          <select className="field max-w-56 py-1.5" aria-label={t("Vista")} value={view ?? ""} onChange={(event) => onChange({ view: event.target.value || null })}>
            <option value="">{t("Equipa")}</option>
            {athletes.map((athlete) => (
              <option key={athlete.id} value={athlete.id}>
                {athlete.name}
              </option>
            ))}
          </select>
        </>
      ) : null}
    </div>
  );
}
