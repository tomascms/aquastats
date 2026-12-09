import type { jsPDF } from "jspdf";
import type { CellDef, RowInput } from "jspdf-autotable";
import { intlLocale, tx } from "@/i18n";
import { formatDistance } from "@/lib/distances";
import { BLOCK_LABEL, SHIFT_LABEL, courseLabel, displayTitle } from "@/lib/labels";
import { formatMeters, workoutMeters } from "@/lib/rankings";
import { formatSendOff } from "@/lib/send-off";
import { betweenRoundsCount, readySegments } from "@/lib/set";
import type { SetSegment, Workout, WorkoutBlock } from "@/lib/types";
import { writtenSegmentLines } from "@/lib/workout-text";

/* PDF of a workout (spec 6.4): the plan as one table, like a coach's own sheet. Helvetica (WinAnsi covers PT-PT). */

export type RGB = [number, number, number];
export const MARGIN = 14;
export const NAVY: RGB = [11, 37, 69];
export const SOFT: RGB = [228, 238, 248];
export const LINE: RGB = [216, 226, 235];
export const MUTED: RGB = [91, 107, 123];
export const INK: RGB = [24, 33, 43];
export const ZEBRA: RGB = [246, 249, 252];
/** Room kept at the foot of each page for the footer. */
export const FOOT = 16;
export type Header = { team: string; group: string };

/** "João Ávila" → "joao-avila". */
const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export const fileName = (kind: "plano" | "tempos", workout: Workout, who: string) =>
  `aquastats-${kind}-${[workout.date, slug(who)].filter(Boolean).join("-")}.pdf`;

export const planFileName = (workout: Workout, group: string) => fileName("plano", workout, group);

export const metres = (n: number) => new Intl.NumberFormat(intlLocale()).format(n);

export async function newDoc(orientation: "portrait" | "landscape" = "portrait"): Promise<jsPDF> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation });
  doc.setFont("helvetica", "normal");
  return doc;
}

/** Moves to a new page when fewer than `need` mm are left; returns the y to write at. */
export function room(doc: jsPDF, y: number, need: number): number {
  if (y + need <= doc.internal.pageSize.getHeight() - FOOT) return y;
  doc.addPage();
  return MARGIN + 6;
}

/** Wrapped text at x; returns the y below it. */
export function para(doc: jsPDF, text: string, x: number, y: number, size: number, bold = false, color: RGB = INK): number {
  doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size).setTextColor(...color);
  const lines = doc.splitTextToSize(text, doc.internal.pageSize.getWidth() - MARGIN - x) as string[];
  const step = size * 0.45;
  for (const line of lines) {
    y = room(doc, y, step);
    doc.text(line, x, y);
    y += step;
  }
  doc.setTextColor(0);
  return y;
}

