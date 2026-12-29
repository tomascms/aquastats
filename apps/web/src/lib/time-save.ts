"use client";

import { sameMeters } from "./distances";
import {
  commitClockParts,
  hasClockTime,
  isEmptyParts,
  isSubMinuteDistance,
  isValidSeconds,
  normalizeParts,
  precisionOfParts,
} from "./swim-time";
import type { CellRef, SplitTime, Stroke, TimeLog, TimeParts } from "./types";

const DEBOUNCE_MS = 500;

function contentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export type TimeSavePayload = {
  payload: Record<string, unknown>;
  logKey: string;
  deleting: boolean;
  idempotencyKey: string;
};

type Scheduled = TimeSavePayload & { retry: () => Promise<void> };

const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const inflight = new Map<string, Promise<void>>();
const scheduled = new Map<string, Scheduled>();
// Saves waiting on a timer (typing debounce, or a delete's undo window): how to send them now or settle the
// caller's promise, so a replaced or flushed save never leaves "Guardar" waiting forever.
type Waiting = { previous: Scheduled | undefined; undoable: boolean; resolve: () => void; run: () => void };
const waiting = new Map<string, Waiting>();

export function timeQueueKey(workoutId: string, cell: CellRef, splitAt: number | null) {
  return `${workoutId}:${cell.blockId}:${cell.athleteId}:${cell.repNumber}:${splitAt ?? "final"}`;
}

export function logKeyFromCell(workoutId: string, cell: CellRef) {
  return `${workoutId}:${cell.blockId}:${cell.athleteId}:${cell.repNumber}`;
}

/**
 * Local logs once the API confirmed a delete. A pending log for that cell is a newer edit made after the delete
 * (e.g. "Desfazer" after it was sent): it stays, and its own save puts the time back on the server.
 */
export function withDeleteConfirmed(logs: TimeLog[], logKey: string): TimeLog[] {
  return logs.filter((log) => log.pending || logKeyFromCell(log.workoutId, log) !== logKey);
}

export function isTimeComplete(parts: TimeParts, distanceM?: number | null): boolean {
  const next = commitClockParts(parts);
  if (isEmptyParts(next) || !isValidSeconds(next.ss)) return false;
  if (isSubMinuteDistance(distanceM)) return next.ss.length === 2;
  return next.ss.length === 2 && next.cc.length === 2;
}

/**
 * Enter or moving to another cell confirms the time once the seconds are typed: the hundredths may be left out
 * (whole seconds). isTimeComplete stays the rule for saving while typing. Raw parts: a 1-digit ss is still half-typed.
 */
export function isTimeConfirmed(parts: TimeParts, distanceM?: number | null): boolean {
  if (isTimeComplete(parts, distanceM)) return true;
  return parts.ss.length === 2 && !isEmptyParts(parts) && isValidSeconds(parts.ss);
}

export function buildTimeDraft(
  workoutId: string,
  cell: CellRef,
  parts: TimeParts,
  splitAt: number | null,
  stroke: Stroke | "",
  existing: TimeLog | undefined,
  skipped = false,
  // A retry of an unsent edit: the moment it was typed (see TimeLog.editedAt).
  editedAt?: string,
): TimeSavePayload | null {
  // Before the commit pads the hundredths: "31" stays whole seconds, "31,4" tenths.
  const typedPrecision = precisionOfParts(parts);
  parts = commitClockParts(parts);
  if (!isEmptyParts(parts) && !isValidSeconds(parts.ss)) return null;
  const empty = isEmptyParts(parts);
  const normalized = empty ? { mm: 0, ss: 0, cc: 0 } : normalizeParts(parts);
  const nextStroke = stroke || existing?.stroke || "free";
  const splits: SplitTime[] = [...(existing?.splits ?? [])].filter((split) => hasClockTime(split.mm, split.ss, split.cc));
  let mm = existing?.mm ?? 0;
  let ss = existing?.ss ?? 0;
  let cc = existing?.cc ?? 0;
  // A split edit keeps the final time, and so its precision.
  let precisionCs = existing?.precisionCs ?? 1;
  let hasFinal = hasClockTime(mm, ss, cc);

  if (splitAt == null) {
    hasFinal = !empty;
    mm = empty ? 0 : normalized.mm;
    ss = empty ? 0 : normalized.ss;
    cc = empty ? 0 : normalized.cc;
    precisionCs = empty ? 1 : typedPrecision;
  } else if (empty) {
    const index = splits.findIndex((item) => sameMeters(item.atM, splitAt));
    if (index >= 0) splits.splice(index, 1);
  } else {
    const nextSplit: SplitTime = { atM: splitAt, mm: normalized.mm, ss: normalized.ss, cc: normalized.cc };
    const index = splits.findIndex((item) => sameMeters(item.atM, splitAt));
    if (index >= 0) splits[index] = nextSplit;
    else splits.push(nextSplit);
    splits.sort((a, b) => a.atM - b.atM);
  }

  const logKey = logKeyFromCell(workoutId, cell);
  const deleting = !hasFinal && splits.length === 0 && !skipped;
  const recordedAt = existing?.recordedAt ?? new Date().toISOString();
  const stableId = existing?.id ?? crypto.randomUUID();
  // When the coach made this edit: the API keeps the latest edit, so a late retry cannot overwrite a newer time.
  const clientUpdatedAt = editedAt ?? new Date().toISOString();
  // The key must change with the value: the API rejects a reused key carrying a different body (409),
  // which silently dropped every edit of an already-saved time.
  const fingerprint = contentHash(
    // The edit time is part of it: going back to an earlier value (31.40 -> 31.20 -> 31.40) is a new request,
    // not a replay of the first one (which the API would answer from its idempotency cache without saving).
    (deleting ? "delete" : JSON.stringify({ mm, ss, cc, precisionCs, splits, stroke: nextStroke, skipped })) + clientUpdatedAt,
  );
  // Keep it short: the API caps keys, and a truncated key would drop the fingerprint.
  const idempotencyKey = `t-${stableId}-${fingerprint}`;

  const payload = deleting
    ? {
        id: existing?.id ?? "",
        workoutId,
        blockId: cell.blockId,
        athleteId: cell.athleteId,
        repNumber: cell.repNumber,
        mm: 0,
        ss: 0,
        cc: 0,
        precisionCs: 1,
        splits: [],
        stroke: nextStroke,
        skipped: false,
        recordedAt,
        clientUpdatedAt,
      }
    : {
        id: stableId,
        workoutId,
        blockId: cell.blockId,
        athleteId: cell.athleteId,
        repNumber: cell.repNumber,
        mm,
        ss,
        cc,
        precisionCs,
        splits,
        stroke: nextStroke,
        skipped,
        recordedAt,
        clientUpdatedAt,
      };

  return { payload, logKey, deleting, idempotencyKey };
}

