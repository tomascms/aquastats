import assert from "node:assert/strict";
import { test } from "node:test";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { LocaleProvider } from "@/i18n/provider";
import SwimmerHistoryPage from "./page";

// Static rendering sees the store's initial state: no times, older history still to come.
test("sem tempos, a página diz o que se passa em vez de ficar em branco", () => {
  const html = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(
        LocaleProvider,
        { initialLocale: "pt" } as ComponentProps<typeof LocaleProvider>,
        createElement(SwimmerHistoryPage),
      ),
    ),
  );
  assert.match(html, /role="status"[^>]*>A carregar…/);
  assert.doesNotMatch(html, /<ul/);
});
