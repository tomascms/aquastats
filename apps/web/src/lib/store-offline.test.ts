import assert from "node:assert/strict";
import { it, mock } from "node:test";
import { actions, emptyParts, getSnapshot, hydrate, pendingCount } from "./store";
import { getToasts } from "./toast";
import type { CellRef, TimeParts } from "./types";

// The pool deck: no network, a phone shared by coaches, two phones on the same time. A fake API in memory,
// with the rules of the real one (team scope, idempotency keys, the latest edit wins by the device's edit time).

class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

const storage = new MemoryStorage();
Object.assign(globalThis, {
  localStorage: storage,
  window: {
    location: { pathname: "/coach/workouts/w" },
    // The 5 s retry and toast timers never fire on their own here: each test sends explicitly.
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  },
});

type Coach = { id: string; teamId: string };
const coachA: Coach = { id: "u-a", teamId: "team-1" };
const coachA2: Coach = { id: "u-a2", teamId: "team-1" };
const coachB: Coach = { id: "u-b", teamId: "team-2" };
const coachC: Coach = { id: "u-c", teamId: "team-3" };
const DAY = "2027-01-11";
const workoutOf = (teamId: string) => `w-${teamId}`;
const athleteOf = (teamId: string) => `a-${teamId}`;

type Row = Record<string, unknown> & { editedAt: number; by: string };
const server = {
  online: true,
  failTimes: false,
  // Workouts deleted on another phone: the API answers 404 for their times.
  gone: new Set<string>(),
  user: null as Coach | null,
  rows: new Map<string, Row>(),
  answers: new Map<string, { body: string; reply: unknown }>(),
  timeRequests: [] as Array<{ by: string | null; workoutId: string }>,
};

const rowKey = (body: Record<string, unknown>) => `${body.workoutId}:${body.blockId}:${body.athleteId}:${body.repNumber}`;
const out = (row: Row) => {
  const { editedAt, by, clientUpdatedAt, ...log } = row;
  void editedAt;
  void by;
  void clientUpdatedAt;
  return log;
};

function saveOnServer(body: Record<string, unknown>, by: string) {
  const key = rowKey(body);
  const now = Date.now();
  const stamp = Date.parse(String(body.clientUpdatedAt));
  const editedAt = Number.isFinite(stamp) && stamp <= now ? stamp : now;
  const current = server.rows.get(key);
  const newer = !current || current.editedAt <= editedAt;
  const splits = Array.isArray(body.splits) ? body.splits : [];
  if (!body.mm && !body.ss && !body.cc && !splits.length && !body.skipped) {
    if (current && newer) server.rows.delete(key);
    const left = server.rows.get(key);
    return left ? { ...out(left), stale: true } : { deleted: true };
  }
  if (newer) server.rows.set(key, { ...body, id: current?.id ?? body.id, editedAt, by });
  const row = server.rows.get(key)!;
  return newer ? out(row) : { ...out(row), stale: true };
}

