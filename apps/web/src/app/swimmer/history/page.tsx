"use client";

import Link from "next/link";
import { useMemo } from "react";
import { swimClock } from "@/components/analise/coach-text";
import { HistoryStatus } from "@/components/ui/history-status";
import { displayTitle, formatDatePt } from "@/lib/labels";
import { useAppState } from "@/lib/store";
import { annotateTrainingReps, isPlausibleRep, type TrainingRep } from "@/lib/training-context";
import { useT } from "@/i18n/provider";

/** The session's main set: the timed set (not easy swimming) with the most metres. Never a "best" across distances. */
function mainSet(rows: TrainingRep[]): { label: string; meanS: number } | null {
  const sets = new Map<string, TrainingRep[]>();
  for (const r of rows) if (r.intensity !== "SUAVE") sets.set(`${r.blockId}|${r.segmentIndex}|${r.round}`, [...(sets.get(`${r.blockId}|${r.segmentIndex}|${r.round}`) ?? []), r]);
  const best = [...sets.values()].sort((a, b) => b.length * b[0].distanceM - a.length * a[0].distanceM)[0];
  if (!best) return null;
  return { label: `${best.length}×${best[0].distanceM} ${best[0].intensity}`, meanS: best.reduce((a, r) => a + r.timeS, 0) / best.length };
}

export default function SwimmerHistoryPage() {
  const t = useT();
  const { athletes, swimmerId, workouts, timeLogs, historyLoaded } = useAppState();
  const me = athletes.find((athlete) => athlete.id === swimmerId) ?? athletes[0];
  const mine = timeLogs.filter((log) => log.athleteId === me?.id);
  const rowsByWorkout = useMemo(() => {
    const out = new Map<string, TrainingRep[]>();
    if (!me) return out;
    for (const r of annotateTrainingReps(workouts, timeLogs, me.id).filter(isPlausibleRep)) out.set(r.workoutId, [...(out.get(r.workoutId) ?? []), r]);
    return out;
  }, [me, workouts, timeLogs]);

  const hasTimes = workouts.some((workout) => mine.some((log) => log.workoutId === workout.id));

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">{t("Os meus tempos")}</h1>
      {!hasTimes && !historyLoaded ? (
        <p className="text-sm text-mute" role="status"><HistoryStatus empty="" /></p>
      ) : !hasTimes ? (
        <section className="rounded-2xl border border-dashed border-line-strong bg-panel px-6 py-12 text-center">
          <p className="font-display text-2xl font-bold">{t("Ainda sem tempos de treino")}</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-mute">
            {t("Quando o treinador registar os teus tempos num treino, aparecem aqui, com a média da tua série principal.")}
          </p>
        </section>
      ) : (
        <ul className="space-y-2">
          {workouts.map((workout) => {
            const logs = mine.filter((log) => log.workoutId === workout.id);
            if (!logs.length) return null;
            const main = mainSet(rowsByWorkout.get(workout.id) ?? []);
            return (
              <li key={workout.id}>
                <Link href={`/swimmer/workout/${workout.id}`} className="block rounded-2xl border border-line bg-panel p-4">
                  <p className="text-lg font-semibold">{displayTitle(workout.title)}</p>
                  <p className="text-xs text-mute">
                    {formatDatePt(workout.date)} · {t("{count} tempos", { count: logs.length })}
                    {main ? ` · ${t("série principal {set}, média {time}", { set: main.label, time: swimClock(main.meanS) })}` : ""}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
