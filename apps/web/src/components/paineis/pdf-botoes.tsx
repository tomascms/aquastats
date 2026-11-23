"use client";

import { useState } from "react";
import { useT } from "@/i18n/provider";
import type { Dashboard } from "@/lib/training-dashboard";
import type { Workout } from "@/lib/types";

/** "PDF do plano" and "PDF dos tempos" (spec 6.4); the library loads only on click. `only` = the swimmer's own id. */
export function PdfBotoes({ workout, dashboard, team, only }: { workout: Workout; dashboard: Dashboard; team: string; only: string | null }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const group = (workout.groups ?? []).join(", ");
  const header = { team, group };

  async function save(make: () => Promise<{ blob: Blob; name: string }>) {
    setBusy(true);
    setFailed(false);
    try {
      const { blob, name } = await make();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const plan = () =>
    save(async () => {
      const { planFileName, planPdf } = await import("@/lib/pdf/plan-pdf");
      return { blob: await planPdf(workout, header), name: planFileName(workout, group) };
    });
  const times = () =>
    save(async () => {
      const { timesFileName, timesPdf, timesTables } = await import("@/lib/pdf/times-pdf");
      const sessions = [...dashboard.sessions.values()];
      const who = only ? (dashboard.athletes.find((a) => a.id === only)?.name ?? "") : group;
      return { blob: await timesPdf(workout, timesTables(workout, sessions, dashboard.athletes, only), header), name: timesFileName(workout, who) };
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-ghost" disabled={busy} onClick={plan}>
        {t("PDF do plano")}
      </button>
      {/* While the history loads the marks (faster / slower) can still change. */}
      <button type="button" className="btn-ghost" disabled={busy || dashboard.loading} onClick={times}>
        {t("PDF dos tempos")}
      </button>
      {failed ? (
        <span role="alert" className="text-sm text-coral">
          {t("Não foi possível criar o PDF.")}
        </span>
      ) : null}
    </div>
  );
}
