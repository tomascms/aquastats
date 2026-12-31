"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AuthFrame } from "@/components/auth/auth-frame";
import { useT, useTDynamic } from "@/i18n/provider";
import { api, formatApiError, type ApiError } from "@/lib/api";

type Consent = { name: string; status: "pending" | "granted" | "withdrawn"; modelHealth?: boolean; token?: string };

/** Opened from the email sent to a parent or guardian of an athlete under 13: authorise, refuse or withdraw. */
export default function GuardianConsentPage() {
  const t = useT();
  const td = useTDynamic();
  const { token: linkToken } = useParams<{ token: string }>();
  // After authorising, the link from the email is used up: the API hands back the one that can withdraw.
  const [token, setToken] = useState(linkToken);
  const [consent, setConsent] = useState<Consent | null>(null);
  // The second question, about the model every team shares: sent with the first answer, then on its own.
  const [modelHealth, setModelHealth] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    // The token goes in the body, never in the URL of a request (URLs end up in logs).
    void api<Consent>("/api/v1/auth/guardian/view", { method: "POST", body: JSON.stringify({ token: linkToken }) })
      .then((view) => {
        setConsent(view);
        setModelHealth(Boolean(view.modelHealth));
      })
      .catch((err) => setError(formatApiError(err as ApiError) || t("Este link já não é válido. Pede um novo ao atleta.")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkToken]);

  async function decide(decision: "grant" | "withdraw" | "model", model = modelHealth) {
    setBusy(true);
    setError("");
    try {
      const next = await api<Consent>("/api/v1/auth/guardian/decide", {
        method: "POST",
        body: JSON.stringify({ token, decision, modelHealth: model }),
      });
      if (next.token) setToken(next.token);
      setConsent(next);
      setModelHealth(Boolean(next.modelHealth));
    } catch (err) {
      setError(formatApiError(err as ApiError) || t("Não foi possível guardar a decisão."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <h1 className="text-3xl font-bold tracking-tight text-mist">{t("Autorização parental")}</h1>
      {consent ? (
        <div className="mt-5 space-y-4 text-sm leading-6 text-mute">
          <p>
            {t("{name} usa a Aquastats, uma app de treino de natação, e indicou-te como responsável parental.", { name: consent.name })}
          </p>
          <p>
            {t("Como tem menos de 13 anos, só guardamos dados de saúde e bem-estar (sono, recuperação e frequência cardíaca) com a tua autorização. Os treinos, tempos e provas registados pelo treinador não dependem disto.")}
          </p>
          <p>
            {t("Podes retirar a autorização a qualquer momento. Ao retirar, apagamos os dados de saúde e bem-estar já guardados.")}{" "}
            <Link href="/privacidade" className="text-sand underline-offset-2 hover:underline">
              {t("Política de privacidade")}
            </Link>
          </p>
          <p className="rounded-lg border border-line bg-aqua-soft px-3 py-3 font-medium text-mist" role="status">
            {consent.status === "granted"
              ? t("Autorização dada.")
              : consent.status === "withdrawn"
                ? t("Sem autorização: não guardamos dados de saúde nem de bem-estar.")
                : t("À espera da tua decisão.")}
          </p>
          {consent.status !== "withdrawn" ? (
            <label className="flex items-start gap-3 leading-5" htmlFor="guardian-model-health">
              <input
                id="guardian-model-health"
                type="checkbox"
                checked={modelHealth}
                disabled={busy}
                onChange={(event) => {
                  if (consent.status === "granted") void decide("model", event.target.checked);
                  else setModelHealth(event.target.checked);
                }}
                className="mt-0.5 h-5 w-5 shrink-0"
              />
              <span>{t("Autorizo também que o sono, o ginásio e a recuperação, sem o nome, ajudem a treinar o modelo que faz as previsões de todas as equipas. É opcional.")}</span>
            </label>
          ) : null}
          {consent.status === "pending" ? (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => void decide("withdraw")} className="btn-ghost h-11">
                {t("Recusar")}
              </button>
              <button type="button" disabled={busy} onClick={() => void decide("grant")} className="btn-primary h-11">
                {t("Autorizar")}
              </button>
            </div>
          ) : consent.status === "granted" ? (
            <button type="button" disabled={busy} onClick={() => void decide("withdraw")} className="btn-ghost h-11 w-full text-coral">
              {t("Retirar autorização")}
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="mt-4 text-sm text-coral" role="alert">
          {td(error)}
        </p>
      ) : null}
    </AuthFrame>
  );
}
