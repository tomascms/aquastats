"use client";

import { useEffect, useState } from "react";
import { api, formatApiError, type ApiError } from "@/lib/api";
import { actions } from "@/lib/store";
import { useT } from "@/i18n/provider";

export type Consent = "not_required" | "missing" | "pending" | "granted" | "withdrawn" | "health_missing";

/** The athlete's own consent (from 13). "granted" without healthConsent is a guardian's, under 13: not theirs to tick. */
export function showsOwnHealthConsent(consent: Consent, healthConsent: boolean): boolean {
  return consent === "health_missing" || (consent === "granted" && healthConsent);
}

/** Right of access (JSON export) and, for athletes, consent to health data: their own from 13, a guardian's below.
 * `profileSaves`: bumped by the page after the profile is saved, so a birth date just entered is read again. */
export function MyDataSection({ athlete = false, profileSaves = 0 }: { athlete?: boolean; profileSaves?: number }) {
  const t = useT();
  const [consent, setConsent] = useState<Consent>("not_required");
  const [birthKnown, setBirthKnown] = useState(true);
  const [ownConsentGiven, setOwnConsentGiven] = useState(false);
  // The model every team shares: null until known, so nobody sees a choice that is not theirs.
  const [model, setModel] = useState<{ use: boolean; health: boolean } | null>(null);
  const [guardian, setGuardian] = useState("");
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void api<{ consent?: Consent; birthDate?: string | null; healthConsent?: boolean; modelUse?: boolean; modelHealth?: boolean }>("/api/v1/auth/me")
      .then((me) => {
        setConsent(me.consent || "not_required");
        setBirthKnown(Boolean(me.birthDate));
        setOwnConsentGiven(Boolean(me.healthConsent));
        setModel({ use: me.modelUse !== false, health: Boolean(me.modelHealth) });
      })
      .catch(() => undefined);
  }, [profileSaves]);

  async function exportData() {
    setError("");
    try {
      const res = await fetch("/api/v1/auth/export", { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "aquastats-dados.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(t("Não foi possível exportar os dados."));
    }
  }

  async function askGuardian(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api("/api/v1/auth/guardian-consent", { method: "POST", body: JSON.stringify({ guardianEmail: guardian }) });
      setConsent("pending");
      setMessage(t("Pedido enviado. O responsável recebe um email com o link."));
    } catch (err) {
      setError(formatApiError(err as ApiError) || t("Não foi possível enviar o pedido."));
    } finally {
      setBusy(false);
    }
  }

  async function setHealthConsent(grant: boolean) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api("/api/v1/auth/health-consent", { method: "PUT", body: JSON.stringify({ grant }) });
      setConsent(grant ? "granted" : "health_missing");
      setOwnConsentGiven(grant);
      setConfirmWithdraw(false);
      if (!grant) {
        setModel((current) => current && { ...current, health: false }); // the API drops both
        setMessage(t("Autorização retirada. Apagámos o sono, recuperação e frequência cardíaca guardados."));
        void actions.refresh().catch(() => undefined); // the erased wellness and HR leave the screens too
      }
    } catch (err) {
      setError(formatApiError(err as ApiError) || t("Não foi possível guardar a autorização."));
    } finally {
      setBusy(false);
    }
  }

  async function chooseForModel(choice: { use: boolean } | { health: boolean }) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await api<{ modelUse: boolean; modelHealth: boolean }>("/api/v1/auth/model-choices", { method: "PUT", body: JSON.stringify(choice) });
      setModel({ use: saved.modelUse, health: saved.modelHealth });
    } catch (err) {
      setError(formatApiError(err as ApiError) || t("Não foi possível guardar a autorização."));
    } finally {
      setBusy(false);
    }
  }

  const noBirth = athlete && consent === "missing" && !birthKnown;
  const blocked = athlete && !noBirth && (consent === "missing" || consent === "pending" || consent === "withdrawn");
  const ownConsent = athlete && showsOwnHealthConsent(consent, ownConsentGiven);
  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="text-lg font-semibold">{t("Os teus dados")}</h2>
        <p className="mt-1 text-sm text-mute">{t("Descarrega uma cópia de tudo o que a Aquastats guarda sobre ti, em JSON.")}</p>
      </div>
      <button type="button" onClick={() => void exportData()} className="btn-ghost h-11 w-full">
        {t("Exportar os meus dados")}
      </button>
      {noBirth ? (
        <p className="rounded-lg border border-line bg-aqua-soft p-3 text-sm leading-5 text-mist" role="status">
          {t("Indica a tua data de nascimento no perfil. Até lá, não guardamos sono, recuperação nem frequência cardíaca.")}
        </p>
      ) : null}
      {ownConsent ? (
        <div className="space-y-3 rounded-lg border border-line bg-aqua-soft p-3">
          <label className="flex items-start gap-3 text-sm leading-5 text-mist" htmlFor="health-consent">
            <input
              id="health-consent"
              type="checkbox"
              checked={consent === "granted"}
              disabled={busy}
              onChange={(event) => (event.target.checked ? void setHealthConsent(true) : setConfirmWithdraw(true))}
              className="mt-0.5 h-5 w-5 shrink-0"
            />
            <span>
              {t("Autorizo o registo do meu sono, recuperação e frequência cardíaca, visíveis pelos treinadores da minha equipa. Posso retirar a qualquer momento: os dados são apagados.")}
            </span>
          </label>
          {model && ownConsentGiven && !confirmWithdraw ? (
            <label className="flex items-start gap-3 text-sm leading-5 text-mist" htmlFor="model-health">
              <input
                id="model-health"
                type="checkbox"
                checked={model.health}
                disabled={busy}
                onChange={(event) => void chooseForModel({ health: event.target.checked })}
                className="mt-0.5 h-5 w-5 shrink-0"
              />
              <span>{t("Autorizo também que o meu sono, ginásio e recuperação, sem o meu nome, ajudem a treinar o modelo que faz as previsões de todas as equipas. É opcional e posso retirar a qualquer momento.")}</span>
            </label>
          ) : null}
          {confirmWithdraw ? (
            <div className="space-y-2" role="alert">
              <p className="text-sm leading-5 text-mist">
                {t("Retirar apaga já o sono, recuperação e frequência cardíaca guardados. Não dá para desfazer.")}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={busy} onClick={() => setConfirmWithdraw(false)} className="btn-ghost h-11">
                  {t("Cancelar")}
                </button>
                <button type="button" disabled={busy} onClick={() => void setHealthConsent(false)} className="btn-ghost h-11 text-coral">
                  {t("Retirar e apagar")}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      {athlete && model ? (
        <label className="flex items-start gap-3 text-sm leading-5 text-mute" htmlFor="model-use">
          <input
            id="model-use"
            type="checkbox"
            checked={model.use}
            disabled={busy}
            onChange={(event) => void chooseForModel({ use: event.target.checked })}
            className="mt-0.5 h-5 w-5 shrink-0"
          />
          <span>{t("Os meus tempos e treinos, sem o meu nome, ajudam a treinar o modelo que faz as previsões de todas as equipas. Se desligar, deixam de contar a partir da noite seguinte. As minhas previsões continuam.")}</span>
        </label>
      ) : null}
      {blocked ? (
        <form className="space-y-3 rounded-lg border border-line bg-aqua-soft p-3" onSubmit={(event) => void askGuardian(event)}>
          <p className="text-sm leading-5 text-mist" role="status">
            {consent === "pending"
              ? t("À espera da autorização do responsável parental. Até lá, não guardamos sono, recuperação nem frequência cardíaca.")
              : consent === "withdrawn"
                ? t("O responsável parental retirou a autorização. Não guardamos sono, recuperação nem frequência cardíaca.")
                : t("Tens menos de 13 anos: para guardar sono, recuperação e frequência cardíaca, um responsável parental tem de autorizar.")}
          </p>
          <label className="block text-sm">
            {t("Email de um responsável parental")}
            <input type="email" className="field mt-1.5" value={guardian} onChange={(event) => setGuardian(event.target.value)} required />
          </label>
          <button type="submit" disabled={busy} className="btn-primary h-11 w-full">
            {busy ? t("A enviar…") : consent === "missing" ? t("Pedir autorização") : t("Pedir de novo")}
          </button>
        </form>
      ) : null}
      {message ? <p className="text-sm text-mute">{message}</p> : null}
      {error ? (
        <p className="text-sm text-coral" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
