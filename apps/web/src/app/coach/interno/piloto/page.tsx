"use client";

import { useEffect, useMemo, useState } from "react";
import { HistoryStatus } from "@/components/ui/history-status";
import { useT } from "@/i18n/provider";
import { api } from "@/lib/api";
import { weekdayIndexMonday } from "@/lib/dates";
import { ledgerReport, modelKeyOf, PROMOTION_MIN_REPS, PROMOTION_MIN_WEEKS, type LedgerEntry } from "@/lib/ml/ledger";
import { MODELS } from "@/lib/ml/models";
import { PILOT, pilotReport } from "@/lib/ml/pilot-report";
import { useAppState } from "@/lib/store";

/*
 * Internal report of the v3 pilot (docs/ml/piloto-v3-pre-registo.md): no menu link, shown only to the
 * user ids in NEXT_PUBLIC_ML_REPORT_USERS. That is only a UI gate: the data stay behind the API and RLS
 * (the viewer must be a coach of the pilot team). D0 comes from the build (NEXT_PUBLIC_ML_PILOT_D0), so the
 * blind rule cannot be moved from the page.
 */
const REPORT_USERS = (process.env.NEXT_PUBLIC_ML_REPORT_USERS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
const D0 = process.env.NEXT_PUBLIC_ML_PILOT_D0 ?? "";
const ATUAL = modelKeyOf(MODELS.atual.id, MODELS.atual.version);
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
  // The model the coach sees keeps its weekly surveillance (monitoring §3); nothing of v3 goes in here.
  const shown = useMemo(() => {
    if (!ledger) return null;
    const team = new Set(athletes.map((athlete) => athlete.id));
    const rows = ledger.filter((entry) => team.has(entry.athleteId) && entry.targetDate >= D0 && modelKeyOf(entry.model, entry.modelVersion) === ATUAL);
    return ledgerReport(rows, timeLogs)[0] ?? null;
  }, [athletes, ledger, timeLogs]);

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

  const { sufficiency: s, criteria: c } = report;
  const rows: [string, string, boolean][] = c
    ? [
        ["C1", `${t("ΔMAPE, limite superior do IC 95 %")}: ${num(c.c1.hiPp)} pp`, c.c1.pass],
        ["C2", `${t("ΔMAPE, média das semanas")}: ${num(c.c2.meanPp)} pp`, c.c2.pass],
        ["C3", `${t("Semanas a favor do v3")}: ${c.c3.better} / ${c.c3.weeks} (${t("mínimo")} ${c.c3.needed})`, c.c3.pass],
        ["C4", `CRPS v3 / atual: ${num(c.c4.v3, 3)} / ${num(c.c4.atual, 3)}`, c.c4.pass],
        ["C5", `${t("Cobertura v3 / atual")}: ${num(c.c5.v3)} / ${num(c.c5.atual)}`, c.c5.pass],
        ["C6", `${t("Alertas persistentes do v3")}: ${c.c6.alerts.join(", ") || "—"}`, c.c6.pass],
        [
          "C7",
          c.c7.subgroups.map((group) => `${group.dimension} ${group.value}: ${num(group.dMapePp)} pp (${group.pairs}${group.judged ? "" : ", " + t("só relatado")})`).join(" · ") || "—",
          c.c7.pass,
        ],
        ["C8", `${t("Atletas piores > +0,10 pp")}: ${c.c8.worse} / ${c.c8.athletes}`, c.c8.pass],
      ]
    : [];

  return (
    <div className="space-y-5">
      <header>
        <h1>{t("Piloto v3 (relatório interno)")}</h1>
        <p className="mt-1 text-sm text-mute">{t("Equipa: {name}", { name: teamName || "—" })}</p>
        <p className="mt-1 text-sm text-mute">
          {t("D0 {d0} · avaliação desde {e0} · olhar 1 a {look1} · olhar 2 a {look2}", { d0: D0, e0: report.e0, look1: report.lookDates[0], look2: report.lookDates[1] })}
        </p>
        <p className="mt-1 text-sm font-semibold">
          {report.look && !report.verdict ? `${t("Olhar {look}: insuficiente.", { look: report.look })} ` : null}
          {report.verdict
            ? t("Olhar {look}: {verdict}", { look: report.look, verdict: report.verdict })
            : t("Às cegas: do v3 só contagens até ao olhar de {date}.", { date: report.nextLook ?? "" })}
        </p>
      </header>

      <section className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full text-sm">
          <thead className="bg-panel-2 text-xs text-mute">
            <tr>
              {[t("Semana"), t("Início"), t("Reps com tempo"), t("Pares"), t("Emparelhamento"), t("Válida")].map((label) => (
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
                <td className="px-3 py-1.5 font-mono">{week.pairs}</td>
                <td className="px-3 py-1.5 font-mono">{week.timedReps ? `${Math.round((week.pairs / week.timedReps) * 100)}%` : "—"}</td>
                <td className="px-3 py-1.5">{week.week <= PILOT.rodagemWeeks ? "—" : week.valid ? t("Sim") : t("Não")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-mute">{t("Suficiência ({from} a {to})", { from: s.from, to: s.to })}</h2>
        <ul className="mt-2 space-y-1 font-mono">
          <li>S1 {t("pares")}: {s.pairs} / {PROMOTION_MIN_REPS} {s.s1 ? "✓" : "✗"}</li>
          <li>S2 {t("semanas válidas")}: {s.validWeeks} / {PROMOTION_MIN_WEEKS} {s.s2 ? "✓" : "✗"}</li>
          <li>S3 {t("atletas com ≥ 20 pares")}: {s.athletes} / {PILOT.minAthletes} {s.s3 ? "✓" : "✗"}</li>
        </ul>
      </section>

      {rows.length ? (
        <section className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-mute">{t("Critérios")}</h2>
          <ul className="mt-2 space-y-1">
            {rows.map(([code, text, pass]) => (
              <li key={code}>
                <span className="font-mono font-semibold">{code}</span> {text} · <span className={pass ? "text-good" : "text-coral"}>{pass ? t("cumpre") : t("não cumpre")}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-mute">{t("Modelo mostrado (atual@1), desde D0")}</h2>
        <p className="mt-2 font-mono">
          {shown
            ? t("{n} reps · erro médio {mape}% · cobertura {coverage} · alertas: {alerts}", {
                n: shown.record.n,
                mape: num(shown.record.mapePct),
                coverage: num(shown.record.coverage),
                alerts: shown.alerts.map((alert) => alert.kind).join(", ") || "—",
              })
            : "—"}
        </p>
      </section>
    </div>
  );
}
