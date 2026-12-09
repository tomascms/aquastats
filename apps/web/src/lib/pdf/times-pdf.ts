import type { jsPDF } from "jspdf";
import type { Cell, CellDef, RowInput } from "jspdf-autotable";
import { tx } from "@/i18n";
import { setName } from "@/components/paineis/texto";
import { BLOCK_LABEL } from "@/lib/labels";
import { formatMeters, workoutMeters } from "@/lib/rankings";
import { repColumns, type Session, type SetRead } from "@/lib/training-dashboard";
import type { RepState } from "@/lib/explained-times";
import type { Athlete, Workout } from "@/lib/types";
import { writtenBlockLines } from "@/lib/workout-text";
import { drawFooters, drawHeader, fileName, FOOT, type Header, INK, LINE, MARGIN, MUTED, NAVY, newDoc, para, type RGB, room, ZEBRA } from "./plan-pdf";

/* The times of a workout as the coach's own sheet: one table per block, athlete × round, one column per set
 * (or per rep when the block is a single set), each time coloured against the athlete's usual. */

export type TimeRep = { text: string; mark: "faster" | "slower" | null; late: boolean };
/** `cells`: one list of times per column ([] = no time there). `faster`/`slower`/`compared`: reps against the usual. */
export type TimesRow = { id: string; athlete: string; round: number | null; cells: TimeRep[][]; faster: number; slower: number; compared: number };
export type TimesTable = { title: string; plan: string; line: string; head: string[]; rows: TimesRow[] };

export const timesFileName = (workout: Workout, who: string) => fileName("tempos", workout, who);

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const toRep = (cell: SetRead["cells"][number]): TimeRep => ({ text: cell.written, mark: cell.state === "faster" || cell.state === "slower" ? cell.state : null, late: cell.late });

/** An athlete's read of a block: the majority of its sets' reads (a tie reads as usual); null without a usual. */
function blockState(sets: SetRead[]): RepState | null {
  const states = sets.map((set) => set.state).filter((state): state is RepState => state != null);
  if (!states.length) return null;
  const count = (state: RepState) => states.filter((s) => s === state).length;
  const faster = count("faster");
  const slower = count("slower");
  return faster > slower && faster > states.length / 2 ? "faster" : slower > faster && slower > states.length / 2 ? "slower" : "normal";
}

/** One table per block with timed sets (never the warm-up); `only` keeps one athlete (the swimmer's own account). */
export function timesTables(workout: Workout, sessions: Session[], athletes: Athlete[], only: string | null): TimesTable[] {
  const present = sessions.filter((s) => s.workout.id === workout.id && s.present && (only == null || s.athleteId === only));
  const nameOf = (id: string) => athletes.find((a) => a.id === id)?.name ?? "";
  const tables: TimesTable[] = [];
  for (const block of workout.blocks) {
    const reads = present.flatMap((s) => {
      const own = s.sets.filter((set) => set.blockId === block.id);
      return own.length ? [{ id: s.athleteId, name: nameOf(s.athleteId), own }] : [];
    });
    if (!reads.length) continue;
    const all = reads.flatMap((r) => r.own);
    const segments = [...new Set(all.map((set) => set.segmentIndex))].sort((a, b) => a - b);
    const rounds = [...new Set(all.map((set) => set.round))].sort((a, b) => a - b);
    const perRep = segments.length === 1;
    const reps = perRep ? repColumns(all.map((set) => set.cells)) : [];
    const first = (segment: number) => all.find((set) => set.segmentIndex === segment)!;
    const head = [
      tx("Atleta"),
      ...(rounds.length > 1 ? [tx("Volta")] : []),
      ...(perRep ? reps.map((k) => `R${k}`) : segments.map((segment) => setName({ ...first(segment), restSeconds: null }, tx))),
      tx("vs habitual"),
    ];
    const rows: TimesRow[] = reads.flatMap((r) =>
      rounds.flatMap((round) => {
        const own = r.own.filter((set) => set.round === round);
        if (!own.length) return [];
        const cells = perRep
          ? reps.map((k) => own[0].cells.filter((cell) => cell.rep === k).map(toRep))
          : segments.map((segment) => [...(own.find((set) => set.segmentIndex === segment)?.cells ?? [])].sort((a, b) => a.rep - b.rep).map(toRep));
        const swum = own.flatMap((set) => set.cells);
        return [
          {
            id: r.id,
            athlete: r.name,
            round: rounds.length > 1 ? round : null,
            cells,
            faster: swum.filter((cell) => cell.state === "faster").length,
            slower: swum.filter((cell) => cell.state === "slower").length,
            compared: swum.filter((cell) => cell.state != null).length,
          },
        ];
      }),
    );
    const by = (state: RepState | null) => reads.filter((r) => blockState(r.own) === state).map((r) => r.name);
    const list = (names: string[]) => (names.length ? names.join(", ") : tx("ninguém"));
    const fresh = by(null);
    const late = reads.map((r) => ({ name: r.name, n: r.own.flatMap((set) => set.cells).filter((cell) => cell.late).length })).filter((r) => r.n);
    const team =
      (fresh.length === reads.length
        ? `${tx("ainda sem habitual para comparar")}.`
        : `${tx("mais rápidos do que costumam")} ${list(by("faster"))}; ${tx("{n} dentro do habitual", { n: by("normal").length })}; ${tx("mais lentos")} ${list(by("slower"))}` +
          (fresh.length ? `; ${tx("ainda sem habitual:")} ${list(fresh)}` : "") +
          ".") + (late.length ? ` ${tx("Saídas atrasadas:")} ${late.map((r) => `${r.name} (${r.n})`).join(", ")}.` : "");
    tables.push({
      title: `${BLOCK_LABEL[block.type]} · ${formatMeters(workoutMeters({ ...workout, blocks: [block] }))}`,
      plan: writtenBlockLines(block)
        .map((line) => line.text)
        .join(" · ")
        .replace(/^(\d+×) · /, "$1 "),
      line: only ? "" : capital(team),
      head,
      rows,
    });
  }
  return tables;
}

