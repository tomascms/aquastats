"use client";

import { ChartFrame, TipTarget } from "@/components/charts/chart-tip";
import { labelStep } from "@/components/charts/heat-grid";
import { Legend, STATE_FILL } from "@/components/charts/legend";
import { RepDots } from "@/components/charts/rep-dots";
import { useSyncExternalStore } from "react";
import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import { type Dashboard, type Session, sessionId } from "@/lib/training-dashboard";
import { shortLabel } from "@/lib/labels";
import type { Athlete } from "@/lib/types";
import { Seg } from "./filtros";
import { type Col, columns, joinNodes, Lnk, Panel, readSet, setName, signedPct, type Vs, workoutLabel } from "./texto";

const STATE_WORD = { faster: "mais rápido do que costuma", normal: "dentro do habitual", slower: "mais lento do que costuma" } as const;
const PREVISTO_WORD = { faster: "mais rápido do que o previsto", normal: "dentro do previsto", slower: "mais lento do que o previsto" } as const;

/* The team grid's "vs habitual | vs previsto" (spec §6.7): opens on "vs habitual" and keeps the choice on this device. */
const MODO_KEY = "aq_t2_modo";
/** The stored choice: only "previsto" changes it; anything else (nothing, an unknown value) is "habitual". */
export const modoOf = (value: string | null | undefined): Vs => (value === "previsto" ? "previsto" : "habitual");
const modoListeners = new Set<() => void>();
function subscribeModo(listener: () => void) {
  modoListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    modoListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function readModo(): Vs {
  try {
    return modoOf(localStorage.getItem(MODO_KEY));
  } catch {
    return "habitual";
  }
}
function saveModo(modo: Vs) {
  try {
    localStorage.setItem(MODO_KEY, modo);
  } catch {
    // storage off (private mode): the grid keeps the default
  }
  for (const listener of modoListeners) listener();
}
const RECENT = 5;
const ML = 92;
const TOP = 32;
const SQ = 11;
const GAP = 3;

/** Main sets (spec 6.1.3): each rep against what the athlete usually does on it, ±1 % noise. */
export function Series({
  dashboard,
  athletes,
  team,
  weekly,
  onWorkout,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  team: boolean;
  weekly: boolean;
  onWorkout?: (id: string) => void;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const present = (athleteId: string) =>
    dashboard.workouts.map((w) => dashboard.sessions.get(sessionId(athleteId, w.id))).filter((s): s is Session => s?.present === true);
  const long = (s: Session) => workoutLabel(s.workout, dashboard.workouts).long;
  const none = t("Sem tempos nas séries principais neste período.");
  const fresh = t("Ainda não dá para dizer: sem habitual para comparar.");

  if (team) {
    const title = t("Como nadou cada atleta nas séries principais?");
    const rows = athletes.map((a) => {
      const sets = present(a.id).flatMap((s) => s.sets.filter((x) => x.state != null));
      return { a, n: sets.length, f: sets.filter((x) => x.state === "faster").length, s: sets.filter((x) => x.state === "slower").length };
    });
    if (!rows.some((row) => row.n)) return <Panel title={title} answer={athletes.some((a) => present(a.id).some((s) => s.sets.length)) ? fresh : none} />;
    const name = (a: Athlete) => <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>;
    const up = rows.filter((row) => row.n && row.f >= row.n * 0.6);
    const down = rows.filter((row) => row.n && row.s >= row.n * 0.3);
    const answer = (
      <>
        {up.length ? (
          <>
            {t("Acima do que costumam na maioria das séries:")} {joinNodes(up.map((row) => <>{name(row.a)} ({t("{a} de {b}", { a: row.f, b: row.n })})</>))}.{" "}
          </>
        ) : null}
        {down.length ? (
          <>
            {t("Mais lentos do que costumam em 3 ou mais de cada 10 séries:")} {joinNodes(down.map((row) => <>{name(row.a)} ({t("{a} de {b}", { a: row.s, b: row.n })})</>))}.
          </>
        ) : null}
        {!up.length && !down.length ? t("Ninguém se afastou do que costuma na maioria das séries.") : null}
      </>
    );
    return (
      <Panel title={title} answer={answer}>
        <TeamGrid dashboard={dashboard} athletes={athletes} cols={columns(dashboard.workouts, weekly, t)} weekly={weekly} label={title} onWorkout={onWorkout} onAthlete={onAthlete} />
      </Panel>
    );
  }

  const a = athletes[0];
  const title = t("Como nadou {name} nas séries principais?", { name: a.name });
  const sessions = present(a.id);
  const sets = sessions.flatMap((s) => s.sets);
  if (!sets.length) return <Panel title={title} answer={none} />;
  const count = (state: RepState | null) => sets.filter((x) => x.state === state).length;
  const unknown = count(null);
  const lastThree = sessions.filter((s) => s.sets.length).slice(-3);
  const allSlow = lastThree.length >= 2 && lastThree.every((s) => s.sets.every((x) => x.state === "slower"));
  const answer = (
    <>
      {unknown === sets.length
        ? fresh
        : t("{faster}, {normal} e {slower}.", {
            faster: count("faster") === 1 ? t("1 série mais rápida do que costuma") : t("{f} séries mais rápidas do que costuma", { f: count("faster") }),
            normal: t("{n} dentro do habitual", { n: count("normal") }),
            slower: count("slower") === 1 ? t("1 mais lenta") : t("{s} mais lentas", { s: count("slower") }),
          })}
      {unknown > 0 && unknown < sets.length ? ` ${t("{u} ainda sem habitual para comparar.", { u: unknown })}` : null}
      {allSlow ? ` ${t("Nos últimos {n} treinos todas as séries saíram mais lentas.", { n: lastThree.length })}` : null}
    </>
  );
  const shownIds = new Set(sessions.map((s) => s.workout.id));
  const rows = columns(
    dashboard.workouts.filter((w) => shownIds.has(w.id)),
    weekly,
    t,
  )
    .map((col) => ({
      id: col.id,
      label: weekly ? t("sem. {d}", { d: col.label }) : [col.label, col.sub].filter(Boolean).join(" "),
      points: sessions
        .filter((s) => col.workouts.includes(s.workout))
        .flatMap((s) =>
          s.sets.flatMap((set) =>
            set.cells.flatMap((cell) =>
              cell.pct == null || cell.state == null
                ? []
                : [{ pct: cell.pct, state: cell.state, late: cell.late, tip: [signedPct(cell.pct), t(STATE_WORD[cell.state]), setName(set, t), long(s)] }],
            ),
          ),
        ),
    }))
    .filter((row) => row.points.length);
  const recent = sessions.slice(-RECENT).reverse();
  return (
    <Panel title={title} answer={answer}>
      <RepDots label={title} rows={rows} limit={5} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Legend
          items={(["faster", "normal", "slower"] as const).map((state) => ({
            label: state === "normal" ? t("dentro do habitual (±1 %)") : t(STATE_WORD[state]),
            fill: STATE_FILL[state],
            shape: "dot" as const,
          }))}
        />
        <span className="text-xs text-mute">{t("cada ponto é uma repetição")}</span>
      </div>
      <div>
        <h3 className="text-sm font-semibold">{t("Últimos treinos")}</h3>
        <ul className="mt-1 space-y-1 text-sm text-mist">
          {recent.map((s) => (
            <li key={s.workout.id}>
              <b>{long(s)}</b> · {s.sets.length ? s.sets.map((set) => readSet(set, t)).join("; ") : t("sem tempos nas séries principais")}.{" "}
              {onWorkout ? <Lnk onClick={() => onWorkout(s.workout.id)}>{t("abrir treino")}</Lnk> : null}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

/** Athletes × workouts (or weeks), one square per main set coloured by how it went. */
function TeamGrid({
  dashboard,
  athletes,
  cols,
  weekly,
  label,
  onWorkout,
  onAthlete,
}: {
  dashboard: Dashboard;
  athletes: Athlete[];
  cols: Col[];
  weekly: boolean;
  label: string;
  onWorkout?: (id: string) => void;
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const modo = useSyncExternalStore(subscribeModo, readModo, () => "habitual" as const);
  const words = modo === "previsto" ? PREVISTO_WORD : STATE_WORD;
  const cell = (athleteId: string, col: Col) => {
    const list = col.workouts.map((w) => dashboard.sessions.get(sessionId(athleteId, w.id))).filter((s): s is Session => s != null);
    return { assigned: list.length > 0, present: list.filter((s) => s.present), sets: list.filter((s) => s.present).flatMap((s) => s.sets.map((set) => ({ s, set }))) };
  };
  const cw = weekly ? 60 : Math.max(24, Math.min(60, 920 / Math.max(cols.length, 1)));
  const step = labelStep(cw);
  const perRow = Math.max(1, Math.floor((cw - 4) / (SQ + GAP)));
  const most = Math.max(1, ...athletes.flatMap((a) => cols.map((col) => cell(a.id, col).sets.length)));
  const rowH = Math.max(28, Math.ceil(most / perRow) * (SQ + GAP) + 8);
  const width = ML + cols.length * cw + 8;
  const height = TOP + athletes.length * rowH + 4;
  const table = (
    <tbody>
      {athletes.map((a) => (
        <tr key={a.id}>
          <th>{a.name}</th>
          {cols.map((col) => (
            <td key={col.id}>
              {col.long}: {cell(a.id, col).sets.map(({ set }) => readSet(set, t, modo)).join("; ")}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
  return (
    <>
      <Seg
        label={t("Comparar com")}
        value={modo}
        options={[
          ["habitual", t("vs habitual")],
          ["previsto", t("vs previsto")],
        ]}
        onChange={saveModo}
      />
      <ChartFrame width={width} height={height} label={label} table={table}>
        {cols.map((col, i) => {
          const x = ML + i * cw + cw / 2;
          const open = !weekly && onWorkout ? () => onWorkout(col.id) : undefined;
          return (
            <TipTarget key={col.id} tip={[col.long]} onSelect={open} hit={{ x: x - cw / 2, y: 0, width: cw, height: TOP - 2 }}>
              {/* The shortened title on screen; the mark's name is the full one (col.long). */}
              {i % step === 0 && (
                <text x={x} y={13} textAnchor="middle" fontSize={11} fill="var(--mute)" aria-hidden="true">
                  {col.label}
                </text>
              )}
              {col.sub && step === 1 && (
                <text x={x} y={26} textAnchor="middle" fontSize={10} fill="var(--mute)" aria-hidden="true">
                  {col.sub}
                </text>
              )}
            </TipTarget>
          );
        })}
        {athletes.map((a, r) => {
          const y0 = TOP + r * rowH;
          return (
            <g key={a.id}>
              <TipTarget tip={[a.name]} onSelect={onAthlete && (() => onAthlete(a.id))} hit={{ x: 0, y: y0, width: ML - 4, height: rowH }}>
                <text x={0} y={y0 + 18} fontSize={12} fill="var(--mist)" aria-hidden="true">
                  {shortLabel(a.name)}
                </text>
              </TipTarget>
              {cols.map((col, i) => {
                const x0 = ML + i * cw;
                const { assigned, present, sets } = cell(a.id, col);
                if (!assigned) return null;
                if (!present.length)
                  return weekly ? null : (
                    <TipTarget key={col.id} tip={[t("faltou"), a.name, col.long]} hit={{ x: x0, y: y0, width: cw, height: rowH }}>
                      <text x={x0 + cw / 2} y={y0 + 18} textAnchor="middle" fontSize={11} fill="var(--line-strong)">
                        –
                      </text>
                    </TipTarget>
                  );
                const across = Math.min(perRow, sets.length);
                const left = x0 + (cw - (across * (SQ + GAP) - GAP)) / 2;
                return sets.map(({ s, set }, j) => {
                  const x = left + (j % perRow) * (SQ + GAP);
                  const y = y0 + 6 + Math.floor(j / perRow) * (SQ + GAP);
                  const tip = [readSet(set, t, modo), a.name, workoutLabel(s.workout, dashboard.workouts).long, ...(onWorkout ? [t("clica para abrir este treino")] : [])];
                  const state = modo === "previsto" ? set.statePrevisto : set.state;
                  return (
                    <TipTarget key={`${col.id}-${j}`} tip={tip} onSelect={onWorkout && (() => onWorkout(s.workout.id))} hit={{ x: x - 2, y: y - 1, width: SQ + 4, height: SQ + 2 }}>
                      {state ? (
                        <rect x={x} y={y} width={SQ} height={SQ} rx={2.5} fill={STATE_FILL[state]} />
                      ) : (
                        <rect x={x + 0.5} y={y + 0.5} width={SQ - 1} height={SQ - 1} rx={2.5} fill="none" stroke="var(--line-strong)" />
                      )}
                    </TipTarget>
                  );
                });
              })}
            </g>
          );
        })}
      </ChartFrame>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Legend items={(["faster", "normal", "slower"] as const).map((state) => ({ label: t(words[state]), fill: STATE_FILL[state] }))} />
        <span className="text-xs text-mute">{t("cada quadrado é uma série")}</span>
      </div>
    </>
  );
}
