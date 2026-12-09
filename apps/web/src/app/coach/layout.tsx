"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { CoachShell } from "@/components/shells/coach-shell";
import { useT } from "@/i18n/provider";
import { homeFor } from "@/lib/auth";
import { useRedeSync } from "@/lib/ml/rede/use-rede-sync";
import { useAppState, useAuthBoot } from "@/lib/store";

export default function CoachLayout({ children }: LayoutProps<"/coach">) {
  const router = useRouter();
  const t = useT();
  const app = useAppState();
  const { role } = app;
  const { bootstrapped, bootError } = useAuthBoot();
  // The network model learns from the swum reps: sent from any coach screen once the history is here.
  useRedeSync(app);

  useEffect(() => {
    if (bootstrapped && role !== "coach") router.replace(homeFor(role));
  }, [bootstrapped, role, router]);

  if (!bootstrapped) {
    return <p className="px-5 py-16 text-center text-sm text-mute">{t("A validar sessão…")}</p>;
  }
  if (bootError) {
    return <p className="px-5 py-16 text-center text-sm text-coral">{bootError}</p>;
  }
  if (role !== "coach") {
    return <p className="px-5 py-16 text-center text-sm text-mute">{t("A redirecionar…")}</p>;
  }

  return <CoachShell>{children}</CoachShell>;
}
