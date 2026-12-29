import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { COACH, SWIMMER, signIn } from "./helpers";

// Every screen against every WCAG 2.x A/AA rule axe checks, on the phone (audit 2026-12, F8). A new screen goes
// in the list; a violation names the screen, the rule and the elements.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// The recent weeks, as the app loads them (the whole history is tens of MB).
const recent = () => {
  const day = new Date();
  day.setDate(day.getDate() - 42);
  return `/api/v1/snapshot?since=${day.toLocaleDateString("sv-SE")}`;
};

async function scan(page: Page, label: string): Promise<string[]> {
  // The Turnstile widget is another site's page.
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).exclude("iframe").analyze();
  return violations.map((v) => `${label} ${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
}

async function violations(page: Page, path: string): Promise<string[]> {
  await page.goto(path);
  await page.locator("main, form, h1").first().waitFor();
  await page.waitForTimeout(1000);
  await page.getByText(/A carregar/).first().waitFor({ state: "hidden", timeout: 15_000 }).catch(() => undefined);
  return scan(page, path);
}

test("ecrãs públicos sem violações WCAG A/AA", async ({ page }) => {
  test.setTimeout(240_000);
  const found: string[] = [];
  for (const path of ["/entrar", "/repor", "/privacidade", "/termos", "/seguranca", "/confirmar/x", "/repor/x", "/responsavel/x", "/entrar/X0X0X0", "/aprovar-treinador", "/confirmar-pendente"]) {
    found.push(...(await violations(page, path)));
  }
  expect(found).toEqual([]);
});

test("ecrãs do treinador sem violações WCAG A/AA", async ({ page }) => {
  test.setTimeout(480_000);
  await signIn(page, COACH);
  type Snap = {
    workouts: { id: string; date: string }[];
    athletes: { id: string }[];
    meetEntries: { id: string; competitionId: string }[];
    meetResults: { entryId: string }[];
    timeLogs: { workoutId: string }[];
  };
  const snap = (await (await page.request.get(recent())).json()) as Snap;
  const workout = [...snap.workouts].sort((a, b) => b.date.localeCompare(a.date))[0];
  const withResult = new Set(snap.meetResults.map((result) => result.entryId));
  const entry = snap.meetEntries.find((item) => withResult.has(item.id)) ?? snap.meetEntries[0];
  const meet = entry.competitionId;
  const found: string[] = [];
  for (const path of [
    "/coach",
    "/coach/competicoes",
    `/coach/competicoes/${meet}`,
    `/coach/competicoes/${meet}/resultados/${entry.id}`,
    `/coach/competicoes/${meet}/resultados/${entry.id}/edit`,
    "/coach/definicoes",
    "/coach/epoca",
    "/coach/interno/piloto",
    `/coach/matrix/${workout.id}`,
    "/coach/provas",
    "/coach/provas/treino",
    "/coach/team",
    `/coach/team/${snap.athletes[0].id}`,
    `/coach/workouts/${workout.id}`,
    `/coach/workouts/${workout.id}/edit`,
    "/coach/workouts/new",
  ]) {
    found.push(...(await violations(page, path)));
  }
  // A selected cell that already holds a time: its small labels sit on the selection colour. Which cell the
  // matrix selects first depends on the data, so it is chosen here.
  const timed = new Set(snap.timeLogs.map((log) => log.workoutId));
  const withTimes = [...snap.workouts].sort((a, b) => b.date.localeCompare(a.date)).find((item) => timed.has(item.id));
  if (withTimes) {
    await violations(page, `/coach/matrix/${withTimes.id}`);
    await page.getByRole("button", { name: /\d{2}\W\d{2}\W\d{2}/ }).first().click(); // a time such as 01'57"70
    found.push(...(await scan(page, `/coach/matrix/${withTimes.id} (célula com tempo selecionada)`)));
  }
  expect(found).toEqual([]);
});

test("ecrãs do atleta sem violações WCAG A/AA", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, SWIMMER);
  const snap = (await (await page.request.get(recent())).json()) as { workouts: { id: string; date: string }[] };
  const workout = [...snap.workouts].sort((a, b) => b.date.localeCompare(a.date))[0];
  const found: string[] = [];
  for (const path of ["/swimmer", "/swimmer/definicoes", "/swimmer/history", "/swimmer/provas", "/swimmer/provas/treino", `/swimmer/workout/${workout.id}`]) {
    found.push(...(await violations(page, path)));
  }
  expect(found).toEqual([]);
});
