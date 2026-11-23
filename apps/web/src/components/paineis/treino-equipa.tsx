"use client";

import type { ReactNode } from "react";
import { CostScale } from "@/components/charts/cost-scale";
import { EXTRA_FILL, GYM_FILL, Legend, ZONE_FILL } from "@/components/charts/legend";
import { RepDots } from "@/components/charts/rep-dots";
import { StackedBars } from "@/components/charts/stacked-bars";
import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import { clock } from "@/lib/race-story";
import { COST_LEVELS, costPoints } from "@/lib/training-cost";
import { type Dashboard, type Session, type SetRead, sessionId } from "@/lib/training-dashboard";
import type { Athlete, Workout } from "@/lib/types";
import { EXTRA_MIN_ML, ZONES } from "./custo";
import { TemposSerie } from "./tempos-serie";
import { dayMonth, joinNodes, Lnk, num, Panel, pts, setName, signedPct, type T } from "./texto";

const tenths = (s: number) => clock(s);
const stateOf = (pct: number): RepState => (pct < -1 ? "faster" : pct > 1 ? "slower" : "normal");

type Read = { a: Athlete; own: SetRead };

/** The set as written; the send-off only when every athlete had the same one. */
function setTitle(set: SetRead, reads: Read[], t: T) {
  const same = new Set(reads.map((r) => r.own.restSeconds)).size === 1;
  return setName({ ...set, restSeconds: same ? set.restSeconds : null }, t);
}

