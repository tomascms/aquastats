import { tx } from "@/i18n";
import { athleteVolumeM } from "./athlete-volume";
import { courseLabel, formatEvent, SHIFT_LABEL } from "./labels";
import { workoutMeters } from "./rankings";
import { formatTime } from "./swim-time";
import type { AppState, AttendanceStatus } from "./types";

type Cell = string | number | null | undefined;

/** One CSV cell: `;`-separated, quoted when needed, and text starting with = + - @ TAB CR is prefixed with ' (spreadsheet formula injection). */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** BOM (Excel reads UTF-8) + rows joined by `;` and CRLF. */
export function toCsv(rows: Cell[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
}

const STATUS_LABEL = (status: AttendanceStatus) =>
  status === "present" ? tx("Presente") : status === "late" ? tx("Atrasado") : tx("Ausente");

const nameOf = (athletes: AppState["athletes"]) => {
  const byId = new Map(athletes.map((a) => [a.id, a.name]));
  return (id: string) => byId.get(id) ?? "";
};

export function workoutsCsv(state: Pick<AppState, "workouts" | "athletes" | "attendance">): string {
  const name = nameOf(state.athletes);
  const rows: Cell[][] = [
    [tx("Data"), tx("Turno"), tx("Título"), tx("Atleta"), tx("Metros prescritos"), tx("Metros feitos"), tx("Presença")],
  ];
  for (const workout of state.workouts) {
    const marks = state.attendance.filter((s) => s.workoutId === workout.id).flatMap((s) => s.marks);
    for (const athleteId of workout.athleteIds) {
      const mark = marks.find((m) => m.athleteId === athleteId);
      rows.push([
        workout.date,
        SHIFT_LABEL[workout.shift],
        workout.title,
        name(athleteId),
        workoutMeters(workout),
        athleteVolumeM(workout, athleteId, state.attendance),
        mark ? STATUS_LABEL(mark.status) : "",
      ]);
    }
  }
  return toCsv(rows);
}

export function resultsCsv(state: Pick<AppState, "competitions" | "meetEntries" | "meetResults" | "athletes">): string {
  const name = nameOf(state.athletes);
  const rows: Cell[][] = [[tx("Competição"), tx("Data"), tx("Piscina"), tx("Atleta"), tx("Prova"), tx("Tempo")]];
  for (const result of state.meetResults) {
    const entry = state.meetEntries.find((e) => e.id === result.entryId);
    const meet = entry && state.competitions.find((c) => c.id === entry.competitionId);
    if (!entry || !meet) continue;
    rows.push([
      meet.title,
      meet.date,
      courseLabel(meet.course),
      name(entry.athleteId),
      formatEvent(entry.distanceM, entry.stroke),
      formatTime(result.mm, result.ss, result.cc),
    ]);
  }
  return toCsv(rows);
}

export function attendanceCsv(state: Pick<AppState, "attendance" | "athletes">): string {
  const name = nameOf(state.athletes);
  const rows: Cell[][] = [[tx("Data"), tx("Grupo"), tx("Atleta"), tx("Estado"), tx("Metros")]];
  for (const session of state.attendance) {
    for (const mark of session.marks) {
      rows.push([session.date, session.groupName, name(mark.athleteId), STATUS_LABEL(mark.status), mark.volumeM]);
    }
  }
  return toCsv(rows);
}
