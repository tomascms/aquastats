"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { COURSE_LABEL, SHIFT_LABEL, displayTitle } from "@/lib/labels";
import { useAppState } from "@/lib/store";
import { IconBack } from "@/components/ui/icons";
import { TreinoPaineis } from "@/components/paineis/treino";
import { WorkoutSheet } from "@/components/workouts/workout-sheet";
import { useT } from "@/i18n/provider";
import { HrAttach } from "@/components/heart-rate/hr-attach";
import { HrChart } from "@/components/heart-rate/hr-chart";
import { sessionFor } from "@/lib/heart-rate";

export default function SwimmerWorkoutPage() {
  const t = useT();
  const params = useParams<{ id: string }>();
  const { athletes, swimmerId, workouts, hrSessions } = useAppState();
  const me = athletes.find((athlete) => athlete.id === swimmerId) ?? athletes[0];
  const workout = workouts.find((item) => item.id === params.id) ?? workouts[0];

  if (!workout || !me) return null;
  const hr = sessionFor(hrSessions, workout.id, me.id);

  return (
    <div className="space-y-4">
      <Link href="/swimmer" className="inline-flex items-center gap-1 text-sm text-mute">
        <IconBack className="h-4 w-4" />
        {t("Voltar")}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{displayTitle(workout.title)}</h1>
      <p className="text-sm text-mute">
        {SHIFT_LABEL[workout.shift]}
        {workout.course === "scm" || workout.course === "lcm" ? ` · ${COURSE_LABEL[workout.course]}` : ""} ·{" "}
        {t("só os teus parciais")}
      </p>
      <WorkoutSheet workout={workout} />
      <Suspense>
        <TreinoPaineis workout={workout} role="swimmer" />
      </Suspense>
      <HrAttach athleteId={me.id} workoutId={workout.id} session={hr} />
      {hr ? <HrChart session={hr} /> : null}
    </div>
  );
}
