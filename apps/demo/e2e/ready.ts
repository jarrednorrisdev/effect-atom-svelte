import type { Page } from "@playwright/test";

import { expect } from "./servers.ts";

/**
 * Waits until the page is ready for input: it has hydrated, and every `ServerHtml` has the page's
 * HTML. Before hydration, input is lost: the layout marks `<html data-hydrated>` once it mounts,
 * and before that a Ctrl+K opened nothing and a typed title came out twice. `ServerHtml` fetches
 * the page's HTML after hydration and shows "…" (marked `aria-busy`) until then; its text can wrap
 * the line it sits on and move what's below it under a click.
 *
 * Not Playwright's `networkidle` (#88). Once it has fired, Playwright withdraws it at the page's
 * next lifecycle event (such as `load`) if a request started since, and when that request had
 * already finished, nothing fires it again: on /forms in Firefox, it never came, with the network
 * quiet for 28 s. Playwright also advises against it. What a test reads after this, such as data a
 * page loads, it waits for with an auto-waiting `expect`.
 */
export const ready = async (page: Page) => {
  await expect(page.locator("html[data-hydrated]")).toBeAttached();
  await expect(
    page.locator(".server-html output[aria-busy='true']")
  ).toHaveCount(0);
};
