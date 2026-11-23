import type { jsPDF } from "jspdf";
import { tx } from "@/i18n";
import { BLOCK_LABEL, SHIFT_LABEL, displayTitle, formatDatePt } from "@/lib/labels";
import { formatMeters, workoutMeters } from "@/lib/rankings";
import type { Workout } from "@/lib/types";
import { writtenBlockLines } from "@/lib/workout-text";

/* PDF of a workout (spec 6.4): text and tables only, Helvetica (WinAnsi covers PT-PT accents). */

export const MARGIN = 16;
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

export async function newDoc(): Promise<jsPDF> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setFont("helvetica", "normal");
  return doc;
}

/** Moves to a new page when fewer than `need` mm are left; returns the y to write at. */
export function room(doc: jsPDF, y: number, need: number): number {
  if (y + need <= doc.internal.pageSize.getHeight() - MARGIN) return y;
  doc.addPage();
  return MARGIN;
}

/** Club, date, group and the workout's name; returns the y below it. */
export function drawHeader(doc: jsPDF, workout: Workout, header: Header, kind: string): number {
  doc.setFont("helvetica", "bold").setFontSize(16);
  doc.text(displayTitle(workout.title), MARGIN, MARGIN + 4);
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(90);
  const line = [kind, header.team, `${formatDatePt(workout.date)} · ${SHIFT_LABEL[workout.shift]}`, header.group].filter(Boolean).join(" · ");
  doc.text(line, MARGIN, MARGIN + 10);
  doc.setTextColor(0);
  return MARGIN + 19;
}

/** Wrapped text at x; returns the y below it. */
export function para(doc: jsPDF, text: string, x: number, y: number, size: number, bold = false): number {
  doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
  const lines = doc.splitTextToSize(text, doc.internal.pageSize.getWidth() - MARGIN - x) as string[];
  const step = size * 0.45;
  for (const line of lines) {
    y = room(doc, y, step);
    doc.text(line, x, y);
    y += step;
  }
  return y;
}

export async function planPdf(workout: Workout, header: Header): Promise<Blob> {
  const doc = await newDoc();
  let y = drawHeader(doc, workout, header, tx("Plano"));
  for (const block of workout.blocks) {
    y = room(doc, y, 14);
    y = para(doc, `${BLOCK_LABEL[block.type]} · ${formatMeters(workoutMeters({ ...workout, blocks: [block] }))}`, MARGIN, y, 12, true) + 1;
    for (const line of writtenBlockLines(block)) y = para(doc, line.text, MARGIN + 5 * line.indent, y, 11);
    y += 3;
  }
  para(doc, `${tx("Total")}: ${formatMeters(workoutMeters(workout))}`, MARGIN, y + 1, 12, true);
  return doc.output("blob");
}
