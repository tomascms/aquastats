import { defineConfig, devices, type Project } from "@playwright/test";

// End-to-end flows against a running site with the synthetic demo team (README › Run it locally).
// Locally: E2E_BASE_URL defaults to the demo on 127.0.0.1:3002 and Chromium uses the installed Edge.

// The app is used on a phone at the pool: every engine runs at the same phone width, with touch.
const phone = { viewport: { width: 375, height: 812 }, hasTouch: true, locale: "pt-PT" };
const ENGINES: Record<string, Project["use"]> = {
  // Android's Chrome.
  chromium: { ...phone, isMobile: true, channel: process.env.CI ? undefined : "msedge" },
  // The iPhone's Safari: WebKit with the iPhone's user agent and touch, at the same width as the others.
  webkit: { ...devices["iPhone 13"], ...phone },
  // Firefox has no mobile mode: the same width and touch.
  firefox: { ...phone, browserName: "firefox" },
};

// Every change runs Chromium (ci.yml). WebKit and Firefox run weekly and on request (e2e-motores.yml), or locally with
// E2E_ENGINES=webkit after `npx playwright install webkit`.
const engines = (process.env.E2E_ENGINES || "chromium").split(",").map((name) => name.trim()).filter(Boolean);
const unknown = engines.filter((name) => !(name in ENGINES));
if (unknown.length) throw new Error(`E2E_ENGINES: unknown engine ${unknown.join(", ")} (use ${Object.keys(ENGINES).join(", ")})`);

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://127.0.0.1:3002",
    trace: "retain-on-failure",
  },
  projects: engines.map((name) => ({ name, use: ENGINES[name] })),
});