const longDate = (iso: string) => {
  const text = new Intl.DateTimeFormat(intlLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${iso}T12:00:00`));
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The brand band, the workout's name and day, and one figure on the right; returns the y below it. */
export function drawHeader(doc: jsPDF, workout: Workout, header: Header, kind: string, figure: { label: string; value: string }): number {
  const width = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY).rect(0, 0, width, 12, "F");
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(11).text("aquastats", MARGIN, 7.8);
  doc.setFont("helvetica", "normal").setFontSize(9).text([kind, header.team].filter(Boolean).join("  ·  "), width - MARGIN, 7.8, { align: "right" });

  doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(...MUTED).text(figure.label.toUpperCase(), width - MARGIN, 20, { align: "right" });
  doc.setFontSize(20).setTextColor(...NAVY).text(figure.value, width - MARGIN, 28, { align: "right" });
  const figureWidth = doc.getTextWidth(figure.value);

  const title = doc.splitTextToSize(displayTitle(workout.title), width - 2 * MARGIN - figureWidth - 8) as string[];
  doc.text(title, MARGIN, 28);
  let y = 28 + (title.length - 1) * 8 + 6.5;
  const meta = [longDate(workout.date), SHIFT_LABEL[workout.shift], courseLabel(workout.course), header.group, workout.focus].filter(Boolean).join("  ·  ");
  y = para(doc, meta, MARGIN, y, 10, false, MUTED);
  doc.setDrawColor(...LINE).setLineWidth(0.3).line(MARGIN, y, width - MARGIN, y);
  return y + 7;
}

/** Page numbers on every page, a slim band on the pages after the first, and `extra` at the foot's left. */
export function drawFooters(doc: jsPDF, extra?: (doc: jsPDF, y: number) => void) {
  const total = doc.getNumberOfPages();
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  for (let page = 1; page <= total; page += 1) {
    doc.setPage(page);
    if (page > 1) doc.setFillColor(...NAVY).rect(0, 0, width, 3, "F");
    doc.setDrawColor(...LINE).setLineWidth(0.3).line(MARGIN, height - 11, width - MARGIN, height - 11);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
    doc.text(tx("Página {n} de {total}", { n: page, total }), width - MARGIN, height - 6.5, { align: "right" });
    if (extra) extra(doc, height - 6.5);
    else doc.text("aquastats", MARGIN, height - 6.5);
  }
  doc.setTextColor(0);
}

export type PlanRow = {
  block: number;
  type: WorkoutBlock["type"];
  /** Set on a block's first row: its name, its metres and how many rows it spans. */
  part: { label: string; metres: number; span: number } | null;
  /** "2×" over the block's sets (on the first), "#1" per round when the rounds differ, "" otherwise. */
  rounds: { text: string; span: number } | null;
  text: string;
  sendOff: string;
  metres: number;
  between: boolean;
};

/** One send-off per segment ("1'30"); several when its reps differ ("1'30 / 1'20"); none without send-offs. */
function sendOffOf(segment: SetSegment, noSendOff: boolean): string[] {
  if (noSendOff) return [];
  const own = segment.parts?.length || !segment.details.length ? [segment.sendOffSeconds] : segment.details.map((detail) => detail.sendOffSeconds);
  const lines = [[...new Set(own)].map(formatSendOff).join(" / ")];
  for (const band of segment.bands ?? []) lines.push(tx("Grupo {group} a {time}", { group: band.group, time: formatSendOff(band.sendOffSeconds) }));
  return lines;
}

/** The plan as rows of one table: what to swim, on what send-off, how many metres (with the rounds). */
export function planRows(workout: Workout): PlanRow[] {
  const rows: PlanRow[] = [];
  workout.blocks.forEach((block, index) => {
    const segments = readySegments(block);
    const rounds = Math.max(1, block.rounds || 1);
    const label = BLOCK_LABEL[block.type];
    const total = workoutMeters({ ...workout, blocks: [block] });
    const showStart = block.type !== "warmup" && block.type !== "recovery";
    const vary = rounds > 1 && segments.some((segment) => (segment.roundGear ?? []).slice(0, rounds).some(Boolean));
    const own: PlanRow[] = [];
    const entries = vary ? Array.from({ length: rounds }, (_, r) => segments.map((segment, i) => ({ segment, round: r + 1, first: i === 0 }))).flat() : segments.map((segment, i) => ({ segment, round: 1, first: i === 0 }));
    for (const { segment, round, first } of entries) {
      const sends = sendOffOf(segment, block.noSendOff);
      // Reps on different send-offs keep each send-off next to its reps.
      const inline = sends.length > 0 && sends[0].includes(" / ");
      const lines = writtenSegmentLines(segment, block.noSendOff || !inline, showStart, round);
      own.push({
        block: index,
        type: block.type,
        part: null,
        rounds: vary ? (first ? { text: `#${round}`, span: segments.length } : null) : rounds > 1 && own.length === 0 ? { text: `${rounds}×`, span: segments.length } : null,
        text: lines.map((line) => `${line.indent ? "· " : ""}${line.text}`).join("\n"),
        sendOff: inline ? sends.slice(1).join("\n") : sends.join("\n"),
        metres: (vary ? 1 : rounds) * (segment.reps || 0) * (segment.distanceM || 0),
        between: false,
      });
    }
    if (!entries.length) own.push({ block: index, type: block.type, part: null, rounds: null, text: "—", sendOff: "", metres: 0, between: false });
    const count = betweenRoundsCount(rounds, block.betweenRounds);
    if (block.betweenRounds && count > 0) {
      const distance = formatDistance(block.betweenRounds.distanceM);
      own.push({
        block: index,
        type: block.type,
        part: null,
        rounds: null,
        text: block.betweenRounds.afterEach ? tx("Suave no fim de cada série: {distance}m", { distance }) : tx("Suave entre séries: {distance}m", { distance }),
        sendOff: "",
        metres: count * block.betweenRounds.distanceM,
        between: true,
      });
    }
    own[0].part = { label, metres: total, span: own.length };
    rows.push(...own);
  });
  return rows;
}

