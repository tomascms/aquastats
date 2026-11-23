import type { jsPDF } from "jspdf";
import { tx } from "@/i18n";
import { readSetBody, setName } from "@/components/paineis/texto";
import { clock } from "@/lib/race-story";
import { repColumns, type Session } from "@/lib/training-dashboard";
import type { Athlete, Workout } from "@/lib/types";
import { drawHeader, fileName, type Header, MARGIN, newDoc, para, room } from "./plan-pdf";

export type TimesCell = { text: string; mark: "faster" | "slower" | null; late: boolean };
/** A null cell: that rep has no time (its column stays blank). */
export type TimesTable = { title: string; line: string; head: string[]; rows: { athlete: string; cells: (TimesCell | null)[] }[] };

export const timesFileName = (workout: Workout, who: string) => fileName("tempos", workout, who);

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One table per main set, athlete × rep in tenths; `only` keeps one athlete (the swimmer's own account). */
export function timesTables(workout: Workout, sessions: Session[], athletes: Athlete[], only: string | null): TimesTable[] {
  const present = sessions.filter((s) => s.workout.id === workout.id && s.present && (only == null || s.athleteId === only));
  const nameOf = (id: string) => athletes.find((a) => a.id === id)?.name ?? "";
  const sets = [...new Map(present.flatMap((s) => s.sets).map((set) => [set.key, set])).values()];
  return sets.map((set) => {
    const reads = present.flatMap((s) => {
      const own = s.sets.find((x) => x.key === set.key);
      return own ? [{ name: nameOf(s.athleteId), own }] : [];
    });
    const same = new Set(reads.map((r) => r.own.restSeconds)).size === 1;
    const by = (state: string | null) => reads.filter((r) => r.own.state === state).map((r) => r.name);
    const list = (names: string[]) => (names.length ? names.join(", ") : tx("ninguém"));
    const fresh = by(null);
    const late = reads.map((r) => ({ name: r.name, n: r.own.cells.filter((cell) => cell.late).length })).filter((r) => r.n);
    const columns = repColumns(reads.map((r) => r.own.cells));
    const team =
      (fresh.length === reads.length
        ? `${tx("ainda sem habitual para comparar")}.`
        : `${tx("mais rápidos do que costumam")} ${list(by("faster"))}; ${tx("{n} dentro do habitual", { n: by("normal").length })}; ${tx("mais lentos")} ${list(by("slower"))}` +
          (fresh.length ? `; ${tx("ainda sem habitual:")} ${list(fresh)}` : "") +
          ".") + (late.length ? ` ${tx("Saídas atrasadas:")} ${late.map((r) => `${r.name} (${r.n})`).join(", ")}.` : "");
    return {
      title: setName({ ...set, restSeconds: same ? set.restSeconds : null }, tx),
      line: capital(only ? `${readSetBody(reads[0].own, tx)}.` : team),
      head: [tx("Atleta"), ...columns.map((k) => `R${k}`)],
      rows: reads.map((r) => ({
        athlete: r.name,
        cells: columns.map((k) => {
          const cell = r.own.cells.find((c) => c.rep === k);
          return cell ? { text: clock(cell.timeS), mark: cell.state === "faster" || cell.state === "slower" ? cell.state : null, late: cell.late } : null;
        }),
      })),
    };
  });
}

const FASTER: [number, number, number] = [0, 103, 163];
const SLOWER: [number, number, number] = [179, 71, 0];

/** ▲ ▼ ● as vector shapes (Helvetica has no glyphs for them), r = half size in mm. */
function mark(doc: jsPDF, kind: "faster" | "slower" | "late", x: number, y: number, r = 1.1) {
  const [cr, cg, cb] = kind === "faster" ? FASTER : SLOWER;
  doc.setFillColor(cr, cg, cb);
  if (kind === "late") doc.circle(x, y, r * 0.8, "F");
  else if (kind === "faster") doc.triangle(x - r, y + r, x + r, y + r, x, y - r, "F");
  else doc.triangle(x - r, y - r, x + r, y - r, x, y + r, "F");
}

/** The legend in words below each table, with the same shapes. */
function legend(doc: jsPDF, y: number): number {
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(90);
  let x = MARGIN + 1.2;
  for (const [kind, word] of [
    ["faster", tx("mais rápido do que costuma")],
    ["slower", tx("mais lento do que costuma")],
    ["late", tx("saída atrasada")],
  ] as const) {
    mark(doc, kind, x, y - 1);
    doc.text(word, x + 2.5, y);
    x += 2.5 + doc.getTextWidth(word) + 6;
  }
  doc.setTextColor(0);
  return y + 6;
}

export async function timesPdf(workout: Workout, tables: TimesTable[], header: Header): Promise<Blob> {
  const doc = await newDoc();
  const { autoTable } = await import("jspdf-autotable");
  let y = drawHeader(doc, workout, header, tx("Tempos"));
  if (!tables.length) para(doc, tx("Sem tempos nas séries principais neste treino."), MARGIN, y, 11);
  for (const table of tables) {
    y = room(doc, y, 30);
    y = para(doc, table.title, MARGIN, y, 12, true) + 0.5;
    y = para(doc, table.line, MARGIN, y, 10) + 1;
    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN },
      head: [table.head],
      body: table.rows.map((row) => [row.athlete, ...row.cells.map((cell) => cell?.text ?? "")]),
      styles: { font: "helvetica", fontSize: 9, cellPadding: { top: 1.5, bottom: 1.5, left: 2, right: 7 }, halign: "right" },
      columnStyles: { 0: { halign: "left" } },
      headStyles: { fillColor: [236, 241, 245], textColor: 40, fontStyle: "bold" },
      didDrawCell: (data) => {
        if (data.section !== "body" || data.column.index < 1) return;
        const cell = table.rows[data.row.index]?.cells[data.column.index - 1];
        if (!cell) return;
        const cy = data.cell.y + data.cell.height / 2;
        const right = data.cell.x + data.cell.width;
        if (cell.mark) mark(doc, cell.mark, right - 4.6, cy);
        if (cell.late) mark(doc, "late", right - 1.9, cy, 0.9);
      },
    });
    y = legend(doc, (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4.5);
  }
  return doc.output("blob");
}
