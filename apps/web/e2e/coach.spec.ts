import { expect, test, type Page } from "@playwright/test";
import { COACH, cspViolations, signIn } from "./helpers";

// The grid opens on the first empty cell, which may be a 50 (the keypad then starts at the seconds and 1'23"45 cannot be
// typed): open a main set of 100 m or more first. A single rep has no "1×" ("Tarefa · 200 …").
async function pickLongSet(page: Page) {
  await page.getByRole("button", { name: /^Tarefa · (\d+×)?[1-9]\d{2,}/ }).first().click();
}

type SnapshotSession = { id: string; date: string; athleteIds: string[]; blocks: { type: string; rounds: number; segments: { distanceM: number }[] }[] };

// The latest session with swimmers and a set pickLongSet can open, whatever the generated data looks like (taper and
// pre-meet days can be all 25s and 50s).
async function latestTimedSession(page: Page): Promise<SnapshotSession> {
  const snapshot = (await (await page.request.get("/api/v1/snapshot")).json()) as { workouts: SnapshotSession[] };
  const long = (w: SnapshotSession) => w.blocks.some((b) => b.type === "main" && b.rounds <= 1 && (b.segments[0]?.distanceM ?? 0) >= 100);
  return snapshot.workouts.filter((w) => w.athleteIds.length && long(w)).sort((a, b) => b.date.localeCompare(a.date))[0];
}

test("pages carry a nonce-based CSP", async ({ request }) => {
  const response = await request.get("/entrar");
  expect(response.headers()["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
});

test("coach: swimmer summary, race analysis and training report", async ({ page }) => {
  const csp = cspViolations(page);
  await signIn(page, COACH);
  await expect(page.getByRole("heading", { name: "Hoje" })).toBeVisible();

  // First swimmers in the list whose last race can be opened (a few young ones have none).
  await page.goto("/coach/team");
  const swimmers = page.getByRole("link", { name: /Sintético/ });
  await expect(swimmers.first()).toBeVisible();
  let opened = false;
  for (let i = 0; i < 6 && !opened; i++) {
    await page.goto("/coach/team");
    await swimmers.nth(i).click();
    await expect(page.getByRole("heading", { name: /Como está/ })).toBeVisible();
    const race = page.getByRole("link", { name: /Ver análise da prova/ });
    // Races come with the older history: wait for the link or the "no races" note.
    await expect(race.or(page.getByText("Ainda sem provas registadas."))).toBeVisible();
    if (await race.count()) {
      await race.click();
      await expect(page.getByRole("heading", { name: "Porque correu assim?" })).toBeVisible();
      opened = true;
    }
  }
  expect(opened).toBe(true);

  await page.goto("/coach/provas/treino");
  await expect(page.getByRole("heading", { name: "Análise de treino" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Quant(o custou cada treino|os metros nadou cada atleta)/ })).toBeVisible();
  expect(csp).toEqual([]);
});

test("coach: the profile's 'Ver evolução' opens the analysis at the evolution panel", async ({ page }) => {
  await signIn(page, COACH);
  await page.goto("/coach/team");
  await page.getByRole("link", { name: /Sintético/ }).first().click();
  await page.getByRole("link", { name: /Ver evolução/ }).click();
  await expect(page.getByRole("heading", { name: /está a ficar mais rápido\?$/ })).toBeInViewport();
});

test("coach: times a rep in the timing grid", async ({ page }) => {
  const csp = cspViolations(page);
  await signIn(page, COACH);
  const latest = await latestTimedSession(page);
  await page.goto(`/coach/workouts/${latest.id}`);
  await page.getByRole("link", { name: "Registar tempos" }).click();
  await pickLongSet(page);

  const keys = page.getByRole("group", { name: "Teclas numéricas" });
  await expect(keys).toBeVisible();
  // Clear the selected cell, then type 1'23"45.
  const erase = page.getByRole("button", { name: "Apagar dígito" });
  for (let i = 0; i < 6; i++) await erase.click();
  for (const digit of "012345") await keys.getByRole("button", { name: `Dígito ${digit}`, exact: true }).click();
  await expect(page.getByLabel("Tempo 01 minutos 23 segundos 45 centésimos")).toBeVisible();
  await expect(page.getByText("01'23\"45").first()).toBeVisible();
  expect(csp).toEqual([]);
});

test("coach: the model runs in the Web Worker, never inline", async ({ page }) => {
  const inline: string[] = [];
  page.on("console", (m) => m.text().includes("[ml] inline") && inline.push(m.text()));
  await signIn(page, COACH);
  // The model only runs for today's (or a future) session: copy the latest one to today, then open its timing grid.
  type Session = { id: string; date: string; shift: string; course?: string; groups?: string[]; athleteIds: string[]; blocks: unknown[] };
  const snapshot = (await (await page.request.get("/api/v1/snapshot")).json()) as { workouts: Session[] };
  const latest = snapshot.workouts.filter((w) => w.athleteIds.length && w.course).sort((a, b) => b.date.localeCompare(a.date))[0];
  const headers = { Origin: new URL(page.url()).origin, "Idempotency-Key": crypto.randomUUID() };
  const { shift, course, groups, blocks } = latest;
  const data = { title: "E2E worker", date: new Date().toLocaleDateString("sv-SE"), shift, course, groups, blocks };
  const created = await page.request.post("/api/v1/workouts", { headers, data });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  try {
    // Its own timeout, so the session is still removed when the worker never loads.
    const worker = page.waitForResponse((r) => r.url().endsWith("/ml.worker.js"), { timeout: 30_000 });
    await page.goto(`/coach/workouts/${id}`);
    await page.getByRole("link", { name: "Registar tempos" }).click();
    const res = await worker;
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/javascript/);
    await page.waitForTimeout(3000);
    expect(inline).toEqual([]);
  } finally {
    await page.request.delete(`/api/v1/workouts/${id}`, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
  }
});

test("coach: apagar mostra Desfazer 5 s e Desfazer repõe o tempo sem duplicar a gravação", async ({ page, context }) => {
  await signIn(page, COACH);
  const latest = await latestTimedSession(page);
  await page.goto(`/coach/workouts/${latest.id}`);
  await page.getByRole("link", { name: "Registar tempos" }).click();
  await pickLongSet(page);

  const keys = page.getByRole("group", { name: "Teclas numéricas" });
  const erase = page.getByRole("button", { name: "Apagar dígito" });
  for (let i = 0; i < 6; i++) await erase.click();
  for (const digit of "012233") await keys.getByRole("button", { name: `Dígito ${digit}`, exact: true }).click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Guardado")).toBeVisible();

  // Every PUT that would clear the final time (a delete, or a clear that keeps the splits).
  const deletes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "PUT" || !request.url().includes("/api/v1/times")) return;
    const body = request.postDataJSON() as { mm: number; ss: number; cc: number; skipped: boolean };
    if (!body.mm && !body.ss && !body.cc && !body.skipped) deletes.push(request.url());
  });

  await context.setOffline(true);
  await page.getByText("Estilo · parciais · apagar").click();
  const remove = page.getByRole("button", { name: "Apagar tempo" });
  const box = await remove.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await remove.click();
  await expect(page.getByLabel("Tempo 01 minutos 22 segundos 33 centésimos")).toHaveCount(0);
  await expect(page.getByText("Tempo apagado")).toBeVisible();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByLabel("Tempo 01 minutos 22 segundos 33 centésimos")).toBeVisible();
  await expect(page.getByText("01'22\"33").first()).toBeVisible();

  await context.setOffline(false);
  await page.waitForTimeout(6000); // past the undo window: a delete that was not cancelled would go out now
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Guardado")).toBeVisible();
  expect(deletes).toEqual([]);
  await page.reload();
  // The grid reopens on the first empty cell, which may be in another set: open the same set again.
  await pickLongSet(page);
  await expect(page.getByText("01'22\"33").first()).toBeVisible();
});

