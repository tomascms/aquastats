"use client";

import { useEffect, useMemo, useState } from "react";
import { HistoryStatus } from "@/components/ui/history-status";
import { useT } from "@/i18n/provider";
import { api } from "@/lib/api";
import { weekdayIndexMonday } from "@/lib/dates";
import { PROMOTION_MIN_REPS, PROMOTION_MIN_WEEKS, type LedgerEntry } from "@/lib/ml/ledger";
import { PILOT, PILOT_DOC, pilotHeadline, pilotReport, type Measure } from "@/lib/ml/pilot-report";
import { useAppState } from "@/lib/store";

/*
 * Internal report of the rede@1.0 pilot (criteria D1–D5 of docs/ml/piloto-rede-pre-registo.md): no menu link, shown only to the
 * user ids in NEXT_PUBLIC_ML_REPORT_USERS. That is only a UI gate: the data stay behind the API and RLS
 * (the viewer must be a coach of the pilot team). D0 comes from the build (NEXT_PUBLIC_ML_PILOT_D0), so the
 * blind rule cannot be moved from the page.
 */
const REPORT_USERS = (process.env.NEXT_PUBLIC_ML_REPORT_USERS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
const D0 = process.env.NEXT_PUBLIC_ML_PILOT_D0 ?? "";
/** GET /api/v1/predictions returns at most this many rows, newest first (apps/api predictions.py). */
const LEDGER_CAP = 20000;

const num = (value: number | null, digits = 2) => (value == null || !Number.isFinite(value) ? "—" : value.toFixed(digits));

export default function PilotReportPage() {
  const t = useT();
  const { athletes, workouts, timeLogs, historyLoaded, teamName } = useAppState();
  const [userId, setUserId] = useState<string | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [error, setError] = useState<"ledger" | "cap" | "date" | null>(null);
  const allowed = userId != null && REPORT_USERS.includes(userId);
  const validD0 = /^\d{4}-\d{2}-\d{2}$/.test(D0) && weekdayIndexMonday(D0) === 0;
  const athleteIds = athletes.map((athlete) => athlete.id).join(",");

  useEffect(() => {
    void api<{ id: string }>("/api/v1/auth/me")
      .then((me) => setUserId(me.id))
      .catch(() => setUserId(""));
  }, []);

  // The blind gate runs on the server's day (UTC, from the Date header), not on the browser clock.
  useEffect(() => {
    if (!allowed) return;
    void fetch("/api/ml-config", { cache: "no-store" })
      .then((response) => setToday(new Date(response.headers.get("date") ?? "").toISOString().slice(0, 10)))
      .catch(() => setError("date"));
  }, [allowed]);

  // One request per pilot athlete since D0, and none may reach the API cap: a cut answer would drop the
  // oldest weeks of the evaluation without a word (pre-registration §3).
  useEffect(() => {
    if (!allowed || !validD0 || !historyLoaded) return;
    const ids = athleteIds ? athleteIds.split(",") : [];
    void Promise.all(ids.map((id) => api<LedgerEntry[]>(`/api/v1/predictions?since=${D0}&athleteId=${id}`)))
      .then((lists) => (lists.some((list) => list.length >= LEDGER_CAP) ? setError("cap") : setLedger(lists.flat())))
      .catch(() => setError("ledger"));
  }, [allowed, validD0, historyLoaded, athleteIds]);

  const report = useMemo(
    () => (ledger && today && historyLoaded ? pilotReport({ d0: D0, today, athletes, workouts, timeLogs, entries: ledger }) : null),
    [athletes, historyLoaded, ledger, timeLogs, today, workouts],
  );
  if (userId == null) return <p className="text-sm text-mute">{t("A carregar…")}</p>;
  if (!allowed) return <p className="text-sm text-mute">{t("Página não disponível.")}</p>;
  if (!validD0) return <p className="text-sm text-mute">{t("D0 do piloto por fixar (NEXT_PUBLIC_ML_PILOT_D0, uma segunda-feira).")}</p>;
  if (error) {
    const message = {
      ledger: t("Não foi possível carregar o ledger."),
      cap: t("O ledger de um atleta chegou ao limite de {cap} linhas da API: o relatório não se calcula.", { cap: LEDGER_CAP }),
      date: t("Não foi possível obter a data do servidor."),
    }[error];
    return <p className="text-sm text-coral">{message}</p>;
  }
  if (!report) {
    return (
      <p className="text-sm text-mute" role="status">
        <HistoryStatus empty={t("A carregar…")} />
      </p>
    );
  }

  const { sufficiency: s, measures: m } = report;
  const criterionLabel: Record<string, string> = {
    D1: t("D1 erro médio do dia"),
    D2: t("D2 cobertura do intervalo de 80 %"),
    D3: t("D3 alertas persistentes"),
    D4: t("D4 atletas com viés acima do limite"),
    D5: t("D5 maior viés de uma zona de intensidade"),
  };
  const describe = (item: Measure) =>
    t("{n} reps · erro médio {mape}% · CRPS {crps} · cobertura {coverage}", { n: item.n, mape: num(item.mapePct), crps: num(item.crpsPct, 3), coverage: num(item.coverage) });

  return (
    <div className="space-y-5">
      <header>
        <h1>{t("Piloto da rede (relatório interno)")}</h1>
        <p className="mt-1 text-sm text-mute">{t("Equipa: {name}", { name: teamName || "—" })}</p>
        <p className="mt-1 text-sm text-mute">
          {t("D0 {d0} · avaliação desde {e0} · olhar 1 a {look1} · olhar 2 a {look2}", { d0: D0, e0: report.e0, look1: report.lookDates[0], look2: report.lookDates[1] })}
        </p>
        <p className="mt-1 text-sm font-semibold">
          {pilotHeadline(report, t)}
        </p>
      </header>

      <section className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full text-sm">
          <thead className="bg-panel-2 text-xs text-mute">
            <tr>
              {[t("Semana"), t("Início"), t("Reps com tempo"), t("Reps com previsão"), t("Previstas"), t("Válida"), t("Gravadas pela rede"), t("Gravadas pela base")].map((label) => (
                <th key={label} className="px-3 py-2 text-left font-semibold">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.weeks.map((week) => (
              <tr key={week.week} className="border-t border-line">
                <td className="px-3 py-1.5">{week.week <= PILOT.rodagemWeeks ? `${week.week} (${t("rodagem")})` : week.week}</td>
                <td className="px-3 py-1.5 font-mono">{week.start}</td>
                <td className="px-3 py-1.5 font-mono">{week.timedReps}</td>
                <td className="px-3 py-1.5 font-mono">{week.reps}</td>
                <td className="px-3 py-1.5 font-mono">{week.timedReps ? `${Math.round((week.reps / week.timedReps) * 100)}%` : "—"}</td>
                <td className="px-3 py-1.5">{week.week <= PILOT.rodagemWeeks ? "—" : week.valid ? t("Sim") : t("Não")}</td>
                <td className="px-3 py-1.5 font-mono">{week.rede}</td>
                <td className="px-3 py-1.5 font-mono">{week.base}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-mute">{t("Suficiência ({from} a {to})", { from: s.from, to: s.to })}</h2>
        <ul className="mt-2 space-y-1 font-mono">
          <li>S1 {t("reps")}: {s.reps} / {PROMOTION_MIN_REPS} {s.s1 ? "✓" : "✗"}</li>
          <li>S2 {t("semanas válidas")}: {s.validWeeks} / {PROMOTION_MIN_WEEKS} {s.s2 ? "✓" : "✗"}</li>
          <li>S3 {t("atletas com ≥ 20 reps")}: {s.athletes} / {PILOT.minAthletes} {s.s3 ? "✓" : "✗"}</li>
        </ul>
      </section>

      {m ? (
        <section className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-mute">{t("Critérios ({doc})", { doc: PILOT_DOC.path })}</h2>
          <ul className="mt-2 space-y-1 font-mono">
            {m.criteria.map((item) => (
              <li key={item.id}>
                {criterionLabel[item.id]}: {num(item.value, 3)} {item.met ? "✓" : "✗"}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {m ? (
        <section className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-mute">{t("Medidas")}</h2>
          <ul className="mt-2 space-y-1 font-mono">
            <li>{t("Todas as previsões")}: {describe(m.total)}</li>
            <li>{t("Só as da rede")}: {describe(m.camadaRede)}</li>
            <li>{t("Alertas persistentes")}: {m.alerts.join(", ") || "—"}</li>
            <li>
              {t("Viés por zona de intensidade")}: {m.series.map((group) => `${group.zone} ${num(group.biasPct)}% (${group.reps}${group.judged ? "" : ", " + t("só relatado")})`).join(" · ") || "—"}
            </li>
            <li>
              {m.subgroups.map((group) => `${group.dimension} ${group.value}: ${num(group.mapePct)}% (${group.reps}${group.judged ? "" : ", " + t("só relatado")})`).join(" · ") || "—"}
            </li>
          </ul>
        </section>
      ) : null}
    </div>
  );
}
