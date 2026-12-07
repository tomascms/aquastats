"use client";

import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import { clock } from "@/lib/race-story";
import { formatSendOff } from "@/lib/send-off";
import { repColumns, type Session, type SetRead } from "@/lib/training-dashboard";
import type { Athlete } from "@/lib/types";
import { Lnk, signedPct } from "./texto";

const CELL_CLASS: Record<RepState, string> = { faster: "font-semibold text-faster", normal: "", slower: "font-semibold text-slower" };
const tenths = (s: number) => clock(s);

/** One main set: athlete × rep in tenths, coloured against what the athlete usually does, ● on a late send-off. */
export function TemposSerie({
  set,
  sessions,
  athletes,
  onAthlete,
}: {
  set: SetRead;
  sessions: Session[];
  athletes: Athlete[];
  onAthlete?: (id: string) => void;
}) {
  const t = useT();
  const rows = sessions.flatMap((s) => {
    const own = s.sets.find((x) => x.key === set.key);
    const a = athletes.find((x) => x.id === s.athleteId);
    return own && a ? [{ a, own }] : [];
  });
  const columns = repColumns(rows.map((row) => row.own.cells));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular">
        <thead>
          <tr className="text-xs text-mute">
            <th className="px-2 py-1 text-left font-medium">{t("Atleta")}</th>
            <th className="px-2 py-1 text-right font-medium">{t("Partida")}</th>
            {columns.map((k) => (
              <th key={k} className="px-2 py-1 text-right font-medium">
                R{k}
              </th>
            ))}
            <th className="px-2 py-1 text-right font-medium">{t("Melhor")}</th>
            <th className="px-2 py-1 text-right font-medium">{t("Pior")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ a, own }) => {
            const best = own.cells.reduce((x, y) => (y.timeS < x.timeS ? y : x));
            const worst = own.cells.reduce((x, y) => (y.timeS > x.timeS ? y : x));
            return (
              <tr key={a.id} className="border-t border-line">
                <th className="px-2 py-1.5 text-left font-normal">
                  <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>
                </th>
                <td className="px-2 py-1.5 text-right text-mute">{formatSendOff(own.restSeconds)}</td>
                {columns.map((k) => {
                  const cell = own.cells.find((c) => c.rep === k);
                  if (!cell) return <td key={`gap${k}`} />;
                  const tip = [
                    `${cell.written} · R${k} · ${a.name}`,
                    ...(cell.pct == null ? [] : [t("{pct} face ao que costuma nesta repetição ({time})", { pct: signedPct(cell.pct), time: tenths(cell.timeS / (1 + cell.pct / 100)) })]),
                    ...(cell.late ? [t("saída atrasada")] : []),
                  ];
                  return (
                    <td key={cell.logId} className={`whitespace-nowrap px-2 py-1.5 text-right ${cell.state ? CELL_CLASS[cell.state] : ""}`} title={tip.join("\n")}>
                      {cell.written}
                      {cell.late ? <span className="ml-0.5 text-slower">●</span> : null}
                    </td>
                  );
                })}
                <td className="px-2 py-1.5 text-right">{best.written}</td>
                <td className="px-2 py-1.5 text-right">{worst.written}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