function snapshotFor(user: Coach) {
  return {
    teamName: user.teamId,
    athletes: [{ id: athleteOf(user.teamId), name: "Atleta" }],
    workouts: [{ id: workoutOf(user.teamId), date: DAY, title: "Treino", blocks: [] }],
    timeLogs: [...server.rows.values()].filter((row) => row.workoutId === workoutOf(user.teamId)).map(out),
    competitions: [],
    meetEntries: [],
    meetResults: [],
  };
}

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  if (!server.online) throw new TypeError("Failed to fetch");
  const url = new URL(String(input), "http://aquastats.test");
  const method = (init.method || "GET").toUpperCase();
  const user = server.user;
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  if (url.pathname === "/api/v1/auth/logout") {
    server.user = null;
    return json({ ok: true });
  }
  if (!user) return json({ detail: "Sessão expirada." }, 401);
  if (url.pathname === "/api/v1/auth/me") return json({ id: user.id, role: "coach", teamName: user.teamId, teamId: user.teamId });
  if (url.pathname === "/api/v1/snapshot") {
    return json(url.searchParams.has("before") ? { ...snapshotFor(user), workouts: [], timeLogs: [] } : snapshotFor(user));
  }
  if (url.pathname.endsWith("/sync")) return json({ imported: 0 });
  if (url.pathname === "/api/v1/times" && method === "PUT") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    server.timeRequests.push({ by: user.id, workoutId: String(body.workoutId) });
    if (server.failTimes) return json({ detail: "Serviço indisponível." }, 503);
    if (server.gone.has(String(body.workoutId))) return json({ detail: "Treino não encontrado." }, 404);
    if (body.workoutId !== workoutOf(user.teamId)) return json({ detail: "Treino não encontrado." }, 404);
    // Same key: the stored answer; same key with another body: refused, as the API does.
    const idem = `${user.id}:${new Headers(init.headers).get("Idempotency-Key")}`;
    const seen = server.answers.get(idem);
    if (seen) return seen.body === init.body ? json(seen.reply) : json({ detail: "Chave repetida." }, 409);
    const reply = saveOnServer(body, user.id);
    server.answers.set(idem, { body: String(init.body), reply });
    return json(reply);
  }
  return json({ detail: "Não encontrado." }, 404);
}) as typeof fetch;

async function idle() {
  for (let round = 0; round < 30; round += 1) await new Promise((resolve) => setImmediate(resolve));
}

async function signIn(user: Coach) {
  server.user = user;
  await hydrate();
  await idle();
}

const cellOf = (teamId: string, repNumber = 1): CellRef => ({ athleteId: athleteOf(teamId), blockId: "b1", repNumber });
const keyOf = (teamId: string, repNumber = 1) => `${workoutOf(teamId)}:b1:${athleteOf(teamId)}:${repNumber}`;
const time = (ss: string, cc: string): TimeParts => ({ mm: "", ss, cc });
const type = (teamId: string, parts: TimeParts, repNumber = 1) =>
  actions.scheduleTimeSave(workoutOf(teamId), cellOf(teamId, repNumber), parts, null, "free", { immediate: true }).catch(() => undefined);
const onScreen = (teamId: string, repNumber = 1) =>
  getSnapshot().timeLogs.find((log) => `${log.workoutId}:${log.blockId}:${log.athleteId}:${log.repNumber}` === keyOf(teamId, repNumber));
const unsent = () => pendingCount(getSnapshot().timeLogs, getSnapshot().timeDeletes);
const sentBy = (user: Coach) => server.timeRequests.filter((request) => request.by === user.id);

it("a shared phone never hands a coach's unsent times to another team's coach", async () => {
  await signIn(coachA);
  server.online = false;
  await type(coachA.teamId, time("31", "40"));
  assert.equal(unsent(), 1);
  // The API refuses times for a while, signing out still works: the time is not sent.
  server.online = true;
  server.failTimes = true;
  await actions.logout();
  server.failTimes = false;

  await signIn(coachB);
  assert.equal(onScreen(coachA.teamId), undefined, "another team's time on screen");
  assert.equal(unsent(), 0);
  assert.equal(sentBy(coachB).length, 0, "another team's time sent as this coach");
  await actions.logout();

  // Back on the same phone, the coach who typed it gets it back, and it is saved.
  await signIn(coachA);
  assert.equal(server.rows.get(keyOf(coachA.teamId))?.cc, 40);
  assert.equal(onScreen(coachA.teamId)?.pending, false);
  assert.equal(unsent(), 0);
  await actions.logout();
});

it("another coach of the same team picks up the unsent times on a shared phone, and saves them", async () => {
  await signIn(coachA);
  server.online = false;
  await type(coachA.teamId, time("29", "10"), 2);
  server.online = true;
  server.failTimes = true;
  await actions.logout();
  server.failTimes = false;

  await signIn(coachA2);
  const row = server.rows.get(keyOf(coachA.teamId, 2));
  assert.equal(row?.ss, 29);
  assert.equal(row?.by, coachA2.id);
  assert.equal(unsent(), 0);
  await actions.logout();
});

