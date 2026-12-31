"use client";

import { useEffect, useSyncExternalStore } from "react";
import { tx, txDynamic } from "@/i18n";
import { api, formatApiError, type ApiError } from "./api";
import { addDays, todayIso } from "./dates";
import { toast } from "./toast";
import {
  buildTimeDraft,
  cancelDelayedTimeSave,
  clearTimeSaveQueues,
  flushAllTimeSaves as flushAllScheduledTimeSaves,
  isTimeComplete,
  scheduleTimeSave as enqueueTimeSave,
  timeQueueKey,
  withDeleteConfirmed,
  type TimeSavePayload,
} from "./time-save";
import { sameMeters } from "./distances";
import { meetTitle, treinoTitle } from "./labels";
import { flattenInner, flatRepNumber, innerCount, persistDraft } from "./set";
import { analyzeRace } from "./race";
import { RECENT_DAYS, takeEarlySnapshot } from "./early-snapshot";
import {
  commitClockParts,
  EMPTY_PARTS,
  fromCentiseconds,
  hasClockTime,
  isEmptyParts,
  isValidSeconds,
  normalizeParts,
  partsFromNumbers,
} from "./swim-time";
import type {
  AppState,
  Athlete,
  AthleteInput,
  AttendanceSession,
  BlockType,
  CellRef,
  Competition,
  CompetitionInput,
  Goal,
  GoalInput,
  HrSession,
  MeetEntry,
  MeetResult,
  RaceSession,
  SeasonPlan,
  SeedRecord,
  SplitTime,
  Stroke,
  TimeDelete,
  TimeLog,
  TimeParts,
  Workout,
  WellnessEntry,
  WorkoutInput,
} from "./types";

export type MeetFileOptions = {
  dryRun?: boolean;
  clubKey?: string;
  mapping?: Record<string, string>;
  competitionId?: string;
  /** Regulations creating a new competition: what the coach confirmed. */
  title?: string;
  course?: "scm" | "lcm";
  date?: string;
  endDate?: string;
};

export type SwimRankingsImport = {
  found: number;
  added: number;
  updated: number;
  kept: number;
  records: { course: string; stroke: string; distanceM: number; timeS: number; date: string | null; meet: string; action: "added" | "updated" | "kept" | "team" }[];
};

export type MeetFileSummary = {
  kind: "entries" | "results" | "rules";
  status: "needsClub" | "needsCompetition" | "ready" | "done";
  competition?: Competition;
  facts?: { label: string; value: string }[];
  meet: { name: string; city: string; course: "scm" | "lcm" | ""; date: string; endDate: string };
  clubs?: { key: string; name: string; code: string | null; athletes: number }[];
  club?: { key: string; name: string };
  competitionId?: string | null;
  competitionTitle?: string;
  createsCompetition?: boolean;
  athletes?: { name: string; events: number }[];
  unmatched?: { key: string; name: string; birthDate: string | null }[];
  teamAthletes?: { id: string; name: string }[];
  entries?: number;
  results?: number;
};

const LOCAL_KEYS =["swimanalytics-ui-v9", "swimanalytics-ui-v8"];
// Before: one list on the phone for whoever signed in next (another team's coach got them, A-12).
const LEGACY_PENDING_KEY = "aquastats-pending-times-v1";
// Unsent times and clears, per team: only that team's coaches pick them up on a shared phone.
const PENDING_PREFIX = "aquastats-pending-v2:";

type Me = {
  id: string;
  role: "coach" | "swimmer" | "pending";
  teamName: string | null;
  teamId?: string | null;
  joinCode?: string | null;
  athleteId?: string | null;
  next?: string;
  termsCurrent?: boolean;
};

type Snapshot = {
  teamName: string;
  joinCode?: string | null;
  swimmerId?: string;
  athletes: Athlete[];
  workouts: Workout[];
  timeLogs: TimeLog[];
  competitions: Competition[];
  meetEntries: MeetEntry[];
  meetResults: MeetResult[];
  raceSessions?: RaceSession[];
  seasonPlans?: SeasonPlan[];
  attendance?: AttendanceSession[];
  goals?: Goal[];
  hrSessions?: HrSession[];
};

function emptyState(): AppState {
  return {
    role: null,
    swimmerId: "",
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    syncing: false,
    historyLoaded: false,
    historyError: false,
    teamName: "",
    joinCode: "",
    newTerms: false,
    athletes: [],
    workouts: [],
    timeLogs: [],
    timeDeletes: [],
    competitions: [],
    meetEntries: [],
    meetResults: [],
    raceSessions: [],
    seasonPlans: [],
    attendance: [],
    goals: [],
    hrSessions: [],
  };
}

let state: AppState = emptyState();
const serverState: AppState = emptyState();
let bootstrapped = false;
let bootError: string | null = null;
let pendingRetryTimer: number | null = null;
/** The team whose unsent times this session reads and writes on the device: a coach's, once the session is known. */
let pendingTeam: string | null = null;
const listeners = new Set<() => void>();

function requiresAuthBootstrap() {
  if (typeof window === "undefined") return false;
  // The invite page (/entrar/CODE) must know the session too, or it never finishes joining.
  if (window.location.pathname.startsWith("/entrar/")) return true;
  return ["/coach", "/swimmer", "/escolher"].some(
    (prefix) => window.location.pathname === prefix || window.location.pathname.startsWith(`${prefix}/`),
  );
}

export function getSnapshot() {
  return state;
}

function getServerSnapshot() {
  return serverState;
}

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setState(patch: Partial<AppState> | ((current: AppState) => AppState)) {
  state = typeof patch === "function" ? patch(state) : { ...state, ...patch };
  persistPendingTimes(state);
  emit();
}

function isUnsentTime(log: TimeLog) {
  return log.pending && (log.skipped || hasClockTime(log.mm, log.ss, log.cc) || (log.splits?.length ?? 0) > 0);
}

function persistPendingTimes(current: AppState) {
  // Before the session is known (or after signing out) nothing is written: another team's list stays as it is.
  if (typeof window === "undefined" || !pendingTeam) return;
  const times = current.timeLogs.filter(isUnsentTime);
  const key = PENDING_PREFIX + pendingTeam;
  try {
    if (times.length || current.timeDeletes.length) localStorage.setItem(key, JSON.stringify({ times, deletes: current.timeDeletes }));
    else localStorage.removeItem(key);
  } catch {
    // Storage full or blocked: the times stay in memory and keep retrying.
  }
}

