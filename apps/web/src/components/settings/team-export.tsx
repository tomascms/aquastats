"use client";

import { attendanceCsv, resultsCsv, workoutsCsv } from "@/lib/csv";
import { todayIso } from "@/lib/dates";
import { downloadText } from "@/lib/race";
import { HistoryStatus } from "@/components/ui/history-status";
import { useAppState } from "@/lib/store";
import { useT } from "@/i18n/provider";

/** CSV exports of the whole season; disabled until the full history is loaded. */
export function TeamExportSection() {
  const t = useT();
  const state = useAppState();
  const files: [string, string, () => string][] = [
    [t("Treinos (CSV)"), "treinos", () => workoutsCsv(state)],
    [t("Provas (CSV)"), "provas", () => resultsCsv(state)],
    [t("Presenças (CSV)"), "presencas", () => attendanceCsv(state)],
  ];
  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="text-lg font-semibold">{t("Exportar dados da equipa")}</h2>
        <p className="mt-1 text-sm text-mute" role="status"><HistoryStatus empty={t("Folhas de cálculo com a época inteira.")} /></p>
      </div>
      {files.map(([label, slug, build]) => (
        <button
          key={slug}
          type="button"
          disabled={!state.historyLoaded}
          onClick={() => downloadText(`aquastats-${slug}-${todayIso()}.csv`, build())}
          className="btn-ghost h-11 w-full"
        >
          {label}
        </button>
      ))}
    </section>
  );
}
