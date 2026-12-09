"use client";

import { useEffect, useMemo, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnaliseTabs } from "@/components/analise/analise-tabs";
import { NoAthletes } from "@/components/analise/athlete-chips";
import { HistoryStatus } from "@/components/ui/history-status";
import { useT } from "@/i18n/provider";
import { addDays, todayIso } from "@/lib/dates";
import { useScreenPrediction } from "@/lib/ml/rede/use-screen-prediction";
import { useAppState } from "@/lib/store";
import { COST_VISIBLE } from "@/lib/training-cost";
import { buildDashboard, type Dashboard } from "@/lib/training-dashboard";
import { Custo } from "./custo";
import { Evolucao } from "./evolucao";
import { Filtros, type FiltrosValue, type Period } from "./filtros";
import { ForaNormal } from "./fora-normal";
import { Presencas } from "./presencas";
import { Resumo } from "./resumo";
import { Series } from "./series";

/** The panels, from data only (no global state), so they can be tested. */
export function AnaliseView({
  dashboard,
  role,
  view,
  weekly,
  costVisible,
  weeks = 4,
  historyFailed = false,
  onWorkout,
  onAthlete,
}: {
  dashboard: Dashboard;
  role: "coach" | "swimmer";
  view: string | null;
  weekly: boolean;
  costVisible: boolean;
  weeks?: number;
  /** The older-history request failed: show the failure and the retry instead of a note that never ends. */
  historyFailed?: boolean;
  onWorkout?: (id: string) => void;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  // The swimmer's account only ever sees their own athlete (spec 5).
  const team = role === "coach" && !view;
  const athletes = view ? dashboard.athletes.filter((a) => a.id === view) : team ? dashboard.athletes : [];
  if (!athletes.length) return <p className="text-sm text-mute">{t("Sem atletas para mostrar.")}</p>;
  const pick = role === "coach" ? onAthlete : undefined;
  return (
    <div className="space-y-4">
      {dashboard.loading ? (
        <p role="status" className="rounded-xl border border-line bg-panel-2 px-3 py-2 text-sm text-mute">
          {historyFailed ? <HistoryStatus empty="" /> : t("A carregar o histórico: os sinais fora do normal aparecem quando acabar.")}
        </p>
      ) : null}
      <Resumo dashboard={dashboard} athletes={athletes} team={team} weeks={weeks} costVisible={costVisible} onAthlete={pick} />
      <Custo dashboard={dashboard} athletes={athletes} team={team} weekly={weekly} costVisible={costVisible} onWorkout={onWorkout} onAthlete={pick} />
      <Series dashboard={dashboard} athletes={athletes} team={team} weekly={weekly} onWorkout={onWorkout} onAthlete={pick} />
      <div id="evolucao">
        <Evolucao dashboard={dashboard} athletes={athletes} team={team} onAthlete={pick} />
      </div>
      {team ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <ForaNormal dashboard={dashboard} athletes={athletes} team costVisible={costVisible} onAthlete={pick} />
          <Presencas dashboard={dashboard} athletes={athletes} onWorkout={onWorkout} onAthlete={pick} />
        </div>
      ) : (
        <ForaNormal dashboard={dashboard} athletes={athletes} team={false} costVisible={costVisible} />
      )}
    </div>
  );
}

const PERIODS: Period[] = [2, 4, 8];

/** Análise de treino (spec 6.1): filters in the URL, one dashboard read per screen. */
export function AnalisePaineis({ role }: { role: "coach" | "swimmer" }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const app = useAppState();
  const { athletes, workouts, timeLogs, attendance, historyLoaded, historyError, swimmerId } = app;
  const asked = Number(search.get("periodo"));
  const period: Period = PERIODS.includes(asked as Period) ? (asked as Period) : 4;
  const weekly = search.get("ver") === "semana";
  const group = role === "coach" ? (search.get("grupo") ?? "") : "";
  const view = role === "swimmer" ? swimmerId || null : search.get("atleta") || null;
  const pool = useMemo(() => (role === "swimmer" ? athletes.filter((a) => a.id === swimmerId) : athletes), [athletes, role, swimmerId]);
  const groups = useMemo(() => [...new Set(pool.map((a) => a.groupName).filter((g): g is string => Boolean(g)))].sort(), [pool]);
  const to = todayIso();
  const from = addDays(to, -7 * period + 1);

  // The predicted comparison (spec §6.7): the athlete panel's, or the team grid's "vs previsto" (the athletes on screen).
  const logs = useMemo(() => {
    const ids = new Set(view ? [view] : pool.filter((a) => !group || a.groupName === group).map((a) => a.id));
    const inRange = new Set(workouts.filter((w) => w.date >= from && w.date <= to).map((w) => w.id));
    return timeLogs.filter((log) => ids.has(log.athleteId) && inRange.has(log.workoutId) && !log.skipped);
  }, [from, group, pool, timeLogs, to, view, workouts]);
  const previsto = useScreenPrediction(app, logs, from, to, view ?? undefined);

  const dashboard = useMemo(
    () =>
      buildDashboard({
        athletes: view ? pool.filter((a) => a.id === view) : pool,
        workouts,
        timeLogs,
        attendance,
        from,
        to,
        group: view ? "" : group,
        historyLoaded,
        previsto,
      }),
    [attendance, from, group, historyLoaded, pool, previsto, timeLogs, to, view, workouts],
  );

  // "Ver evolução" on the profile lands here with vista=evolucao: go to that panel once, after the history is in
  // (the panels above it grow while it loads).
  const toEvolution = search.get("vista") === "evolucao";
  const scrolled = useRef(false);
  useEffect(() => {
    if (!toEvolution || scrolled.current || (dashboard.loading && !historyError)) return;
    scrolled.current = true;
    document.getElementById("evolucao")?.scrollIntoView({ block: "start" });
  }, [toEvolution, dashboard.loading, historyError]);

  function go(next: Partial<FiltrosValue>) {
    const value = { period, weekly, group, view, ...next };
    const params = new URLSearchParams();
    if (value.period !== 4) params.set("periodo", String(value.period));
    if (value.weekly) params.set("ver", "semana");
    if (role === "coach" && value.group) params.set("grupo", value.group);
    if (role === "coach" && value.view) params.set("atleta", value.view);
    const query = params.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>{t("Análise de treino")}</h1>
          <p className="mt-1 text-sm text-mute">{role === "swimmer" ? t("Como correu cada treino e se estás a melhorar.") : t("Como correu cada treino e se o atleta está a melhorar.")}</p>
        </div>
        <div className="w-full max-w-md">
          <AnaliseTabs role={role} />
        </div>
      </header>
      {!pool.length ? (
        <NoAthletes />
      ) : (
        <>
          <Filtros
            role={role}
            period={period}
            weekly={weekly}
            group={group}
            groups={groups}
            view={view}
            athletes={group ? pool.filter((a) => a.groupName === group) : pool}
            onChange={go}
          />
          <AnaliseView
            dashboard={dashboard}
            role={role}
            view={view}
            weekly={weekly}
            costVisible={COST_VISIBLE}
            weeks={period}
            historyFailed={historyError}
            onWorkout={(id) => router.push(role === "coach" ? `/coach/workouts/${id}` : `/swimmer/workout/${id}`)}
            onAthlete={(id) => go({ view: id })}
          />
        </>
      )}
    </div>
  );
}
