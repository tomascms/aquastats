"use client";

import { useMemo } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AthleteChips } from "@/components/analise/athlete-chips";
import { HistoryStatus } from "@/components/ui/history-status";
import { useT } from "@/i18n/provider";
import { useScreenPrediction } from "@/lib/ml/rede/use-screen-prediction";
import { useAppState } from "@/lib/store";
import { COST_VISIBLE } from "@/lib/training-cost";
import { adjacentWorkouts, buildDashboard, type Dashboard, sessionId } from "@/lib/training-dashboard";
import type { Workout } from "@/lib/types";
import { TreinoAtleta } from "./treino-atleta";
import { TreinoEquipa } from "./treino-equipa";

const TEAM = "equipa";
// Client only: keeps jsPDF out of the server bundle (the Worker), it loads on click.
const PdfBotoes = dynamic(() => import("./pdf-botoes").then((m) => m.PdfBotoes), { ssr: false });

/** One workout's panels, from data only (no global state), so they can be tested. */
export function TreinoView({
  workout,
  dashboard,
  role,
  athleteId,
  costVisible,
  nav,
  historyFailed = false,
  team = "",
  onAthlete,
}: {
  workout: Workout;
  dashboard: Dashboard;
  role: "coach" | "swimmer";
  athleteId: string | null;
  costVisible: boolean;
  /** The workouts before and after this one for the same group. */
  nav?: { prev: Workout | null; next: Workout | null };
  historyFailed?: boolean;
  /** Club name for the PDF header. */
  team?: string;
  onAthlete?: (id: string | null) => void;
}) {
  const t = useT();
  const base = role === "coach" ? "/coach/workouts" : "/swimmer/workout";
  const present = dashboard.athletes.filter((a) => dashboard.sessions.get(sessionId(a.id, workout.id))?.present);
  const one = athleteId == null ? null : dashboard.athletes.find((a) => a.id === athleteId);
  const step = (to: Workout | null, label: string, mark: string) =>
    to ? (
      <Link href={`${base}/${to.id}`} aria-label={label} title={label} className="btn-ghost min-w-10 justify-center">
        {mark}
      </Link>
    ) : (
      <span aria-hidden className="btn-ghost min-w-10 justify-center opacity-40">
        {mark}
      </span>
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {role === "coach" ? (
          <AthleteChips
            athletes={[{ id: TEAM, name: t("Equipa") }, ...present]}
            selectedId={athleteId ?? TEAM}
            onSelect={(id) => onAthlete?.(id === TEAM ? null : id)}
          />
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-3">
          <PdfBotoes workout={workout} dashboard={dashboard} team={team} only={role === "swimmer" ? athleteId : null} />
          {nav ? (
            <nav aria-label={t("Treinos do mesmo grupo")} className="flex items-center gap-1">
              {step(nav.prev, t("Treino anterior"), "‹")}
              {step(nav.next, t("Treino seguinte"), "›")}
            </nav>
          ) : null}
        </div>
      </div>
      {dashboard.loading ? (
        <p role="status" className="rounded-xl border border-line bg-panel-2 px-3 py-2 text-sm text-mute">
          {historyFailed ? <HistoryStatus empty="" /> : t("A carregar o histórico: o costume e a última vez aparecem quando acabar.")}
        </p>
      ) : null}
      {athleteId == null && role === "coach" ? (
        <TreinoEquipa workout={workout} dashboard={dashboard} costVisible={costVisible} onAthlete={onAthlete} />
      ) : one ? (
        <TreinoAtleta workout={workout} dashboard={dashboard} athlete={one} role={role} costVisible={costVisible} />
      ) : null}
    </div>
  );
}

/** Página Treino (spec 6.2): Equipa or one athlete (in the URL), with the usual and the last time from the history. */
export function TreinoPaineis({ workout, role }: { workout: Workout; role: "coach" | "swimmer" }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const app = useAppState();
  const { athletes, workouts, timeLogs, attendance, historyLoaded, historyError, swimmerId, teamName } = app;
  const athleteId = role === "swimmer" ? swimmerId || null : search.get("atleta") || null;
  const pool = useMemo(
    () => athletes.filter((a) => (role === "swimmer" ? a.id === swimmerId : workout.athleteIds.includes(a.id))),
    [athletes, role, swimmerId, workout.athleteIds],
  );
  const logs = useMemo(() => {
    const ids = new Set(pool.map((a) => a.id));
    return timeLogs.filter((log) => log.workoutId === workout.id && ids.has(log.athleteId) && !log.skipped);
  }, [pool, timeLogs, workout.id]);
  const previsto = useScreenPrediction(app, logs, workout.date, workout.date);
  const dashboard = useMemo(
    () => buildDashboard({ athletes: pool, workouts, timeLogs, attendance, from: workout.date, to: workout.date, group: "", historyLoaded, previsto }),
    [attendance, historyLoaded, pool, previsto, timeLogs, workout.date, workouts],
  );
  const nav = useMemo(() => adjacentWorkouts(workouts, workout), [workouts, workout]);
  return (
    <TreinoView
      workout={workout}
      dashboard={dashboard}
      role={role}
      athleteId={athleteId}
      costVisible={COST_VISIBLE}
      nav={nav}
      historyFailed={historyError}
      team={teamName ?? ""}
      onAthlete={(id) => router.push(id ? `${pathname}?atleta=${id}` : pathname, { scroll: false })}
    />
  );
}
