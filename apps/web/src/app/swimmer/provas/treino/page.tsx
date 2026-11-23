"use client";

import { Suspense } from "react";
import { AnalisePaineis } from "@/components/paineis/analise";
import { useT } from "@/i18n/provider";

export default function SwimmerTreinoAnalisePage() {
  const t = useT();
  return (
    <Suspense fallback={<p className="text-sm text-mute">{t("A carregar análise de treino…")}</p>}>
      <AnalisePaineis role="swimmer" />
    </Suspense>
  );
}
