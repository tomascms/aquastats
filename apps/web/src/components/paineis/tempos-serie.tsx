"use client";

import { useT } from "@/i18n/provider";
import type { RepState } from "@/lib/explained-times";
import { formatSeconds } from "@/lib/race";
import { formatSendOff } from "@/lib/send-off";
import type { Session, SetRead } from "@/lib/training-dashboard";
import type { Athlete } from "@/lib/types";
import { Lnk, signedPct } from "./texto";

const CELL_CLASS: Record<RepState, string> = { faster: "font-semibold text-faster", normal: "", slower: "font-semibold text-slower" };
const tenths = (s: number) => formatSeconds(s, 1);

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
  const reps = Math.max(...rows.map((row) => row.own.cells.length));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular">
        <thead>
          <tr className="text-xs text-mute">
            <th className="px-2 py-1 text-left font-medium">{t("Atleta")}</th>
            <th className="px-2 py-1 text-right font-medium">{t("Partida")}</th>
            {Array.from({ length: reps }, (_, i) => (
              <th key={i} className="px-2 py-1 text-right font-medium">
                R{i + 1}
              </th>
            ))}
            <th className="px-2 py-1 text-right font-medium">{t("Melhor")}</th>
            <th className="px-2 py-1 text-right font-medium">{t("Pior")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ a, own }) => {
            const times = own.cells.map((cell) => cell.timeS);
            return (
              <tr key={a.id} className="border-t border-line">
                <th className="px-2 py-1.5 text-left font-normal">
                  <Lnk onClick={onAthlete && (() => onAthlete(a.id))}>{a.name}</Lnk>
                </th>
                <td className="px-2 py-1.5 text-right text-mute">{formatSendOff(own.restSeconds)}</td>
                {own.cells.map((cell, i) => {
                  const tip = [
                    `${tenths(cell.timeS)} · R${i + 1} · ${a.name}`,
                    ...(cell.pct == null ? [] : [t("{pct} face ao que costuma nesta repetição ({time})", { pct: signedPct(cell.pct), time: tenths(cell.timeS / (1 + cell.pct / 100)) })]),
                    ...(cell.late ? [t("saída atrasada")] : []),
                  ];
                  return (
                    <td key={cell.logId} className={`whitespace-nowrap px-2 py-1.5 text-right ${cell.state ? CELL_CLASS[cell.state] : ""}`} title={tip.join("\n")}>
                      {tenths(cell.timeS)}
                      {cell.late ? <span className="ml-0.5 text-slower">●</span> : null}
                    </td>
                  );
                })}
                {Array.from({ length: reps - own.cells.length }, (_, i) => (
                  <td key={`gap${i}`} />
                ))}
                <td className="px-2 py-1.5 text-right">{tenths(Math.min(...times))}</td>
                <td className="px-2 py-1.5 text-right">{tenths(Math.max(...times))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
