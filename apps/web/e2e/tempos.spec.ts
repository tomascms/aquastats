import { expect, test, type Page } from "@playwright/test";
import { COACH, cspViolations, signIn } from "./helpers";

// Times explained (docs/natacao): the training chips, the week card on the profile and the race story.
type Snapshot = {
  workouts: { id: string; date: string }[];
  timeLogs: { workoutId: string }[];
  competitions: { id: string; date: string }[];
  meetEntries: { id: string; competitionId: string }[];
  meetResults: { entryId: string }[];
};

async function snapshot(page: Page) {
  return (await (await page.request.get("/api/v1/snapshot")).json()) as Snapshot;
}

test("coach: the workout chart shows each rep's tooltip by keyboard and by touch", async ({ page }) => {
  const csp = cspViolations(page);
  await signIn(page, COACH);
  const data = await snapshot(page);
  const timed = new Set(data.timeLogs.map((log) => log.workoutId));
  const recent = data.workouts.filter((w) => timed.has(w.id)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);

  // "Hoje vs a última vez" needs a set swum before: the latest session that has one, once the history is in.
  const chart = page.getByRole("group", { name: /Hoje vs a última vez$/ }).first();
  for (const workout of recent) {
    await page.goto(`/coach/workouts/${workout.id}`);
    await expect(page.getByRole("heading", { name: "O que aconteceu neste treino?" })).toBeVisible();
    await expect(page.getByText("A carregar o histórico")).toHaveCount(0);
    if (await chart.count()) break;
  }
  const dots = chart.getByRole("img");
  await expect(dots.nth(1)).toBeVisible();
  // The chart fits the phone card: both sides of "igual" are on screen without scrolling inside the card.
  expect(await chart.evaluate((svg) => svg.getBoundingClientRect().width <= svg.parentElement!.clientWidth)).toBe(true);
  const tip = page.getByRole("tooltip");
  const firstLine = async (i: number) => (await dots.nth(i).getAttribute("aria-label"))!.split(" · ")[0];

  // Keyboard: focus shows the rep's tooltip and Tab moves it to the next rep.
  await dots.first().focus();
  await expect(tip).toContainText(await firstLine(0));
  await page.keyboard.press("Tab");
  await expect(dots.nth(1)).toBeFocused();
  await expect(tip).toContainText(await firstLine(1));

  // Touch: the first tap shows the tooltip for that rep. Reps at the same % overlap and the later one is drawn on
  // top, so tap the last rep: nothing covers it.
  const last = (await dots.count()) - 1;
  await dots.nth(last).tap();
  await expect(tip).toContainText(await firstLine(last));
  expect(csp).toEqual([]);
});

test("coach: the profile shows the week card", async ({ page }) => {
  const csp = cspViolations(page);
  await signIn(page, COACH);
  await page.goto("/coach/team");
  const swimmers = page.getByRole("link", { name: /Sintético/ });
  await expect(swimmers.first()).toBeVisible();
  let shown = false;
  // A few young swimmers have too few times; the first with a week card is enough.
  for (let i = 0; i < 6 && !shown; i++) {
    await page.goto("/coach/team");
    await swimmers.nth(i).click();
    const section = page.getByRole("region", { name: "Tempos explicados" });
    const week = section.locator("#semana");
    await expect(week.or(section.getByText("Ainda sem tempos suficientes para comparar com o costume."))).toBeVisible();
    if (await week.count()) {
      await expect(week).toContainText("Semana de");
      await expect(week.getByRole("heading", { level: 3 })).toBeVisible();
      shown = true;
    }
  }
  expect(shown).toBe(true);
  expect(csp).toEqual([]);
});

test("coach: the meet page says what the race says about training", async ({ page }) => {
  const csp = cspViolations(page);
  await signIn(page, COACH);
  const data = await snapshot(page);
  const swum = new Set(data.meetResults.map((result) => result.entryId));
  const meets = new Set(data.meetEntries.filter((entry) => swum.has(entry.id)).map((entry) => entry.competitionId));
  const meet = data.competitions.filter((item) => meets.has(item.id)).sort((a, b) => b.date.localeCompare(a.date))[0];
  await page.goto(`/coach/competicoes/${meet.id}`);

  const stories = page.getByText("O que a prova diz do treino").first();
  await expect(stories).toBeVisible();
  // Nothing may widen the page past the phone (it zooms out and taps land elsewhere).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // Each race is a closed <details>; opening the first shows its story.
  await stories.locator("..").locator("summary").first().click();
  await expect(page.getByRole("heading", { name: "Como chegou à prova" }).first()).toBeVisible();
  expect(csp).toEqual([]);
});
