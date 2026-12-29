import { expect, test, type Page } from "@playwright/test";

// What is typed, or autofilled by the password manager, before the page finishes loading must survive hydration:
// on a slow phone at the pool the JavaScript arrives seconds after the form. Holding the JavaScript back until the
// fields are filled makes that moment certain in every engine.
async function fillBeforeLoad(page: Page, path: string, fields: Record<string, string>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(path, { waitUntil: "domcontentloaded" });
  for (const [selector, value] of Object.entries(fields)) await page.locator(selector).fill(value);
  release();
  // Hydrated: React has attached itself to the form (before that, a click would submit the plain HTML form).
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some((key) => key.startsWith("__react")));
  });
}

test("entrar: o que se escreve antes de a página carregar não se perde", async ({ page }) => {
  const status = page.waitForResponse("**/api/v1/auth/status"); // its answer re-renders the form
  await fillBeforeLoad(page, "/entrar", { "#auth-email": "alguem@exemplo.test", "#auth-password": "uma-palavra-passe" });
  await status;
  let sent: { email?: string; password?: string } = {};
  await page.route("**/api/v1/auth/login", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 401, json: { detail: "Email ou palavra-passe incorretos." } });
  });
  await expect(page.locator("#auth-email")).toHaveValue("alguem@exemplo.test");
  await expect(page.locator("#auth-password")).toHaveValue("uma-palavra-passe");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect.poll(() => sent.email).toBe("alguem@exemplo.test");
  expect(sent.password).toBe("uma-palavra-passe");
});

test("repor: o email escrito antes de a página carregar é o que se envia", async ({ page }) => {
  let sent: { email?: string } = {};
  await page.route("**/api/v1/auth/forgot", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true } });
  });
  await fillBeforeLoad(page, "/repor", { "#forgot-email": "alguem@exemplo.test" });
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect.poll(() => sent.email).toBe("alguem@exemplo.test");
});
