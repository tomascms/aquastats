import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { SWIMMER, cspViolations, signIn } from "./helpers";

test("swimmer: sees their last session written for them", async ({ page }) => {
  const csp = cspViolations(page);
  await signIn(page, SWIMMER);
  await expect(page).toHaveURL(/\/swimmer/);
  await expect(page.getByText("O teu último treino")).toBeVisible();
  expect(csp).toEqual([]);
});

test("swimmer: is told about new terms, accepts them and is not asked again", async ({ page }) => {
  // The demo account has the terms in force; until it accepts, its session says it has not.
  let accepted = false;
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), termsCurrent: accepted } });
  });
  page.on("response", (response) => {
    if (response.url().endsWith("/api/v1/auth/accept-terms")) accepted = response.ok();
  });
  await signIn(page, SWIMMER);
  const notice = page.getByRole("region", { name: "Novos termos e política de privacidade" });
  await expect(notice).toBeVisible();
  await expect(page.getByText("O teu último treino")).toBeVisible(); // it blocks nothing
  expect((await new AxeBuilder({ page }).include("section[aria-labelledby=new-terms]").analyze()).violations).toEqual([]);
  await notice.getByRole("button", { name: "Li e aceito" }).click();
  await expect(notice).toBeHidden();
  await page.reload();
  await expect(page.getByText("O teu último treino")).toBeVisible();
  await expect(notice).toBeHidden();
  expect(accepted).toBe(true);
});
