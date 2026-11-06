import assert from "node:assert/strict";
import { test } from "node:test";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import { SiteFooter } from "./site-footer";

const html = (contact: string) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(LocaleProvider, { initialLocale: "pt" } as ComponentProps<typeof LocaleProvider>, createElement(SiteFooter, { contact })),
    ),
  );

test("SiteFooter com contact por prop renderiza igual sem APP_URL (cliente)", () => {
  const prev = process.env.APP_URL;
  process.env.APP_URL = "https://aquastats.example";
  const server = html("contact@aquastats.example");
  delete process.env.APP_URL;
  const client = html("contact@aquastats.example");
  if (prev !== undefined) process.env.APP_URL = prev;
  assert.equal(client, server);
  assert.match(client, /mailto:contact@aquastats\.example/);
});

test("SiteFooter sem contact não mostra a ligação de contacto", () => {
  assert.doesNotMatch(html(""), /mailto:/);
});
