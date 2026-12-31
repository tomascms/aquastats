"use client";

import Link from "next/link";
import { useState } from "react";
import { useT } from "@/i18n/provider";
import { actions, useAppState } from "@/lib/store";
import { toast } from "@/lib/toast";

/**
 * What the terms promise when they change (§9): say what is new and ask for the new version. It blocks nothing, and the
 * timing matrix has no shell, so nobody meets it at the pool. The text goes with TERMS_VERSION (apps/api, privacy.py).
 */
export function NewTerms() {
  const t = useT();
  const { newTerms } = useAppState();
  const [busy, setBusy] = useState(false);
  if (!newTerms) return null;

  async function accept() {
    setBusy(true);
    try {
      await actions.acceptTerms();
    } catch (error) {
      toast.error(t("Não foi possível guardar."), error instanceof Error ? error.message : undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mb-5 p-4 sm:p-5" aria-labelledby="new-terms">
      <h2 id="new-terms" className="text-lg font-semibold text-mist">
        {t("Novos termos e política de privacidade")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-mute">
        {t("Desde 1 de janeiro de 2027, os tempos e os treinos de todas as equipas, sem nomes, ajudam a treinar um só modelo de previsão. Cada atleta pode opor-se nas Definições.")}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button type="button" className="btn-primary h-11" disabled={busy} onClick={() => void accept()}>
          {busy ? t("A guardar…") : t("Li e aceito")}
        </button>
        <Link href="/termos" target="_blank" className="text-sm text-sand underline-offset-2 hover:underline">
          {t("Termos")}
        </Link>
        <Link href="/privacidade" target="_blank" className="text-sm text-sand underline-offset-2 hover:underline">
          {t("Privacidade")}
        </Link>
      </div>
    </section>
  );
}