function readStoredList<T>(key: string, field: "times" | "deletes"): T[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null") as unknown;
    // The old list was a bare array of times.
    const list = Array.isArray(parsed) ? (field === "times" ? parsed : []) : (parsed as Record<string, unknown> | null)?.[field];
    return Array.isArray(list) ? (list as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * The team's unsent times and clears kept on this phone, into memory before the snapshot is merged around them
 * (merging first would write the team's list back without them).
 */
function loadPendingTimes() {
  if (typeof window === "undefined" || !pendingTeam) return;
  const key = PENDING_PREFIX + pendingTeam;
  const times = readStoredList<TimeLog>(key, "times");
  const deletes = readStoredList<TimeDelete>(key, "deletes");
  if (!times.length && !deletes.length) return;
  setState((current) => {
    const stored = new Set([...times.map((log) => timeLogKey(log)), ...deletes.map((item) => item.key)]);
    return {
      ...current,
      timeLogs: [...current.timeLogs.filter((log) => !stored.has(timeLogKey(log))), ...times.map((log) => ({ ...log, pending: true }))],
      timeDeletes: [...current.timeDeletes.filter((item) => !stored.has(item.key)), ...deletes],
    };
  });
}

/** The old shared list (one per phone): only times of this team's workouts are taken; the rest waits for its team. */
function adoptLegacyPendingTimes() {
  if (typeof window === "undefined" || !pendingTeam) return;
  const legacy = readStoredList<TimeLog>(LEGACY_PENDING_KEY, "times");
  if (!legacy.length) return;
  const ours = new Set(state.workouts.map((workout) => workout.id));
  const adopted = legacy.filter((log) => ours.has(log.workoutId));
  if (adopted.length) {
    const keys = new Set(adopted.map((log) => timeLogKey(log)));
    // Stored under the team first, then taken off the old list.
    setState((current) => ({
      ...current,
      timeLogs: [...current.timeLogs.filter((log) => !keys.has(timeLogKey(log))), ...adopted.map((log) => ({ ...log, pending: true }))],
    }));
  }
  const others = legacy.filter((log) => !ours.has(log.workoutId));
  try {
    if (others.length) localStorage.setItem(LEGACY_PENDING_KEY, JSON.stringify(others));
    else localStorage.removeItem(LEGACY_PENDING_KEY);
  } catch {
    // Left as it was.
  }
}

function wipeLegacyStorage() {
  if (typeof window === "undefined") return;
  for (const key of LOCAL_KEYS) localStorage.removeItem(key);
}

function timeLogKey(log: Pick<TimeLog, "workoutId" | "blockId" | "athleteId" | "repNumber">) {
  return `${log.workoutId}:${log.blockId}:${log.athleteId}:${log.repNumber}`;
}

const HISTORY_DELAY_MS = 2000;
const recentSince = () => addDays(todayIso(), -RECENT_DAYS);

/** With `since`, the snapshot only holds workouts from that day on: older ones already loaded are kept. */
function applySnapshot(snapshot: Snapshot, role: AppState["role"], swimmerId = "", since?: string) {
  // Unsynced local edits win over the server copy until the save is confirmed.
  const pendingLogs = state.timeLogs.filter((log) => log.pending);
  const olderWorkouts = since ? state.workouts.filter((workout) => workout.date < since) : [];
  const olderIds = new Set(olderWorkouts.map((workout) => workout.id));
  const olderLogs = state.timeLogs.filter((log) => !log.pending && olderIds.has(log.workoutId));
  // Competitions follow the same window: keep the older ones already merged from the history.
  const shownMeets = new Set(snapshot.competitions.map((meet) => meet.id));
  const olderMeets = since ? state.competitions.filter((meet) => meet.date < since && !shownMeets.has(meet.id)) : [];
  const olderMeetIds = new Set(olderMeets.map((meet) => meet.id));
  const olderEntries = state.meetEntries.filter((entry) => olderMeetIds.has(entry.competitionId));
  const olderEntryIds = new Set(olderEntries.map((entry) => entry.id));
  const olderResults = state.meetResults.filter((result) => olderEntryIds.has(result.entryId));
  // Attendance too (same window since the API cut it by date).
  const shownAttendance = new Set((snapshot.attendance ?? []).map((session) => session.id));
  const olderAttendance = since ? state.attendance.filter((session) => session.date < since && !shownAttendance.has(session.id)) : [];
  const pendingKeys = new Set(pendingLogs.map((log) => timeLogKey(log)));
  // A clear not yet confirmed: the server copy would put the time back on screen.
  for (const item of state.timeDeletes) pendingKeys.add(item.key);
  setState({
    role,
    swimmerId: snapshot.swimmerId || swimmerId,
    teamName: snapshot.teamName,
    joinCode: snapshot.joinCode || "",
    // The database sorts by byte order ("Álvaro" after "Zé", "Atleta 10" before "Atleta 2").
    athletes: [...snapshot.athletes].sort((a, b) => a.name.localeCompare(b.name, "pt", { numeric: true, sensitivity: "base" })),
    workouts: [...snapshot.workouts, ...olderWorkouts],
    timeLogs: [
      ...olderLogs,
      ...snapshot.timeLogs
        .filter((log) => !pendingKeys.has(timeLogKey(log)))
        .map((log) => ({ ...log, pending: false, stroke: (log.stroke || "") as TimeLog["stroke"] })),
      ...pendingLogs,
    ],
    competitions: [...snapshot.competitions.map((meet) => ({ ...meet, endDate: meet.endDate || meet.date })), ...olderMeets],
    meetEntries: [...snapshot.meetEntries, ...olderEntries],
    meetResults: [...snapshot.meetResults, ...olderResults],
    raceSessions: (snapshot.raceSessions ?? []).map((session) => ({
      ...session,
      officialTimeS: session.officialTimeS ?? 0,
      entryId: session.entryId ?? null,
      laps: session.laps ?? [],
    })),
    seasonPlans: snapshot.seasonPlans ?? [],
    attendance: [...(snapshot.attendance ?? []), ...olderAttendance],
    goals: snapshot.goals ?? [],
    hrSessions: snapshot.hrSessions ?? [],
    syncing: false,
    historyLoaded: since ? state.historyLoaded : true,
  });
}

export async function hydrate() {
  wipeLegacyStorage();
  try {
    // Snapshot and session at once (the snapshot usually started in the page's <head>); without a team: 403, ignored.
    const since = recentSince();
    const early = takeEarlySnapshot<Snapshot>(since).then(
      (snapshot) => snapshot ?? api<Snapshot>(`/api/v1/snapshot?since=${since}`).catch(() => null),
    );
    const me = await api<Me>("/api/v1/auth/me");
    setState({ newTerms: me.termsCurrent === false });
    // Unsent times belong to the team they were typed for: only a coach of that team picks them up here.
    const team = me.role === "coach" && me.teamId ? me.teamId : null;
    if (team !== pendingTeam) {
      // Another team (or none): what is in memory stays stored under its own team, out of this session.
      state = { ...state, timeLogs: state.timeLogs.filter((log) => !log.pending), timeDeletes: [] };
      clearTimeSaveQueues();
      pendingTeam = team;
    }
    loadPendingTimes();
    if (me.role === "coach" || (me.role === "swimmer" && me.teamId)) {
      const snapshot = (await early) ?? (await api<Snapshot>(`/api/v1/snapshot?since=${since}`));
      applySnapshot(snapshot, me.role, me.athleteId || "", since);
      adoptLegacyPendingTimes();
      // After the first paint: on a phone network the history (megabytes) would compete with the page itself.
      setTimeout(() => void loadOlderHistory(since), HISTORY_DELAY_MS);
    } else if (me.role === "swimmer") {
      const profile = await api<Athlete>("/api/v1/swimmer/profile");
      setState({
        role: me.role,
        swimmerId: profile.id,
        teamName: "",
        joinCode: "",
        athletes: [profile],
        workouts: [],
        timeLogs: [],
        competitions: [],
        meetEntries: [],
        meetResults: [],
        raceSessions: [],
        seasonPlans: [],
        attendance: [],
        syncing: false,
      });
    } else {
      setState({
        role: me.role,
        teamName: me.teamName || "",
        joinCode: me.joinCode || "",
        athletes: [],
        workouts: [],
        timeLogs: [],
        competitions: [],
        meetEntries: [],
        meetResults: [],
        raceSessions: [],
        seasonPlans: [],
        attendance: [],
        syncing: false,
      });
    }
    bootError = null;
    if (state.timeLogs.some((log) => log.pending) || state.timeDeletes.length) void retryPendingTimeLogs();
    if (me.teamId && (me.role === "coach" || me.role === "swimmer")) void syncWatches();
    if (me.teamId && me.role === "coach") void syncLiveMeets();
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 401) {
      // Signed out elsewhere or expired: the unsent times stay stored until this team's coach signs in again.
      pendingTeam = null;
      state = emptyState();
      bootError = null;
    } else {
      bootError = txDynamic((error as { detail?: string }).detail || "Não foi possível ligar à API.");
      setState({ role: null });
    }
    emit();
  } finally {
    bootstrapped = true;
    emit();
  }
}

/** Pulls new watch sessions (Polar) in the background; the API throttles per athlete. */
async function syncWatches(force = false) {
  try {
    const result = await api<{ imported: number }>(`/api/v1/integrations/polar/sync${force ? "?force=1" : ""}`, {
      method: "POST",
      idempotencyKey: `polar-sync-${Date.now()}`,
    });
    if (result.imported > 0) await refreshSnapshot();
    return result.imported;
  } catch {
    return 0;
  }
}

/** During a meet with a live-results link, pull new start lists/results (the API throttles). */
async function syncLiveMeets() {
  try {
    const result = await api<{ imported: number }>("/api/v1/live/sync", { method: "POST", idempotencyKey: `live-team-${Date.now()}` });
    if (result.imported > 0) await refreshSnapshot();
  } catch {
    // Following live results is best-effort; the competition page has a manual refresh.
  }
}

async function refreshSnapshot() {
  const since = recentSince();
  applySnapshot(await api<Snapshot>(`/api/v1/snapshot?since=${since}`), state.role, "", since);
}

/** Workouts and competitions before `before` (with times and results), merged once the page is usable. */
export async function loadOlderHistory(
  before: string,
  fetchOlder: (before: string) => Promise<Snapshot> = (day) => api<Snapshot>(`/api/v1/snapshot?before=${day}`),
): Promise<void> {
  try {
    const older = await fetchOlder(before);
    setState((current) => {
      const knownWorkouts = new Set(current.workouts.map((workout) => workout.id));
      const knownLogs = new Set([...current.timeLogs.map((log) => timeLogKey(log)), ...current.timeDeletes.map((item) => item.key)]);
      const knownMeets = new Set(current.competitions.map((meet) => meet.id));
      const knownEntries = new Set(current.meetEntries.map((entry) => entry.id));
      const knownResults = new Set(current.meetResults.map((result) => result.id));
      const knownAttendance = new Set(current.attendance.map((session) => session.id));
      return {
        ...current,
        historyLoaded: true,
        historyError: false,
        workouts: [...current.workouts, ...older.workouts.filter((workout) => !knownWorkouts.has(workout.id))],
        timeLogs: [
          ...current.timeLogs,
          ...older.timeLogs
            .filter((log) => !knownLogs.has(timeLogKey(log)))
            .map((log) => ({ ...log, pending: false, stroke: (log.stroke || "") as TimeLog["stroke"] })),
        ],
        competitions: [
          ...current.competitions,
          ...older.competitions
            .filter((meet) => !knownMeets.has(meet.id))
            .map((meet) => ({ ...meet, endDate: meet.endDate || meet.date })),
        ],
        meetEntries: [...current.meetEntries, ...older.meetEntries.filter((entry) => !knownEntries.has(entry.id))],
        meetResults: [...current.meetResults, ...older.meetResults.filter((result) => !knownResults.has(result.id))],
        // An API from before the attendance window sends none here (it was all in the recent snapshot).
        attendance: [...current.attendance, ...(older.attendance ?? []).filter((session) => !knownAttendance.has(session.id))],
      };
    });
  } catch {
    // The recent weeks already loaded keep the app usable; the history screens show the error with a retry.
    setState({ historyError: true });
  }
}

function onOnline() {
  setState({ online: true });
  void retryPendingTimeLogs();
  toast.info(tx("Ligação restabelecida."), tx("A sincronizar tempos pendentes…"));
}

function onOffline() {
  setState({ online: false });
  toast.info(tx("Sem rede."), tx("Os tempos ficam guardados localmente até voltar a ligar."));
}

// Many components call useAppState; the network listeners must exist once, not once per component
// (otherwise every connectivity change shows N toasts and starts N parallel resyncs).
let networkSubscribers = 0;

export function useAppState(): AppState {
  useEffect(() => {
    if (!bootstrapped) {
      if (requiresAuthBootstrap()) void hydrate();
      else {
        bootstrapped = true;
        emit();
      }
    }
    if (networkSubscribers++ === 0) {
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
    }
    return () => {
      if (--networkSubscribers === 0) {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      }
    };
  }, []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function useAuthBoot() {
  useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { bootstrapped, bootError };
}

function applyTimeDraft(draft: TimeSavePayload, nextStroke: string) {
  const key = draft.logKey;
  if (draft.deleting) {
    // Kept (on the phone too) until the API confirms it: a reload or the next snapshot would bring the time back.
    const pendingDelete: TimeDelete = { key, payload: draft.payload, idempotencyKey: draft.idempotencyKey };
    setState((current) => ({
      ...current,
      timeLogs: current.timeLogs.filter((log) => timeLogKey(log) !== key),
      timeDeletes: [...current.timeDeletes.filter((item) => item.key !== key), pendingDelete],
    }));
    return;
  }
  const payload = draft.payload;
  const cellDraft: TimeLog = {
    id: String(payload.id),
    workoutId: String(payload.workoutId),
    blockId: String(payload.blockId),
    athleteId: String(payload.athleteId),
    repNumber: Number(payload.repNumber),
    mm: Number(payload.mm),
    ss: Number(payload.ss),
    cc: Number(payload.cc),
    precisionCs: (payload.precisionCs as TimeLog["precisionCs"]) ?? 1,
    splits: (payload.splits as SplitTime[]) ?? [],
    stroke: (String(payload.stroke || nextStroke) as TimeLog["stroke"]) || "free",
    pending: true,
    skipped: Boolean(payload.skipped),
    recordedAt: String(payload.recordedAt),
    editedAt: String(payload.clientUpdatedAt),
  };
  setState((current) => {
    const existing = current.timeLogs.some((log) => timeLogKey(log) === key);
    return {
      ...current,
      timeLogs: existing
        ? current.timeLogs.map((log) => (timeLogKey(log) === key ? cellDraft : log))
        : [...current.timeLogs, cellDraft],
      // Typed again after a clear: the newer time replaces the clear.
      timeDeletes: current.timeDeletes.filter((item) => item.key !== key),
    };
  });
}

/**
 * The time itself can never be saved: invalid (400, 413, 422) or its workout or athlete gone (404, 410). Everything
 * else is sent again: no network, 5xx, 429, a race between phones (409), an expired session (401), and a refusal that
 * depends on who sends it (403): another coach of the team may still save it from this phone.
 */
function refusedForGood(error: ApiError): boolean {
  return [400, 404, 410, 413, 422].includes(error.status);
}

function withoutStale(row: TimeLog & { stale?: boolean }): TimeLog {
  const log = { ...row };
  delete log.stale;
  return log;
}

async function persistTimeDraft(draft: TimeSavePayload, nextStroke: string) {
  const key = draft.logKey;
  try {
    const stored = await api<TimeLog | { deleted: true }>("/api/v1/times", {
      method: "PUT",
      body: JSON.stringify(draft.payload),
      idempotencyKey: draft.idempotencyKey,
    });
    if (draft.deleting) {
      setState((current) => {
        // This clear is answered (a newer edit of the cell may have replaced it already).
        const timeDeletes = current.timeDeletes.filter((item) => item.idempotencyKey !== draft.idempotencyKey);
        if ("deleted" in stored && stored.deleted) return { ...current, timeDeletes, timeLogs: withDeleteConfirmed(current.timeLogs, key) };
        // Stale: another phone saved a newer time after the clear. It stays, unless this phone typed one since.
        if (current.timeLogs.some((log) => timeLogKey(log) === key && log.pending)) return { ...current, timeDeletes };
        const newer: TimeLog = {
          ...withoutStale(stored as TimeLog & { stale?: boolean }),
          pending: false,
          skipped: Boolean((stored as TimeLog).skipped),
          stroke: ((stored as TimeLog).stroke || nextStroke) as TimeLog["stroke"],
        };
        return { ...current, timeDeletes, timeLogs: [...current.timeLogs.filter((log) => timeLogKey(log) !== key), newer] };
      });
      return;
    }
    setState((current) => ({
      ...current,
      timeLogs: current.timeLogs.map((log) =>
        timeLogKey(log) === key
          ? {
              // A "stale" reply carries the newer time already stored (another device, or a later edit).
              ...withoutStale(stored as TimeLog & { stale?: boolean }),
              pending: false,
              skipped: Boolean((stored as TimeLog).skipped),
              stroke: ((stored as TimeLog).stroke || nextStroke) as TimeLog["stroke"],
            }
          : log,
      ),
    }));
  } catch (error) {
    const apiError = error as ApiError;
    if (refusedForGood(apiError)) {
      // Sending it again every 5 s would never work, and with the workout deleted on another phone the cell is not even
      // on screen: the time stayed on this phone, invisible, sent again forever (audit I-02). It goes, and says why.
      setState((current) => ({
        ...current,
        timeLogs: draft.deleting ? current.timeLogs : current.timeLogs.filter((log) => !(timeLogKey(log) === key && log.pending)),
        timeDeletes: current.timeDeletes.filter((item) => item.idempotencyKey !== draft.idempotencyKey),
      }));
      // Clearing a time whose workout or athlete is gone already did what it meant to.
      if (!(draft.deleting && apiError.status === 404)) toast.error(tx("Um tempo não foi gravado."), formatApiError(apiError));
      throw error;
    }
    if (!draft.deleting) {
      setState((current) => ({
        ...current,
        timeLogs: current.timeLogs.map((log) => (timeLogKey(log) === key ? { ...log, pending: true } : log)),
      }));
    }
    if (!pendingRetryTimer && typeof window !== "undefined") {
      pendingRetryTimer = window.setTimeout(() => {
        pendingRetryTimer = null;
        void retryPendingTimeLogs();
      }, 5000);
    }
    throw error;
  }
}

async function retryPendingTimeLogs() {
  const pending = state.timeLogs.filter(isUnsentTime);
  await Promise.allSettled([
    ...pending.map(async (log) => {
      const cell: CellRef = { athleteId: log.athleteId, blockId: log.blockId, repNumber: log.repNumber };
      const parts = partsFromNumbers(log.mm, log.ss, log.cc, log.precisionCs);
      // The moment it was typed, not now: a late retry must not overwrite a newer time from another phone.
      const draft = buildTimeDraft(log.workoutId, cell, parts, null, log.stroke, log, Boolean(log.skipped), log.editedAt);
      if (!draft) return;
      await persistTimeDraft(draft, log.stroke || "free");
    }),
    ...state.timeDeletes.map((item) =>
      persistTimeDraft({ payload: item.payload, logKey: item.key, deleting: true, idempotencyKey: item.idempotencyKey }, "free"),
    ),
  ]);
}

export const actions = {
  retryHistory() {
    setState({ historyError: false });
    void loadOlderHistory(recentSince());
  },
  async updateAthlete(id: string, input: AthleteInput) {
    const athlete = await api<Athlete>(`/api/v1/athletes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      idempotencyKey: `athlete-update-${id}-${Date.now()}`,
    });
    setState((current) => ({
      ...current,
      athletes: current.athletes.map((item) => (item.id === id ? athlete : item)),
    }));
  },
  /** The swimmer's own partial update (only the fields sent change). */
  async patchOwnAthlete(id: string, input: { wellness?: WellnessEntry[]; seedRecords?: SeedRecord[] }) {
    const personal = id.startsWith("profile-");
    const athlete = await api<Athlete>(personal ? "/api/v1/swimmer/profile" : `/api/v1/athletes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      idempotencyKey: `athlete-patch-${id}-${Date.now()}`,
    });
    setState((current) => ({ ...current, athletes: current.athletes.map((item) => (item.id === id || personal ? athlete : item)) }));
    return athlete;
  },
  /** Coach-owned athlete fields: training group, and gender while the athlete hasn't set it. */
  async coachUpdateAthlete(id: string, input: { groupName?: string; gender?: "M" | "F" }) {
    const athlete = await api<Athlete>(`/api/v1/athletes/${id}/coach`, {
      method: "PATCH",
      body: JSON.stringify(input),
      idempotencyKey: `athlete-coach-${id}-${Date.now()}`,
    });
    setState((current) => ({
      ...current,
      athletes: current.athletes.map((item) => (item.id === id ? athlete : item)),
    }));
  },
  /** Reloads the recent weeks from the server, e.g. after it erased data (health consent withdrawn). */
  refresh() {
    return refreshSnapshot();
  },
  /** `purge`: also delete every record of theirs in this team (times, races, goals…). */
  async removeAthlete(id: string, purge = false) {
    await api(`/api/v1/athletes/${id}${purge ? "?purge=1" : ""}`, { method: "DELETE", idempotencyKey: `athlete-del-${id}${purge ? "-purge" : ""}` });
    await refreshSnapshot();
  },
  async addWorkout(input: WorkoutInput) {
    const workout = await api<Workout>("/api/v1/workouts", {
      method: "POST",
      body: JSON.stringify({
        ...input,
        title: input.title.trim() || treinoTitle(input.date),
        blocks: input.blocks.map((block) => ({ ...persistDraft(block), id: crypto.randomUUID() })),
      }),
    });
    setState((current) => ({ ...current, workouts: [workout, ...current.workouts] }));
    return workout.id;
  },
  async deleteWorkout(id: string) {
    await api(`/api/v1/workouts/${id}`, { method: "DELETE", idempotencyKey: `workout-del-${id}` });
    setState((current) => ({
      ...current,
      workouts: current.workouts.filter((item) => item.id !== id),
      timeLogs: current.timeLogs.filter((log) => log.workoutId !== id),
    }));
  },
  async updateWorkout(id: string, input: WorkoutInput) {
    const current = state.workouts.find((item) => item.id === id);
    const workout = await api<Workout>(`/api/v1/workouts/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        ...input,
        title: input.title.trim() || treinoTitle(input.date),
        blocks: input.blocks.map((block) => ({
          ...persistDraft(block),
          id: block.id ?? crypto.randomUUID(),
        })),
      }),
      idempotencyKey: `workout-update-${id}-${Date.now()}`,
    });
    setState((s) => ({ ...s, workouts: s.workouts.map((item) => (item.id === id ? workout : item)) }));
  },
  async addAthleteToWorkout(workoutId: string, athleteId: string) {
    const workout = state.workouts.find((item) => item.id === workoutId);
    if (!workout || workout.athleteIds.includes(athleteId)) return;
    const athleteIds = [...workout.athleteIds, athleteId];
    setState((current) => ({
      ...current,
      workouts: current.workouts.map((item) => (item.id === workoutId ? { ...item, athleteIds } : item)),
    }));
    await api(`/api/v1/workouts/${workoutId}`, {
      method: "PATCH",
      body: JSON.stringify({ athleteIds }),
      idempotencyKey: `w-ath-${workoutId}-${athleteId}-add`,
    });
  },
  async removeAthleteFromWorkout(workoutId: string, athleteId: string) {
    const workout = state.workouts.find((item) => item.id === workoutId);
    if (!workout) return;
    const athleteIds = workout.athleteIds.filter((id) => id !== athleteId);
    setState((current) => ({
      ...current,
      workouts: current.workouts.map((item) => (item.id === workoutId ? { ...item, athleteIds } : item)),
    }));
    await api(`/api/v1/workouts/${workoutId}`, {
      method: "PATCH",
      body: JSON.stringify({ athleteIds }),
      idempotencyKey: `w-ath-${workoutId}-${athleteId}-rm`,
    });
  },
  async addCompetition(input: CompetitionInput) {
    const meet = await api<Competition>("/api/v1/competitions", {
      method: "POST",
      body: JSON.stringify({
        ...input,
        title: input.title.trim() || meetTitle(input.date),
        venue: "",
        endDate: input.endDate || input.date,
      }),
    });
    setState((current) => ({ ...current, competitions: [{ ...meet, endDate: meet.endDate || input.endDate || meet.date }, ...current.competitions] }));
    return meet.id;
  },
  async deleteCompetition(id: string) {
    await api(`/api/v1/competitions/${id}`, { method: "DELETE", idempotencyKey: `meet-del-${id}` });
    setState((current) => {
      const meetEntries = current.meetEntries.filter((entry) => entry.competitionId !== id);
      const kept = new Set(meetEntries.map((entry) => entry.id));
      return {
        ...current,
        competitions: current.competitions.filter((item) => item.id !== id),
        meetEntries,
        meetResults: current.meetResults.filter((result) => kept.has(result.entryId)),
        raceSessions: current.raceSessions.filter((session) => session.competitionId !== id),
      };
    });
  },
  async updateCompetition(id: string, input: CompetitionInput) {
    const meet = await api<Competition>(`/api/v1/competitions/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        ...input,
        title: input.title.trim() || meetTitle(input.date),
        venue: "",
        endDate: input.endDate || input.date,
      }),
      idempotencyKey: `meet-update-${id}`,
    });
    setState((current) => ({
      ...current,
      competitions: current.competitions.map((item) => (item.id === id ? meet : item)),
    }));
  },
  async toggleMeetAthlete(competitionId: string, athleteId: string) {
    const meet = state.competitions.find((item) => item.id === competitionId);
    if (!meet) return;
    const inMeet = meet.athleteIds.includes(athleteId);
    const athleteIds = inMeet ? meet.athleteIds.filter((id) => id !== athleteId) : [...meet.athleteIds, athleteId];
    setState((current) => {
      const meetEntries = inMeet
        ? current.meetEntries.filter((entry) => !(entry.competitionId === competitionId && entry.athleteId === athleteId))
        : current.meetEntries;
      const keptIds = new Set(meetEntries.map((entry) => entry.id));
      return {
        ...current,
        competitions: current.competitions.map((item) => (item.id === competitionId ? { ...item, athleteIds } : item)),
        meetEntries,
        meetResults: current.meetResults.filter((result) => keptIds.has(result.entryId)),
      };
    });
    await api(`/api/v1/competitions/${competitionId}`, {
      method: "PATCH",
      body: JSON.stringify({ athleteIds }),
      idempotencyKey: `meet-ath-${competitionId}-${athleteId}-${inMeet ? "rm" : "add"}`,
    });
  },
  /**
   * Sends an official meet file (Lenex). With dryRun the API only reports what it found;
   * otherwise it fills the competition, selection, heats/lanes and results, then we reload.
   */
  async processMeetFile(file: { name: string; data: string }, options: MeetFileOptions = {}): Promise<MeetFileSummary> {
    const body = { filename: file.name, data: file.data, ...options };
    const summary = await api<MeetFileSummary>("/api/v1/meet-files/lenex", {
      method: "POST",
      body: JSON.stringify(body),
      idempotencyKey: options.dryRun ? undefined : `meet-file-${file.name}-${file.data.length}-${Date.now()}`,
    });
    if (!options.dryRun) await refreshSnapshot();
    return summary;
  },
  async saveGoal(input: GoalInput): Promise<Goal> {
    const saved = await api<Goal>("/api/v1/goals", {
      method: "PUT",
      body: JSON.stringify(input),
      idempotencyKey: `goal-${input.id ?? "new"}-${Date.now()}`,
    });
    setState((current) => ({
      ...current,
      goals: current.goals.some((goal) => goal.id === saved.id)
        ? current.goals.map((goal) => (goal.id === saved.id ? saved : goal))
        : [saved, ...current.goals],
    }));
    return saved;
  },
  /** Uploads a watch file (.FIT/.TCX); the API links it to the workout of that day and shift. */
  async uploadHeartRate(file: { name: string; data: string }, athleteId: string, workoutId?: string): Promise<HrSession> {
    const saved = await api<HrSession>("/api/v1/hr/upload", {
      method: "POST",
      body: JSON.stringify({ filename: file.name, data: file.data, athleteId, workoutId }),
      idempotencyKey: `hr-${athleteId}-${file.name}-${file.data.length}`,
    });
    setState((current) => ({ ...current, hrSessions: [saved, ...current.hrSessions.filter((item) => item.id !== saved.id)] }));
    return saved;
  },
  syncWatches,
  /** Personal bests from a pasted SwimRankings profile (final times only; never overrides team data). */
  async importSwimRankings(athleteId: string, input: { url?: string; text?: string }) {
    const result = await api<SwimRankingsImport>(`/api/v1/athletes/${athleteId}/swimrankings`, {
      method: "POST",
      body: JSON.stringify(input),
      idempotencyKey: `sr-${athleteId}-${Date.now()}`,
    });
    await refreshSnapshot();
    return result;
  },
  /** Splits of a SwimRankings best time (coach or the athlete); the time itself never changes. */
  async saveRecordSplits(athleteId: string, record: { course: string; stroke: string; distanceM: number; splits: SplitTime[] }) {
    const athlete = await api<Athlete>(`/api/v1/athletes/${athleteId}/records/splits`, {
      method: "PUT",
      body: JSON.stringify(record),
      idempotencyKey: `splits-${athleteId}-${record.course}-${record.stroke}-${record.distanceM}-${Date.now()}`,
    });
    setState((current) => ({ ...current, athletes: current.athletes.map((item) => (item.id === athleteId ? athlete : item)) }));
    return athlete;
  },
  async setLiveLink(competitionId: string, url: string | null) {
    await api(`/api/v1/competitions/${competitionId}/live`, {
      method: "PUT",
      body: JSON.stringify({ url }),
      idempotencyKey: `live-${competitionId}-${Date.now()}`,
    });
    await refreshSnapshot();
  },
  async syncLive(competitionId: string): Promise<{ imported: number; status: string }> {
    const result = await api<{ imported: number; status: string }>(`/api/v1/competitions/${competitionId}/live/sync`, {
      method: "POST",
      idempotencyKey: `live-sync-${competitionId}-${Date.now()}`,
    });
    await refreshSnapshot();
    return result;
  },
  async deleteHeartRate(id: string) {
    await api(`/api/v1/hr/${id}`, { method: "DELETE", idempotencyKey: `hr-del-${id}` });
    setState((current) => ({ ...current, hrSessions: current.hrSessions.filter((item) => item.id !== id) }));
  },
  async deleteGoal(id: string) {
    await api(`/api/v1/goals/${id}`, { method: "DELETE", idempotencyKey: `goal-del-${id}` });
    setState((current) => ({ ...current, goals: current.goals.filter((goal) => goal.id !== id) }));
  },
  /** Adds or corrects an event by hand (number, day, heat/lane, entry time). */
  async saveMeetEntry(input: Partial<MeetEntry> & { competitionId: string; athleteId: string; stroke: MeetEntry["stroke"]; distanceM: number }) {
    const saved = await api<MeetEntry>("/api/v1/meet-entries", {
      method: "PUT",
      body: JSON.stringify(input),
      idempotencyKey: `entry-save-${input.competitionId}-${input.athleteId}-${input.stroke}-${input.distanceM}-${Date.now()}`,
    });
    await refreshSnapshot();
    return saved;
  },
  /** Deletes an event and its result. */
  async deleteMeetEntry(id: string) {
    await api(`/api/v1/meet-entries/${id}`, { method: "DELETE", idempotencyKey: `entry-del-${id}-${Date.now()}` });
    await refreshSnapshot();
  },
  async toggleMeetEntry(competitionId: string, athleteId: string, stroke: MeetEntry["stroke"], distanceM: number) {
    const result = await api<MeetEntry | { deleted: true; id: string }>("/api/v1/meet-entries/toggle", {
      method: "POST",
      body: JSON.stringify({ competitionId, athleteId, stroke, distanceM }),
      idempotencyKey: `entry-${competitionId}-${athleteId}-${stroke}-${distanceM}-${Date.now()}`,
    });
    await refreshSnapshot();
    return result;
  },
  saveMeetResult(entryId: string, parts: TimeParts, splitAt: number | null = null) {
    if (!isEmptyParts(parts) && !isValidSeconds(parts.ss)) return;
    const empty = isEmptyParts(parts);
    const normalized = empty ? { mm: 0, ss: 0, cc: 0 } : normalizeParts(parts);
    let next: MeetResult | null = null;
    setState((current) => {
      const existing = current.meetResults.find((result) => result.entryId === entryId);
      const splits: SplitTime[] = [...(existing?.splits ?? [])].filter((split) => hasClockTime(split.mm, split.ss, split.cc));
      let mm = existing?.mm ?? 0;
      let ss = existing?.ss ?? 0;
      let cc = existing?.cc ?? 0;
      let hasFinal = hasClockTime(mm, ss, cc);

      if (splitAt == null) {
        hasFinal = !empty;
        mm = empty ? 0 : normalized.mm;
        ss = empty ? 0 : normalized.ss;
        cc = empty ? 0 : normalized.cc;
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

      if (!hasFinal && splits.length === 0) {
        next = { id: existing?.id ?? "", entryId, mm: 0, ss: 0, cc: 0, splits: [], recordedAt: new Date().toISOString() };
        return { ...current, meetResults: current.meetResults.filter((result) => result.entryId !== entryId) };
      }

      next = {
        id: existing?.id ?? crypto.randomUUID(),
        entryId,
        mm,
        ss,
        cc,
        splits,
        recordedAt: new Date().toISOString(),
      };
      const meetResults = existing
        ? current.meetResults.map((result) => (result.id === existing.id ? next! : result))
        : [...current.meetResults, next];
      return { ...current, meetResults };
    });
    const savedResult = next as MeetResult | null;
    if (!savedResult) return;
    void api("/api/v1/meet-results", {
      method: "PUT",
      body: JSON.stringify(savedResult),
      idempotencyKey: `meet-res-${entryId}-${splitAt ?? "final"}-${savedResult.recordedAt}`,
    });
  },
  async setSplitMarks(workoutId: string, blockId: string, segmentIndex: number, splitMarks: number[]) {
    const workout = state.workouts.find((item) => item.id === workoutId);
    const block = workout?.blocks.find((item) => item.id === blockId);
    const previous = block?.segments[segmentIndex]?.splitMarks ?? [];
    const removed = previous.filter((mark) => !splitMarks.some((item) => sameMeters(item, mark)));
    const inners = block ? flattenInner(block) : [];
    const innerReps = innerCount(block ?? { segments: [] });
    const matchingInners = inners
      .map((item, index) => (item.segmentIndex === segmentIndex ? index + 1 : 0))
      .filter((item) => item > 0);
    const repNumbers = new Set<number>();
    if (block && innerReps) {
      for (let round = 1; round <= Math.max(1, block.rounds); round += 1) {
        for (const innerRep of matchingInners) {
          repNumbers.add(flatRepNumber(round, innerRep, innerReps));
        }
      }
    }

    setState((current) => ({
      ...current,
      workouts: current.workouts.map((item) => {
        if (item.id !== workoutId) return item;
        return {
          ...item,
          blocks: item.blocks.map((currentBlock) => {
            if (currentBlock.id !== blockId) return currentBlock;
            return {
              ...currentBlock,
              segments: currentBlock.segments.map((segment, index) =>
                index === segmentIndex ? { ...segment, splitMarks } : segment,
              ),
            };
          }),
        };
      }),
      timeLogs: current.timeLogs.flatMap((log) => {
        if (removed.length === 0) return [log];
        if (log.workoutId !== workoutId || log.blockId !== blockId || !repNumbers.has(log.repNumber)) return [log];
        const splits = (log.splits ?? []).filter(
          (split) => hasClockTime(split.mm, split.ss, split.cc) && !removed.some((mark) => sameMeters(mark, split.atM)),
        );
        const hasFinal = hasClockTime(log.mm, log.ss, log.cc);
        if (!hasFinal && splits.length === 0) return [];
        return [{ ...log, splits }];
      }),
    }));

    const nextWorkout = state.workouts.find((item) => item.id === workoutId);
    if (!nextWorkout) return;
    await api(`/api/v1/workouts/${workoutId}`, {
      method: "PATCH",
      body: JSON.stringify({ blocks: nextWorkout.blocks }),
      idempotencyKey: `splits-${workoutId}-${blockId}-${segmentIndex}-${splitMarks.join(",")}`,
    });
  },
  scheduleTimeSave(
    workoutId: string,
    cell: CellRef,
    parts: TimeParts,
    splitAt: number | null = null,
    stroke?: Stroke | "",
    // undoMs: a delete waits this long before it is sent, so undoTimeClear can still take it back.
    options: { immediate?: boolean; distanceM?: number | null; undoMs?: number } = {},
  ): Promise<void> {
    const existing = state.timeLogs.find(
      (log) =>
        log.workoutId === workoutId &&
        log.blockId === cell.blockId &&
        log.athleteId === cell.athleteId &&
        log.repNumber === cell.repNumber,
    );
    const nextStroke = stroke || existing?.stroke || "free";
    const draft = buildTimeDraft(workoutId, cell, parts, splitAt, nextStroke, existing);
    if (!draft) return Promise.resolve();
    const complete = options.immediate || draft.deleting || isTimeComplete(parts, options.distanceM);
    if (complete || draft.deleting) applyTimeDraft(draft, nextStroke);
    const queueKey = timeQueueKey(workoutId, cell, splitAt);
    return enqueueTimeSave(
      queueKey,
      draft,
      () => persistTimeDraft(draft, nextStroke),
      { immediate: options.immediate || draft.deleting, complete, delayMs: options.undoMs },
    );
  },
  /** "Desfazer" on a cleared time: drop the delete while it still waits, otherwise save the time again. */
  undoTimeClear(snapshot: TimeLog, splitAt: number | null): Promise<void> {
    const cell: CellRef = { athleteId: snapshot.athleteId, blockId: snapshot.blockId, repNumber: snapshot.repNumber };
    if (cancelDelayedTimeSave(timeQueueKey(snapshot.workoutId, cell, splitAt))) {
      setState((current) => ({
        ...current,
        timeLogs: [...current.timeLogs.filter((log) => timeLogKey(log) !== timeLogKey(snapshot)), snapshot],
        timeDeletes: current.timeDeletes.filter((item) => item.key !== timeLogKey(snapshot)),
      }));
      return Promise.resolve();
    }
    // The cell got a different time since (typed again elsewhere): that newer time wins.
    const now = state.timeLogs.find((log) => timeLogKey(log) === timeLogKey(snapshot));
    if (now && hasClockTime(now.mm, now.ss, now.cc) && (now.mm !== snapshot.mm || now.ss !== snapshot.ss || now.cc !== snapshot.cc)) {
      return Promise.resolve();
    }
    // Already sent, or a partial clear (other splits kept): save the old time again under the same row id. A new
    // idempotency key (a reused one gets the old reply replayed, not the row back) and a newer edit time, so a
    // clear still queued behind it arrives stale and the API keeps the restored time.
    const stroke = snapshot.stroke || "free";
    const parts = partsFromNumbers(snapshot.mm, snapshot.ss, snapshot.cc, snapshot.precisionCs);
    const draft = buildTimeDraft(snapshot.workoutId, cell, parts, null, stroke, snapshot, Boolean(snapshot.skipped));
    if (!draft) return Promise.resolve();
    applyTimeDraft(draft, stroke);
    return enqueueTimeSave(timeQueueKey(snapshot.workoutId, cell, null), draft, () => persistTimeDraft(draft, stroke), {
      immediate: true,
      complete: true,
    });
  },
  skipTime(workoutId: string, cell: CellRef, stroke?: Stroke | ""): Promise<void> {
    const existing = state.timeLogs.find((log) => timeLogKey(log) === timeLogKey({ workoutId, ...cell }));
    const draft = buildTimeDraft(workoutId, cell, EMPTY_PARTS, null, stroke || existing?.stroke || "free", existing, true);
    if (!draft) return Promise.resolve();
    applyTimeDraft(draft, stroke || existing?.stroke || "free");
    const queueKey = timeQueueKey(workoutId, cell, null);
    return enqueueTimeSave(queueKey, draft, () => persistTimeDraft(draft, stroke || existing?.stroke || "free"), {
      immediate: true,
      complete: true,
    });
  },
  flushTimeSave(
    workoutId: string,
    cell: CellRef,
    parts: TimeParts,
    splitAt: number | null = null,
    stroke?: Stroke | "",
    distanceM?: number | null,
  ): Promise<void> {
    return actions.scheduleTimeSave(workoutId, cell, parts, splitAt, stroke, { immediate: true, distanceM });
  },
  flushAllTimeSaves(): Promise<void> {
    return flushAllScheduledTimeSaves();
  },
  /** @deprecated Use scheduleTimeSave or flushTimeSave */
  saveTime(
    workoutId: string,
    cell: CellRef,
    parts: TimeParts,
    splitAt: number | null = null,
    stroke?: Stroke | "",
  ): Promise<void> {
    return actions.scheduleTimeSave(workoutId, cell, parts, splitAt, stroke, { immediate: true });
  },
  async saveRaceSession(session: RaceSession) {
    const saved = await api<RaceSession>("/api/v1/race-sessions", {
      method: "PUT",
      body: JSON.stringify({
        ...session,
        officialTimeS: session.officialTimeS || 0,
        entryId: session.entryId || null,
      }),
      idempotencyKey: `race-${session.id}-${Date.now()}`,
    });
    setState((current) => {
      const exists = current.raceSessions.some((item) => item.id === saved.id);
      return {
        ...current,
        raceSessions: exists
          ? current.raceSessions.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...current.raceSessions],
      };
    });
    return { ...saved, officialTimeS: saved.officialTimeS ?? session.officialTimeS ?? 0, entryId: saved.entryId ?? session.entryId };
  },
  async saveCompetitionAnalysis(entryId: string, session: RaceSession) {
    const saved = await actions.saveRaceSession({ ...session, entryId });
    const view = analyzeRace(saved);
    const total = saved.officialTimeS > 0 ? saved.officialTimeS : view.totalTime;
    if (total > 0) {
      const clock = fromCentiseconds(Math.round(total * 100));
      actions.saveMeetResult(entryId, partsFromNumbers(clock.mm, clock.ss, clock.cc));
    }
    return saved;
  },
  async deleteCompetitionResult(entryId: string, sessionId?: string | null) {
    actions.saveMeetResult(entryId, emptyParts());
    if (sessionId) await actions.deleteRaceSession(sessionId);
  },
  async deleteRaceSession(id: string) {
    await api(`/api/v1/race-sessions/${id}`, { method: "DELETE", idempotencyKey: `race-del-${id}` });
    setState((current) => ({ ...current, raceSessions: current.raceSessions.filter((item) => item.id !== id) }));
  },
  async saveSeasonPlan(plan: SeasonPlan) {
    const saved = await api<SeasonPlan>("/api/v1/season-plans", {
      method: "PUT",
      body: JSON.stringify(plan),
      // A new key per save: the same plan is saved many times while it is being edited.
      idempotencyKey: `plan-${plan.id || "new"}-${Date.now()}`,
    });
    setState((current) => {
      const exists = current.seasonPlans.some((item) => item.id === saved.id);
      return {
        ...current,
        seasonPlans: exists
          ? current.seasonPlans.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...current.seasonPlans],
      };
    });
    return saved;
  },
  async deleteSeasonPlan(id: string) {
    await api(`/api/v1/season-plans/${id}`, { method: "DELETE", idempotencyKey: `plan-del-${id}` });
    setState((current) => ({ ...current, seasonPlans: current.seasonPlans.filter((item) => item.id !== id) }));
  },
  async saveAttendance(row: AttendanceSession) {
    const saved = await api<AttendanceSession>("/api/v1/attendance", {
      method: "PUT",
      body: JSON.stringify(row),
      idempotencyKey: `att-${row.id}-${row.date}`,
    });
    setState((current) => {
      const exists = current.attendance.some((item) => item.id === saved.id);
      return {
        ...current,
        attendance: exists
          ? current.attendance.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...current.attendance],
      };
    });
    return saved;
  },
  async chooseRole(role: "coach" | "swimmer", teamName = "", invite = "", extra: Record<string, unknown> = {}) {
    const result = await api<{ role: "coach" | "swimmer"; next: string }>("/api/v1/auth/choose-role", {
      method: "POST",
      body: JSON.stringify({ role, teamName, invite, ...extra }),
    });
    await hydrate();
    return result.next;
  },
  async acceptTerms() {
    await api("/api/v1/auth/accept-terms", { method: "POST" });
    setState({ newTerms: false });
  },
  async updateSwimmerProfile(input: AthleteInput) {
    const athlete = await api<Athlete>("/api/v1/swimmer/profile", {
      method: "PATCH",
      body: JSON.stringify(input),
      idempotencyKey: `swimmer-profile-${Date.now()}`,
    });
    setState((current) => ({
      ...current,
      athletes: [athlete],
      swimmerId: athlete.id,
    }));
    return athlete;
  },
  /** `purge`: delete the swimmer's own data in the team instead of leaving it behind. */
  async leaveTeam(purge = false) {
    const result = await api<{ next: string }>(`/api/v1/auth/leave-team${purge ? "?purge=1" : ""}`, { method: "POST" });
    await hydrate();
    return result.next;
  },
  async updateTeam(input: { name?: string }) {
    const saved = await api<{ name: string; joinCode: string }>("/api/v1/team", {
      method: "PATCH",
      body: JSON.stringify(input),
      idempotencyKey: `team-name-${Date.now()}`,
    });
    setState((current) => ({ ...current, teamName: saved.name, joinCode: saved.joinCode }));
    return saved;
  },
  async updateProfile(name: string) {
    const saved = await api<{ name: string }>("/api/v1/profile", {
      method: "PATCH",
      body: JSON.stringify({ name }),
      idempotencyKey: `profile-${Date.now()}`,
    });
    return saved;
  },
  /** Sends the unsent times and clears now (also before deleting the account). */
  sendPendingTimes(): Promise<void> {
    return retryPendingTimeLogs();
  },
  /**
   * Whatever can still go out goes first, as this account. What cannot stays on the phone for this team's coaches,
   * never in the next account's screens. `forget`: the account was deleted, its unsent times go too.
   */
  async logout(options: { forget?: boolean } = {}) {
    if (!options.forget) {
      await flushAllScheduledTimeSaves().catch(() => undefined);
      await retryPendingTimeLogs();
    }
    try {
      await api("/api/v1/auth/logout", { method: "POST" });
    } catch (error) {
      // Offline: still signed in, nothing changes. A deleted account is signed out by the API already.
      if (!options.forget) throw error;
    }
    if (pendingRetryTimer && typeof window !== "undefined") window.clearTimeout(pendingRetryTimer);
    pendingRetryTimer = null;
    clearTimeSaveQueues();
    if (options.forget && pendingTeam && typeof window !== "undefined") {
      try {
        localStorage.removeItem(PENDING_PREFIX + pendingTeam);
      } catch {
        // Nothing stored.
      }
    }
    pendingTeam = null;
    state = emptyState();
    bootstrapped = true;
    emit();
  },
};

/** Unsent times plus unconfirmed clears. */
export function pendingCount(logs: TimeLog[], deletes: TimeDelete[] = []): number {
  return logs.filter((log) => log.pending).length + deletes.length;
}

export function emptyParts(): TimeParts {
  return { ...EMPTY_PARTS };
}

export const BLOCK_TYPES: BlockType[] = ["warmup", "main", "recovery"];