it("signing out sends what is still waiting first, as the coach who typed it", async () => {
  await signIn(coachA);
  server.online = false;
  await type(coachA.teamId, time("33", "05"), 3);
  server.online = true;
  await actions.logout();
  const row = server.rows.get(keyOf(coachA.teamId, 3));
  assert.equal(row?.ss, 33);
  assert.equal(row?.by, coachA.id);
});

it("without network, signing out fails and keeps everything (nothing is dropped)", async () => {
  await signIn(coachA);
  server.online = false;
  await type(coachA.teamId, time("35", "00"), 4);
  await assert.rejects(actions.logout());
  assert.equal(onScreen(coachA.teamId, 4)?.pending, true);
  server.online = true;
  await actions.sendPendingTimes();
  await idle();
  assert.equal(server.rows.get(keyOf(coachA.teamId, 4))?.ss, 35);
  await actions.logout();
});

it("a time typed without network keeps the moment it was typed: a later correction from another phone wins", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(`${DAY}T08:00:00Z`) });
  try {
    await signIn(coachA);
    server.online = false;
    await type(coachA.teamId, time("31", "40"), 5);
    // 08:05: the other coach corrects the same time on a phone with network.
    mock.timers.setTime(Date.parse(`${DAY}T08:05:00Z`));
    saveOnServer({ ...snapshotRow(5), ss: 31, cc: 20, clientUpdatedAt: new Date().toISOString() }, coachA2.id);
    // 08:30: this phone is back online and retries.
    mock.timers.setTime(Date.parse(`${DAY}T08:30:00Z`));
    server.online = true;
    await actions.sendPendingTimes();
    await idle();
    assert.equal(server.rows.get(keyOf(coachA.teamId, 5))?.cc, 20, "the late retry overwrote the newer correction");
    assert.equal(onScreen(coachA.teamId, 5)?.cc, 20);
    assert.equal(onScreen(coachA.teamId, 5)?.pending, false);
    await actions.logout();
  } finally {
    mock.timers.reset();
  }
});

function snapshotRow(repNumber: number) {
  return {
    id: `row-${repNumber}`,
    workoutId: workoutOf(coachA.teamId),
    blockId: "b1",
    athleteId: athleteOf(coachA.teamId),
    repNumber,
    mm: 0,
    precisionCs: 1,
    splits: [],
    stroke: "free",
    skipped: false,
    recordedAt: `${DAY}T08:00:00.000Z`,
  };
}

it("a time cleared without network stays cleared: kept on the phone, never back on screen, sent with the network", async () => {
  await signIn(coachA);
  await type(coachA.teamId, time("40", "00"), 6);
  assert.equal(server.rows.get(keyOf(coachA.teamId, 6))?.ss, 40);
  server.online = false;
  await actions.scheduleTimeSave(workoutOf(coachA.teamId), cellOf(coachA.teamId, 6), emptyParts(), null, "free", { immediate: true }).catch(() => undefined);
  assert.equal(onScreen(coachA.teamId, 6), undefined);
  assert.equal(unsent(), 1, "the clear is not shown as waiting");
  const stored = JSON.parse(storage.getItem(`aquastats-pending-v2:${coachA.teamId}`) || "{}") as { deletes?: unknown[] };
  assert.equal(stored.deletes?.length, 1, "the clear is not kept on the phone");

  // A reload while the API refuses times: everything in memory goes, the phone keeps the clear.
  server.online = true;
  server.failTimes = true;
  await actions.logout();
  await signIn(coachA);
  assert.equal(onScreen(coachA.teamId, 6), undefined, "the cleared time came back on screen");
  assert.equal(unsent(), 1);
  await actions.refresh();
  assert.equal(onScreen(coachA.teamId, 6), undefined, "a snapshot refresh brought the cleared time back");

  server.failTimes = false;
  await actions.sendPendingTimes();
  await idle();
  assert.equal(server.rows.has(keyOf(coachA.teamId, 6)), false, "the time is still on the server");
  assert.equal(unsent(), 0);
  assert.equal(storage.getItem(`aquastats-pending-v2:${coachA.teamId}`), null);
  await actions.logout();
});

