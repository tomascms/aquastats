import type { Competition, MeetEntry, MeetResult, PersonalRecord } from "./types";

export function isNewRecord(
  records: PersonalRecord[],
  athleteId: string,
  course: Competition["course"],
  stroke: MeetEntry["stroke"],
  distanceM: number,
  resultId: string,
): boolean {
  return records.some(
    (record) =>
      record.athleteId === athleteId &&
      record.course === course &&
      record.stroke === stroke &&
      record.distanceM === distanceM &&
      record.resultId === resultId,
  );
}

export function previousResultForEvent(
  competitions: Competition[],
  entries: MeetEntry[],
  results: MeetResult[],
  entry: MeetEntry,
  excludeResultId?: string,
): { result: MeetResult; competition: Competition } | null {
  const competition = competitions.find((item) => item.id === entry.competitionId);
  if (!competition) return null;
  const matches = entries
    .filter(
      (item) =>
        item.athleteId === entry.athleteId &&
        item.stroke === entry.stroke &&
        item.distanceM === entry.distanceM &&
        competitions.find((meet) => meet.id === item.competitionId)?.course === competition.course,
    )
    .map((item) => {
      const meet = competitions.find((current) => current.id === item.competitionId);
      const result = results.find((current) => current.entryId === item.id && current.id !== excludeResultId);
      return meet && result ? { result, competition: meet } : null;
    })
    .filter((item): item is { result: MeetResult; competition: Competition } => Boolean(item))
    .sort((a, b) => b.competition.date.localeCompare(a.competition.date) || b.result.recordedAt.localeCompare(a.result.recordedAt));
  return matches.find((item) => item.result.entryId !== entry.id) ?? matches[0] ?? null;
}
