"use client";

import { HeatGrid } from "@/components/charts/heat-grid";
import { useT } from "@/i18n/provider";
import { type Dashboard, sessionId } from "@/lib/training-dashboard";
import type { Athlete } from "@/lib/types";
import { Panel, workoutLabel } from "./texto";

/** Who came and who missed (spec 6.1.6). Team view only, never one athlete's view [dono]. */
export function Presencas({
  dashboard,
  athletes,
  onWorkout,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  onWorkout?: (id: string) => void;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const title = t("Quem esteve e quem faltou?");
  const cols = dashboard.workouts.map((w) => ({ id: w.id, ...workoutLabel(w, dashboard.workouts) }));
  const long = new Map(cols.map((col) => [col.id, col.long]));
  const count = (athleteId: string) => {
    const list = dashboard.workouts.map((w) => dashboard.sessions.get(sessionId(athleteId, w.id))).filter((s) => s != null);
    return { n: list.filter((s) => s.present).length, of: list.length };
  };
  const low = athletes.map((a) => ({ a, ...count(a.id) })).filter((row) => row.of && row.n < row.of * 0.8);
  const answer = low.length ? (
    <>
      {t("Faltaram a mais de 1 em cada 5 treinos:")} <b>{low.map((row) => `${row.a.name} (${t("{a} de {b}", { a: row.n, b: row.of })})`).join(", ")}</b>.{" "}
      {t("Ler os tempos destes atletas com cuidado.")}
    </>
  ) : (
    t("Todos estiveram em pelo menos 4 de cada 5 treinos.")
  );
  return (
    <Panel title={title} answer={answer}>
      <HeatGrid
        label={title}
        min={14}
        rows={athletes.map((a) => ({ id: a.id, label: a.name }))}
        cols={cols}
        onRow={onAthlete}
        onCol={onWorkout}
        rowEnd={(athleteId) => {
          const { n, of } = count(athleteId);
          return t("{a} de {b}", { a: n, b: of });
        }}
        cell={(athleteId, workoutId) => {
          const s = dashboard.sessions.get(sessionId(athleteId, workoutId));
          if (!s) return null;
          const who = athletes.find((a) => a.id === athleteId)?.name ?? "";
          return {
            text: "",
            fill: s.present ? "var(--pool)" : "var(--ink-2)",
            light: true,
            tip: [s.present ? t("esteve") : t("faltou"), who, long.get(workoutId) ?? "", t("clica para abrir este treino")],
          };
        }}
      />
    </Panel>
  );
}