test("coach: um tempo apagado sem rede fica apagado depois de fechar o separador, e chega à API", async ({ page, context }) => {
  await signIn(page, COACH);
  // A fresh copy of the latest session: its cells have no splits yet, so clearing a time deletes it.
  type Session = { id: string; date: string; shift: string; course?: string; groups?: string[]; athleteIds: string[]; blocks: unknown[] };
  const source = (await latestTimedSession(page)) as unknown as Session;
  const headers = { Origin: new URL(page.url()).origin, "Idempotency-Key": crypto.randomUUID() };
  const { shift, course, groups, blocks } = source;
  const data = { title: "E2E sem rede", date: new Date().toLocaleDateString("sv-SE"), shift, course, groups, blocks };
  const created = await page.request.post("/api/v1/workouts", { headers, data });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  // Swimmers are picked per session, after it exists.
  const picked = await page.request.patch(`/api/v1/workouts/${id}`, {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    data: { athleteIds: source.athleteIds.slice(0, 3) },
  });
  expect(picked.status()).toBe(200);
  type Log = { workoutId: string; mm: number; ss: number; cc: number };
  const marked = async (from: Page) =>
    ((await (await from.request.get("/api/v1/snapshot")).json()) as { timeLogs: Log[] }).timeLogs.filter(
      (log) => log.workoutId === id && log.mm === 2 && log.ss === 31 && log.cc === 7,
    ).length;
  let current = page;
  try {
    await page.goto(`/coach/workouts/${id}`);
    await page.getByRole("link", { name: "Registar tempos" }).click();
    await pickLongSet(page);
    const keys = page.getByRole("group", { name: "Teclas numéricas" });
    for (const digit of "023107") await keys.getByRole("button", { name: `Dígito ${digit}`, exact: true }).click();
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Guardado")).toBeVisible();
    expect(await marked(page)).toBe(1);

    // At the pool without network: the coach clears it and the undo window passes.
    await context.setOffline(true);
    await page.getByText("Estilo · parciais · apagar").click();
    await page.getByRole("button", { name: "Apagar tempo" }).click();
    await expect(page.getByText("Tempo apagado")).toBeVisible();
    await page.waitForTimeout(6000);
    await expect(page.getByText("1 pendente").first()).toBeVisible();
    // The tab is closed before the network is back.
    await page.close();

    current = await context.newPage();
    await context.setOffline(false);
    await current.goto(`/coach/workouts/${id}`);
    // Opening the app sends it: nobody presses "Guardar".
    await expect.poll(() => marked(current)).toBe(0);
  } finally {
    await current.request.delete(`/api/v1/workouts/${id}`, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
  }
});