const FASTER: RGB = [0, 103, 163];
const SLOWER: RGB = [179, 71, 0];
/** Width kept after a late rep's time for its dot (two spaces). */
const LATE_GAP = "  ";

/** ▲ ▼ ● as vector shapes (Helvetica has no glyphs for them), r = half size in mm, centred on (x, y). */
function shape(doc: jsPDF, kind: "faster" | "slower" | "late", x: number, y: number, r = 1.05) {
  doc.setFillColor(...(kind === "faster" ? FASTER : SLOWER));
  if (kind === "late") doc.circle(x, y, r * 0.75, "F");
  else if (kind === "faster") doc.triangle(x - r, y + r * 0.8, x + r, y + r * 0.8, x, y - r * 0.9, "F");
  else doc.triangle(x - r, y - r * 0.8, x + r, y - r * 0.8, x, y + r * 0.9, "F");
}

/** The legend in words, with the same shapes, at the foot's left. */
function legend(doc: jsPDF, y: number) {
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
  let x = MARGIN + 1.2;
  for (const [kind, word] of [
    ["faster", tx("mais rápido do que costuma")],
    ["slower", tx("mais lento do que costuma")],
    ["late", tx("saída atrasada")],
  ] as const) {
    shape(doc, kind, x, y - 1);
    doc.text(word, x + 2.6, y);
    x += 2.6 + doc.getTextWidth(word) + 6;
  }
}

/** The first baseline of a cell's text and its line step, as jspdf-autotable places it (valign middle). */
function baselines(doc: jsPDF, cell: Cell, lines: number) {
  const size = cell.styles.fontSize / doc.internal.scaleFactor;
  const step = size * doc.getLineHeightFactor();
  return { y: cell.getTextPos().y + size * 0.85 - (lines / 2) * step, step };
}

/** Each time in its colour, the " / " between them in grey and a dot after a late start, on the cell's own wrapping. */
function drawTimes(doc: jsPDF, cell: Cell, lines: string[], reps: TimeRep[]) {
  const { y, step } = baselines(doc, cell, lines.length);
  const x0 = cell.getTextPos().x;
  let next = 0;
  doc.setFont("helvetica", cell.styles.fontStyle).setFontSize(cell.styles.fontSize);
  lines.forEach((line, i) => {
    for (const match of line.matchAll(/\S+/g)) {
      const x = x0 + doc.getTextWidth(line.slice(0, match.index));
      if (match[0] === "/") {
        doc.setTextColor(...LINE).text("/", x, y + i * step);
        continue;
      }
      const rep = reps[next++];
      if (!rep) continue;
      doc.setTextColor(...(rep.mark === "faster" ? FASTER : rep.mark === "slower" ? SLOWER : INK)).text(rep.text, x, y + i * step);
      if (rep.late) shape(doc, "late", x + doc.getTextWidth(rep.text) + 1.4, y + i * step - 1.05, 0.9);
    }
  });
}

