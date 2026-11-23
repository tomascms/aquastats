"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { TreinoPaineis } from "@/components/paineis/treino";
import { WorkoutSheet } from "@/components/workouts/workout-sheet";
import { COURSE_LABEL, SHIFT_LABEL, displayTitle, formatDatePt } from "@/lib/labels";
import { actions, useAppState } from "@/lib/store";
import { useT } from "@/i18n/provider";
import { HrChart } from "@/components/heart-rate/hr-chart";
import { sessionFor } from "@/lib/heart-rate";
import { confirmDialog } from "@/lib/confirm";

export default function ViewWorkoutPage() {
  const t = useT();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { athletes, workouts, hrSessions } = useAppState();
  const workout = workouts.find((item) => item.id === params.id);
  const present = workout ? athletes.filter((athlete) => workout.athleteIds.includes(athlete.id)) : [];

  if (!workout) {
    return (
      <div className="py-10 text-center text-mute">
        {t("Treino não encontrado.")}
        <Link href="/coach" className="mt-3 block text-aqua">
          {t("Voltar ao calendário")}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Link href={`/coach?date=${workout.date}`} className="text-sm font-semibold text-pool hover:underline">
        ← {t("Calendário")}
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>{displayTitle(workout.title)}</h1>
          <p className="mt-1 text-sm text-mute">
            {formatDatePt(workout.date)} · {SHIFT_LABEL[workout.shift]}
            {workout.course === "scm" || workout.course === "lcm" ? ` · ${COURSE_LABEL[workout.course]}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/coach/matrix/${workout.id}`} className="btn-primary">
            {t("Registar tempos")}
          </Link>
          <Link href={`/coach/workouts/${workout.id}/edit`} className="btn-ghost">
            {t("Editar")}
          </Link>
        </div>
      </header>

      <WorkoutSheet workout={workout} />
      <Suspense>
        <TreinoPaineis workout={workout} role="coach" />
      </Suspense>
      {present.map((athlete) => {
        const hr = sessionFor(hrSessions, workout.id, athlete.id);
        return hr ? (
          <div key={athlete.id}>
            <p className="mb-1 text-sm font-semibold text-mist">{athlete.name}</p>
            <HrChart session={hr} />
          </div>
        ) : null;
      })}
      <button
        type="button"
        className="min-h-10 rounded-lg px-3 text-sm font-semibold text-coral hover:bg-[#fdecea]"
        onClick={async () => {
          if (!(await confirmDialog({ title: t("Apagar este treino e os tempos?"), confirmLabel: t("Apagar"), destructive: true }))) return;
          void actions.deleteWorkout(workout.id).then(() => router.push(`/coach?date=${workout.date}`));
        }}
      >
        {t("Apagar treino")}
      </button>
    </div>
  );
}