export function cancelScheduledTimeSave(queueKey: string) {
  const timer = debounceTimers.get(queueKey);
  if (timer) clearTimeout(timer);
  debounceTimers.delete(queueKey);
}

export function scheduleTimeSave(
  queueKey: string,
  draft: TimeSavePayload,
  execute: () => Promise<void>,
  options: { immediate?: boolean; complete?: boolean; delayMs?: number },
): Promise<void> {
  // A newer edit of the same time replaces the one still waiting (it carries the value and its own errors).
  const superseded = waiting.get(queueKey);
  waiting.delete(queueKey);
  superseded?.resolve();
  const previous = superseded?.undoable ? superseded.previous : scheduled.get(queueKey);
  scheduled.set(queueKey, { ...draft, retry: execute });
  cancelScheduledTimeSave(queueKey);

  // A delete with delayMs sends nothing before its undo window ends; cancelDelayedTimeSave puts the queue back.
  const undoMs = draft.deleting ? options.delayMs : undefined;
  if (!undoMs && (options.immediate || draft.deleting)) {
    return runTimeSave(queueKey, execute);
  }
  if (!undoMs && !options.complete) {
    return inflight.get(queueKey) ?? Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const run = () => {
      waiting.delete(queueKey);
      runTimeSave(queueKey, execute).then(resolve, reject);
    };
    waiting.set(queueKey, { previous, undoable: Boolean(undoMs), resolve, run });
    debounceTimers.set(queueKey, setTimeout(run, undoMs ?? DEBOUNCE_MS));
  });
}

async function runTimeSave(queueKey: string, execute: () => Promise<void>) {
  cancelScheduledTimeSave(queueKey);
  const previous = inflight.get(queueKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(execute);
  inflight.set(queueKey, next);
  try {
    await next;
    if (scheduled.get(queueKey)?.retry === execute) scheduled.delete(queueKey);
  } finally {
    if (inflight.get(queueKey) === next) inflight.delete(queueKey);
  }
}

/** Undo a delete still in its window: nothing is sent and the queue is back as it was. False once it was sent. */
export function cancelDelayedTimeSave(queueKey: string): boolean {
  const item = waiting.get(queueKey);
  if (!item?.undoable) return false;
  waiting.delete(queueKey);
  cancelScheduledTimeSave(queueKey);
  if (item.previous) scheduled.set(queueKey, item.previous);
  else scheduled.delete(queueKey);
  item.resolve();
  return true;
}

export async function flushTimeSave(queueKey: string): Promise<void> {
  const timed = waiting.get(queueKey);
  if (timed) {
    timed.run();
    return inflight.get(queueKey);
  }
  const item = scheduled.get(queueKey);
  if (!item) return inflight.get(queueKey) ?? Promise.resolve();
  return runTimeSave(queueKey, item.retry);
}

export async function flushAllTimeSaves(): Promise<void> {
  const keys = [...scheduled.keys()];
  await Promise.all(keys.map((key) => flushTimeSave(key)));
  await Promise.all([...inflight.values()]);
}

export function listScheduledTimeKeys() {
  return [...scheduled.keys()];
}

/**
 * Signing out: saves still in memory must not go out later as the next account (a timer, or its "Guardar").
 * What did not reach the API is already kept as unsent times on the device, for this team's coaches.
 */
export function clearTimeSaveQueues() {
  for (const timer of debounceTimers.values()) clearTimeout(timer);
  debounceTimers.clear();
  for (const item of waiting.values()) item.resolve();
  waiting.clear();
  scheduled.clear();
  inflight.clear();
}