/** One workout for the whole group (spec 6.2, vista Equipa). */
export function TreinoEquipa({
  workout,
  dashboard,
  costVisible,
  onAthlete,
}: {
  workout: Workout;
  dashboard: Dashboard;
  costVisible: boolean;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const sessionOf = (a: Athlete) => dashboard.sessions.get(sessionId(a.id, workout.id));
  const present = dashboard.athletes.flatMap((a) => {
    const s = sessionOf(a);
    return s?.present ? [{ a, s }] : [];
  });
  const absent = dashboard.athletes.filter((a) => sessionOf(a)?.present === false);
  const name = (a: Athlete) => <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>;
  const names = (list: Athlete[]) => (list.length ? joinNodes(list.map(name)) : t("ninguém"));
  if (!present.length) return <Panel title={t("O que aconteceu neste treino?")} answer={t("Ninguém marcado neste treino.")} />;

  // Each main set once, in the order swum; each athlete keeps their own read of it.
  const sets = [...new Map(present.flatMap(({ s }) => s.sets).map((set) => [set.key, set])).values()];
  const readsOf = (set: SetRead): Read[] =>
    present.flatMap(({ a, s }) => {
      const own = s.sets.find((x) => x.key === set.key);
      return own ? [{ a, own }] : [];
    });

  return (
    <>
      <Panel title={t("O que aconteceu neste treino?")}>
        <div className="space-y-2 text-[0.95rem] leading-relaxed text-mist">
          {sets.length ? (
            sets.map((set) => {
              const reads = readsOf(set);
              const by = (state: RepState | null) => reads.filter((r) => r.own.state === state).map((r) => r.a);
              const fresh = by(null);
              const late = reads.map((r) => ({ a: r.a, n: r.own.cells.filter((cell) => cell.late).length })).filter((r) => r.n);
              return (
                <p key={set.key}>
                  <b>{setTitle(set, reads, t)}</b>:{" "}
                  {fresh.length === reads.length ? (
                    <>{t("ainda sem habitual para comparar")}.</>
                  ) : (
                    <>
                      {t("mais rápidos do que costumam")} {names(by("faster"))}; {t("{n} dentro do habitual", { n: by("normal").length })}; {t("mais lentos")}{" "}
                      {names(by("slower"))}
                      {fresh.length ? (
                        <>
                          ; {t("ainda sem habitual:")} {names(fresh)}
                        </>
                      ) : null}
                      .
                    </>
                  )}
                  {late.length ? (
                    <>
                      {" "}
                      {t("Saídas atrasadas:")} {joinNodes(late.map((r) => <>{name(r.a)} ({r.n})</>))}.
                    </>
                  ) : null}
                </p>
              );
            })
          ) : (
            <p>{t("Sem tempos nas séries principais neste treino.")}</p>
          )}
          <p>
            {t("Faltaram:")} {names(absent)}.
          </p>
        </div>
      </Panel>
      {sets.map((set) => (
        <SetPanel key={set.key} set={set} reads={readsOf(set)} sessions={present.map(({ s }) => s)} onAthlete={onAthlete} name={name} />
      ))}
      {costVisible ? <CostPanel present={present} onAthlete={onAthlete} name={name} /> : null}
    </>
  );
}

/** One main set: today against the last time, then the times against what each athlete usually does. */
function SetPanel({
  set,
  reads,
  sessions,
  onAthlete,
  name,
}: {
  set: SetRead;
  reads: Read[];
  sessions: Session[];
  onAthlete?: (id: string) => void;
  name: (a: Athlete) => ReactNode;
}) {
  const t = useT();
  const title = setTitle(set, reads, t);
  const vsLast = reads.flatMap(({ a, own }) => {
    if (!own.last?.pairs.length) return [];
    const points = own.last.pairs.map(({ rep, before, today }) => {
      const pct = (today / before - 1) * 100;
      return {
        pct,
        state: stateOf(pct),
        late: own.cells.find((cell) => cell.rep === rep)?.late ?? false,
        tip: [`R${rep}: ${tenths(today)} vs ${tenths(before)} (${signedPct(pct)})`, a.name, t("hoje vs {date}", { date: dayMonth(own.last!.date) })],
      };
    });
    return [{ a, points }];
  });
  const most = (state: RepState) => vsLast.filter((row) => row.points.filter((p) => p.state === state).length >= row.points.length / 2).map((row) => row.a);
  const faster = most("faster");
  const slower = most("slower").filter((a) => !faster.includes(a));
  const answer = !vsLast.length ? (
    t("Ninguém tinha nadado esta série antes.")
  ) : faster.length || slower.length ? (
    <>
      {faster.length ? (
        <>
          {t("Mais rápidos do que da última vez:")} <b>{joinNodes(faster.map(name))}</b>.{" "}
        </>
      ) : null}
      {slower.length ? (
        <>
          {t("Mais lentos:")} <b>{joinNodes(slower.map(name))}</b>.
        </>
      ) : null}
    </>
  ) : (
    t("Todos perto do que fizeram da última vez.")
  );
  return (
    <Panel title={title} answer={answer}>
      {vsLast.length ? (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">
            {t("Hoje vs a última vez")} <span className="font-normal text-mute">· {t("cada ponto é uma repetição de hoje contra a mesma repetição da última vez")}</span>
          </h3>
          <RepDots label={`${title} · ${t("Hoje vs a última vez")}`} rows={vsLast.map(({ a, points }) => ({ id: a.id, label: a.name, points }))} limit={6} />
        </div>
      ) : null}
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          <span>{t("Tempos")}</span>{" "}
          <span className="font-normal text-mute">· {t("azul ou laranja: mais rápido ou mais lento do que o atleta costuma (±1 %) · ● saída atrasada")}</span>
        </h3>
        <TemposSerie set={set} sessions={sessions} athletes={reads.map((r) => r.a)} onAthlete={onAthlete} />
      </div>
    </Panel>
  );
}

/** Same workout, different cost for each athlete (spec 6.2). */
function CostPanel({
  present,
  onAthlete,
  name,
}: {
  present: { a: Athlete; s: Session }[];
  onAthlete?: (id: string) => void;
  name: (a: Athlete) => ReactNode;
}) {
  const t = useT();
  const costed = present.filter((row): row is { a: Athlete; s: Session & { cost: NonNullable<Session["cost"]> } } => row.s.cost != null);
  const title = t("Quanto custou a cada atleta?");
  if (!costed.length) return <Panel title={title} answer={t("Sem custo calculado para este treino.")} />;
  const values = costed.map((row) => row.s.cost.ml);
  const extra = costed.filter((row) => row.s.cost.extraMl >= EXTRA_MIN_ML).map((row) => row.a);
  const answer = (
    <>
      {pts(Math.min(...values)) === pts(Math.max(...values))
        ? t("Mesmo treino, o mesmo custo para todos: {a} em 10.", { a: pts(Math.min(...values)) })
        : t("Mesmo treino, custos diferentes: de {a} a {b} em 10.", { a: pts(Math.min(...values)), b: pts(Math.max(...values)) })}
      {extra.length ? (
        <>
          {" "}
          {t("Com esforço extra por nadar abaixo do seu normal:")} {joinNodes(extra.map(name))}.
        </>
      ) : null}
    </>
  );
  const costOf = (id: string) => costed.find((row) => row.a.id === id)!.s.cost;
  const stack = (id: string) => {
    const c = costOf(id);
    return [
      ...ZONES.map(([z]) => ({ key: z, value: costPoints(c.byGroup[z]), fill: ZONE_FILL[z] })),
      { key: "gym", value: costPoints(c.gymMl), fill: GYM_FILL },
      { key: "extra", value: c.extraMl >= EXTRA_MIN_ML ? costPoints(c.extraMl) : 0, fill: EXTRA_FILL },
    ];
  };
  const label = (key: string) => (key === "gym" ? t("ginásio") : key === "extra" ? t("esforço extra") : t(ZONES.find(([z]) => z === key)![1]));
  // 0–10, growing 2 at a time when someone goes past 10 (the bars never get cut).
  const top = Math.max(...costed.map(({ a }) => stack(a.id).reduce((sum, part) => sum + part.value, 0)));
  const yMax = Math.max(10, Math.ceil(top / 2) * 2);
  const used = ZONES.filter(([z]) => costed.some((row) => row.s.cost.byGroup[z] > 0));
  return (
    <Panel title={title} answer={answer}>
      <CostScale coloured={false} />
      <Legend
        items={[
          ...used.map(([z, zone]) => ({ label: t(zone), fill: ZONE_FILL[z] })),
          ...(costed.some((row) => row.s.cost.gymMl > 0) ? [{ label: t("ginásio"), fill: GYM_FILL }] : []),
          ...(extra.length ? [{ label: t("esforço extra"), fill: EXTRA_FILL }] : []),
        ]}
      />
      <StackedBars
        label={title}
        cols={costed.map(({ a }) => ({ id: a.id, label: a.name }))}
        stack={stack}
        yMax={yMax}
        yTicks={Array.from({ length: yMax / 2 + 1 }, (_, i) => i * 2)}
        yFormat={(v) => num(v, 0)}
        rightLabels={COST_LEVELS.map((level, i) => ({ at: i * 2 + 1, text: t(level) }))}
        band={null}
        onCol={onAthlete}
        tip={(id) => {
          const c = costOf(id);
          const who = costed.find((row) => row.a.id === id)!.a.name;
          const parts = stack(id)
            .filter((part) => part.value > 0)
            .reverse()
            .map((part) => `${label(part.key)}: ${num(part.value, 1)}`);
          return [t("custo {v}", { v: pts(c.ml) }), who, ...parts];
        }}
      />
    </Panel>
  );
}