export async function planPdf(workout: Workout, header: Header): Promise<Blob> {
  const doc = await newDoc();
  const { autoTable } = await import("jspdf-autotable");
  const total = workoutMeters(workout);
  const y = drawHeader(doc, workout, header, tx("Plano"), { label: tx("Total"), value: formatMeters(total) });
  const rows = planRows(workout);
  const fill = (row: PlanRow): RGB => (row.block % 2 ? ZEBRA : [255, 255, 255]);
  const body: RowInput[] = rows.map((row) => {
    const cells: CellDef[] = [];
    if (row.part) {
      const main = row.type === "main";
      cells.push({
        content: `${row.part.label}\n${formatMeters(row.part.metres)}`,
        rowSpan: row.part.span,
        styles: { fontStyle: "bold", fillColor: main ? SOFT : fill(row), textColor: NAVY, valign: "middle" },
      });
    }
    if (row.rounds) cells.push({ content: row.rounds.text, rowSpan: row.rounds.span, styles: { fontStyle: "bold", halign: "center", valign: "middle", fillColor: fill(row), textColor: NAVY } });
    else if (row.between || !rows.some((other) => other.block === row.block && other.rounds)) cells.push({ content: "", styles: { fillColor: fill(row) } });
    const style = { fillColor: fill(row), ...(row.between ? { fontStyle: "italic" as const, textColor: MUTED } : {}) };
    cells.push({ content: row.text, styles: style });
    cells.push({ content: row.sendOff, styles: style });
    cells.push({ content: row.metres ? metres(row.metres) : "", styles: { ...style, halign: "right" } });
    return cells;
  });
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, top: MARGIN + 6, bottom: FOOT + 2 },
    head: [[tx("Parte"), tx("Voltas"), tx("Série"), tx("Intervalo"), { content: tx("Metros"), styles: { halign: "right" } }]],
    body,
    foot: [[{ content: tx("Total"), colSpan: 4 }, { content: metres(total), styles: { halign: "right" } }]],
    showFoot: "lastPage",
    rowPageBreak: "avoid",
    theme: "plain",
    styles: { font: "helvetica", fontSize: 9.5, textColor: INK, cellPadding: { top: 2.4, bottom: 2.4, left: 2.5, right: 2.5 }, lineColor: LINE, lineWidth: { bottom: 0.25 }, valign: "middle" },
    headStyles: { fillColor: NAVY, textColor: 255, fontStyle: "bold", fontSize: 9 },
    footStyles: { fillColor: SOFT, textColor: NAVY, fontStyle: "bold", fontSize: 10.5 },
    columnStyles: { 0: { cellWidth: 30 }, 1: { cellWidth: 16 }, 3: { cellWidth: 32 }, 4: { cellWidth: 20 } },
  });
  drawFooters(doc);
  return doc.output("blob");
}
