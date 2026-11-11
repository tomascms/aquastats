"use client";

import { useT } from "@/i18n/provider";
import { actions, useAppState } from "@/lib/store";

/** Placeholder while the older history is not there: loading, failed (with retry), or `empty` once it is. */
export function HistoryStatus({ empty }: { empty: string }) {
  const t = useT();
  const { historyLoaded, historyError } = useAppState();
  if (historyLoaded) return <>{empty}</>;
  if (!historyError) return <>{t("A carregar…")}</>;
  return (
    // Callers render this inside a role="status" region, which announces it; a nested alert read it twice.
    <span>
      {t("Não foi possível carregar o histórico.")}{" "}
      <button type="button" className="btn-ghost h-11" onClick={actions.retryHistory}>
        {t("Tentar de novo")}
      </button>
    </span>
  );
}
