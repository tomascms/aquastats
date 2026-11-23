"use client";

import { CostScale } from "@/components/charts/cost-scale";
import { EXTRA_FILL, GYM_FILL, Legend, ZONE_FILL } from "@/components/charts/legend";
import { useT } from "@/i18n/provider";
import { costPoints } from "@/lib/training-cost";
import { type Dashboard, type Session, sessionId } from "@/lib/training-dashboard";
import type { Athlete, Workout } from "@/lib/types";
import { EXTRA_MIN_ML, ZONES } from "./custo";
import { TemposSerie } from "./tempos-serie";
import { levelName, num, Panel, pts, readSet } from "./texto";

/** One athlete in one workout (spec 6.2): what the coach sees is exactly what the swimmer sees. */
export function TreinoAtleta({
  workout,
  dashboard,
  athlete,
  role,
  costVisible,
}: {
  workout: Workout;
  dashboard: Dashboard;
  athlete: Athlete;
  role: "coach" | "swimmer";
  costVisible: boolean;
}) {
  const t = useT();
  const s = dashboard.sessions.get(sessionId(athlete.id, workout.id));
  const title = t("{name} neste treino", { name: athlete.name });
  const note = role === "coach" ? <p className="text-sm text-mute">{t("É exatamente isto que {name} vê na sua conta.", { name: athlete.name })}</p> : null;
  if (!s?.present)
    return (
      <Panel title={title} answer={t("{name} faltou a este treino.", { name: athlete.name })}>
        {note}
      </Panel>
    );
  return (
    <>
      <Panel title={title} answer={s.sets.length ? undefined : t("Sem tempos nas séries principais neste treino.")}>
        {note}
        {s.sets.map((set) => (
          <div key={set.key} className="space-y-1 border-t border-line pt-3">
            <p className="text-[0.95rem] font-semibold text-mist">{readSet(set, t)}</p>
            <h3 className="text-sm font-semibold">
              <span>{t("Tempos")}</span>{" "}
              <span className="font-normal text-mute">· {t("azul ou laranja: mais rápido ou mais lento do que o atleta costuma (±1 %) · ● saída atrasada")}</span>
            </h3>
            <TemposSerie set={set} sessions={[s]} athletes={[athlete]} />
          </div>
        ))}
      </Panel>
      {costVisible ? <CustoAtleta session={s} band={dashboard.costBand.get(athlete.id) ?? null} /> : null}
    </>
  );
}

/** "Quanto custou?": value and level, the usual, the 0–10 scale and one bar by zone drawn on it. */
function CustoAtleta({ session, band }: { session: Session; band: { lo: number; hi: number } | null }) {
  const t = useT();
  const title = t("Quanto custou?");
  const c = session.cost;
  if (!c) return <Panel title={title} answer={t("Sem custo calculado para este treino.")} />;
  const parts = [
    ...ZONES.map(([z, zone]) => ({ key: z, label: t(zone), value: costPoints(c.byGroup[z]), fill: ZONE_FILL[z] })),
    { key: "gym", label: t("ginásio"), value: costPoints(c.gymMl), fill: GYM_FILL },
    { key: "extra", label: t("esforço extra"), value: c.extraMl >= EXTRA_MIN_ML ? costPoints(c.extraMl) : 0, fill: EXTRA_FILL },
  ].filter((part) => part.value > 0);
  const text = (part: (typeof parts)[number]) => `${part.label}: ${num(part.value, 1)}`;
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const scale = Math.max(10, total);
  const answer = (
    <>
      <b>{t("{v} em 10, {level}", { v: pts(c.ml), level: levelName(c.ml, t) })}</b>
      {band ? t("; o costume nos últimos treinos: {lo} a {hi}", { lo: pts(band.lo), hi: pts(band.hi) }) : null}.
    </>
  );
  return (
    <Panel title={title} answer={answer}>
      <CostScale coloured={false} />
      {/* ponytail: the bar's 0–10 lines up with the scale only while the scale fits on one row. */}
      <div role="img" aria-label={parts.map(text).join(", ")} className="flex h-6 gap-[2px] overflow-hidden rounded-lg bg-panel-2">
        {parts.map((part) => (
          <span key={part.key} title={text(part)} style={{ width: `${((part.value / scale) * 100).toFixed(1)}%`, background: part.fill }} />
        ))}
      </div>
      {total > 10 ? <p className="text-xs text-mute">{t("Acima de 10: a barra mostra o custo todo, à sua própria escala.")}</p> : null}
      <Legend items={parts.map((part) => ({ label: part.label, fill: part.fill }))} />
    </Panel>
  );
}