it("a clear and a newer time typed after it: the newer time wins", async () => {
  await signIn(coachA);
  await type(coachA.teamId, time("41", "00"), 7);
  server.online = false;
  await actions.scheduleTimeSave(workoutOf(coachA.teamId), cellOf(coachA.teamId, 7), emptyParts(), null, "free", { immediate: true }).catch(() => undefined);
  await type(coachA.teamId, time("41", "50"), 7);
  assert.equal(getSnapshot().timeDeletes.length, 0);
  server.online = true;
  await actions.sendPendingTimes();
  await idle();
  assert.equal(server.rows.get(keyOf(coachA.teamId, 7))?.cc, 50);
  assert.equal(onScreen(coachA.teamId, 7)?.cc, 50);
  await actions.logout();
});

it("deleting the account forgets its unsent times on the phone after sending them", async () => {
  await signIn(coachC);
  server.online = false;
  await type(coachC.teamId, time("30", "00"));
  server.online = true;
  await actions.sendPendingTimes();
  await idle();
  assert.equal(server.rows.get(keyOf(coachC.teamId))?.ss, 30);
  server.failTimes = true;
  server.online = false;
  await type(coachC.teamId, time("30", "10"), 2);
  server.online = true;
  server.user = null; // the account is gone: its session too
  await actions.logout({ forget: true });
  server.failTimes = false;
  assert.equal(storage.getItem(`aquastats-pending-v2:${coachC.teamId}`), null);
  assert.equal(unsent(), 0);
});

it("the old shared list on a phone: each team's coach only gets their own team's times", async () => {
  const legacy = (teamId: string, ss: number) => ({
    id: `legacy-${teamId}`,
    workoutId: workoutOf(teamId),
    blockId: "b1",
    athleteId: athleteOf(teamId),
    repNumber: 9,
    mm: 0,
    ss,
    cc: 0,
    precisionCs: 1,
    splits: [],
    stroke: "free",
    pending: true,
    recordedAt: `${DAY}T08:00:00.000Z`,
  });
  storage.setItem("aquastats-pending-times-v1", JSON.stringify([legacy(coachA.teamId, 44), legacy(coachB.teamId, 45)]));
  await signIn(coachA);
  assert.equal(server.rows.get(keyOf(coachA.teamId, 9))?.ss, 44);
  assert.equal(sentBy(coachA).some((request) => request.workoutId === workoutOf(coachB.teamId)), false);
  assert.equal(JSON.parse(storage.getItem("aquastats-pending-times-v1") || "[]").length, 1);
  await actions.logout();

  await signIn(coachB);
  assert.equal(server.rows.get(keyOf(coachB.teamId, 9))?.ss, 45);
  assert.equal(storage.getItem("aquastats-pending-times-v1"), null);
  await actions.logout();
});

it("a time refused for good (its workout deleted on another phone) stops being sent, and the coach is told", async () => {
  await signIn(coachA);
  server.gone.add(workoutOf(coachA.teamId));
  await type(coachA.teamId, time("30", "12"), 7);
  assert.equal(unsent(), 0, "still waiting to be sent");
  assert.equal(onScreen(coachA.teamId, 7), undefined);
  assert.equal(storage.getItem(`aquastats-pending-v2:${coachA.teamId}`), null, "still kept on the phone");
  assert.ok(getToasts().some((item) => item.message === "Um tempo não foi gravado." && item.detail?.includes("Treino não encontrado.")));
  const sent = sentBy(coachA).length;
  await actions.sendPendingTimes();
  assert.equal(sentBy(coachA).length, sent, "sent again");
  server.gone.clear();
  await actions.logout();
});

it("a refusal that may pass (the API down for a while) keeps the time, and sends it later", async () => {
  await signIn(coachA);
  server.failTimes = true;
  await type(coachA.teamId, time("31", "02"), 8);
  assert.equal(unsent(), 1);
  server.failTimes = false;
  await actions.sendPendingTimes();
  await idle();
  assert.equal(unsent(), 0);
  assert.equal(server.rows.get(keyOf(coachA.teamId, 8))?.cc, 2);
  await actions.logout();
});
