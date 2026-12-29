"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AuthFrame } from "@/components/auth/auth-frame";
import { PasswordStrength } from "@/components/ui/password-strength";
import { api, formatApiError, type ApiError } from "@/lib/api";
import { useKeepTyped } from "@/lib/keep-typed";
import { safeNext } from "@/lib/safe-next";
import { useT } from "@/i18n/provider";

export default function ResetPage() {
  const t = useT();
  const { token } = useParams<{ token: string }>();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const passwordRef = useRef<HTMLInputElement>(null);
  useKeepTyped(passwordRef, setPassword);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ next: string }>("/api/v1/auth/reset", {
        method: "POST",
        body: JSON.stringify({ token, password }),
      });
      window.location.assign(safeNext(result.next, "/entrar"));
    } catch (err) {
      setError(formatApiError(err as ApiError) || t("Não foi possível gravar a nova palavra-passe."));
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <h1 className="text-2xl font-semibold tracking-tight">{t("Nova palavra-passe")}</h1>
      <form className="mt-6 space-y-3" onSubmit={(event) => void submit(event)}>
        <label className="block text-sm" htmlFor="reset-password">
          {t("Palavra-passe")}
          <input
            ref={passwordRef}
            id="reset-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="field mt-1.5"
            autoComplete="new-password"
            minLength={12}
            required
          />
        </label>
        <PasswordStrength password={password} />
        {error && (
          <p className="text-sm text-coral" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="btn-primary h-10 w-full">
          {busy ? t("A gravar…") : t("Guardar")}
        </button>
      </form>
      <p className="mt-4 text-sm">
        <Link href="/entrar" className="text-mute hover:text-mist">
          {t("Voltar")}
        </Link>
      </p>
    </AuthFrame>
  );
}
