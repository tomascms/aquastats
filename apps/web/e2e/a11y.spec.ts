import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { COACH, signIn } from "./helpers";

// Públicas: não precisam de sessão.
for (const path of ["/privacidade", "/termos"]) {
  test(`${path} hidrata sem erros de consola`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });
}

test("/entrar sem violações label, duplicate-id e color-contrast", async ({ page }) => {
  await page.goto("/entrar");
  // O widget Turnstile mantém a rede ativa; "networkidle" nunca chega com a chave de site definida.
  await page.locator("form input").first().waitFor();
  const { violations } = await new AxeBuilder({ page })
    .withRules(["label", "duplicate-id", "duplicate-id-aria", "color-contrast"])
    .exclude("iframe") // widget Turnstile (origem externa)
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});

test("coach: Hoje e matriz sem violações label, duplicate-id e color-contrast", async ({ page }) => {
  await signIn(page, COACH);
  await expect(page.getByRole("heading", { name: "Hoje" })).toBeVisible();
  const data = (await (await page.request.get("/api/v1/snapshot")).json()) as { workouts: { id: string; date: string }[] };
  const latest = data.workouts.sort((a, b) => b.date.localeCompare(a.date))[0];
  for (const target of ["/coach", `/coach/workouts/${latest.id}`]) {
    await page.goto(target);
    await page.locator("main").first().waitFor();
    const { violations } = await new AxeBuilder({ page })
      .withRules(["label", "duplicate-id", "duplicate-id-aria", "color-contrast"])
      .analyze();
    expect(violations.map((v) => `${target} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
});