/** "▲3 ▼1" (or "dentro", or "—" without a usual), centred in the cell. */
function drawCount(doc: jsPDF, cell: Cell, row: TimesRow) {
  const { y } = baselines(doc, cell, 1);
  const mid = cell.x + cell.width / 2;
  doc.setFont("helvetica", "bold").setFontSize(cell.styles.fontSize);
  if (!row.compared || (!row.faster && !row.slower)) {
    const word = row.compared ? tx("dentro") : "—";
    doc.setFont("helvetica", "normal").setTextColor(...MUTED).text(word, mid, y, { align: "center" });
    return;
  }
  const parts = [
    ...(row.faster ? [{ kind: "faster" as const, n: String(row.faster) }] : []),
    ...(row.slower ? [{ kind: "slower" as const, n: String(row.slower) }] : []),
  ];
  const widthOf = (n: string) => 3 + doc.getTextWidth(n);
  const total = parts.reduce((sum, p) => sum + widthOf(p.n), 0) + (parts.length - 1) * 3;
  let x = mid - total / 2;
  for (const part of parts) {
    shape(doc, part.kind, x + 1.05, y - 1.1);
    doc.setTextColor(...(part.kind === "faster" ? FASTER : SLOWER)).text(part.n, x + 2.6, y);
    x += widthOf(part.n) + 3;
  }
}

export async function timesPdf(workout: Workout, tables: TimesTable[], header: Header): Promise<Blob> {
  const wide = Math.max(0, ...tables.map((table) => table.head.length)) > 11;
  const doc = await newDoc(wide ? "landscape" : "portrait");
  const { autoTable } = await import("jspdf-autotable");
  const athletes = new Set(tables.flatMap((table) => table.rows.map((row) => row.athlete))).size;
  let y = drawHeader(doc, workout, header, tx("Tempos"), {
    label: athletes === 1 ? tx("Atleta") : tx("Atletas"),
    value: athletes === 1 ? tables[0].rows[0].athlete : String(athletes),
  });
  if (!tables.length) para(doc, tx("Sem tempos nas séries principais neste treino."), MARGIN, y, 11);
  for (const table of tables) {
    y = room(doc, y, 34);
    doc.setFillColor(...NAVY).rect(MARGIN, y - 4.2, 1.2, 5.6, "F");
    y = para(doc, table.title, MARGIN + 3.5, y, 12.5, true, NAVY) + 0.6;
    y = para(doc, table.plan, MARGIN + 3.5, y, 9, false, MUTED) + 0.8;
    if (table.line) y = para(doc, table.line, MARGIN + 3.5, y, 9.5) + 1.2;
    const rounds = table.rows.some((row) => row.round != null);
    const lead = rounds ? 2 : 1;
    const last = table.head.length - 1;
    // An athlete's rounds share one name cell and one shade.
    const span = (i: number) => {
      const n = table.rows.slice(i).findIndex((row) => row.id !== table.rows[i].id);
      return n < 0 ? table.rows.length - i : n;
    };
    let group = -1;
    const body: RowInput[] = table.rows.map((row, i) => {
      const first = i === 0 || table.rows[i - 1].id !== row.id;
      if (first) group += 1;
      const fill: RGB = group % 2 ? ZEBRA : [255, 255, 255];
      const cells: CellDef[] = [];
      if (first) cells.push({ content: row.athlete, rowSpan: span(i), styles: { fontStyle: "bold", fillColor: fill, textColor: NAVY } });
      if (rounds) cells.push({ content: `#${row.round}`, styles: { fillColor: fill, textColor: MUTED, halign: "center" } });
      for (const reps of row.cells) cells.push({ content: reps.map((rep) => `${rep.text}${rep.late ? LATE_GAP : ""}`).join(" / "), styles: { fillColor: fill } });
      cells.push({ content: "", styles: { fillColor: fill } });
      return cells;
    });
    const stash = new WeakMap<Cell, string[]>();
    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN, top: MARGIN + 6, bottom: FOOT + 2 },
      head: [table.head.map((text, i) => ({ content: text, styles: { halign: i === last ? "center" : "left" } }))],
      body,
      rowPageBreak: "avoid",
      theme: "plain",
      styles: { font: "helvetica", fontSize: 9, textColor: INK, cellPadding: { top: 2.1, bottom: 2.1, left: 2.2, right: 2.2 }, lineColor: LINE, lineWidth: { bottom: 0.25 }, valign: "middle" },
      headStyles: { fillColor: NAVY, textColor: 255, fontStyle: "bold", fontSize: 8.5 },
      columnStyles: { 0: { cellWidth: wide ? 34 : 28 }, ...(rounds ? { 1: { cellWidth: 12 } } : {}), [last]: { cellWidth: 20 } },
      willDrawCell: (data) => {
        if (data.section !== "body" || data.column.index < lead) return;
        stash.set(data.cell, data.cell.text);
        data.cell.text = [];
      },
      didDrawCell: (data) => {
        if (data.section !== "body" || data.column.index < lead) return;
        const row = table.rows[data.row.index];
        const lines = stash.get(data.cell) ?? [];
        if (data.column.index === last) drawCount(doc, data.cell, row);
        else drawTimes(doc, data.cell, lines, row.cells[data.column.index - lead] ?? []);
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  }
  drawFooters(doc, legend);
  return doc.output("blob");
}
