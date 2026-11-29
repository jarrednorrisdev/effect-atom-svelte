import type { Page } from "@playwright/test";

import { expect } from "./servers.ts";

/**
 * Waits until the page has hydrated, then for Playwright's `networkidle`, before a test types,
 * clicks or presses a key: before hydration, input is lost. The layout marks
 * `<html data-hydrated>` once it mounts. `networkidle` alone isn't enough: on a slow CI runner the
 * network went quiet while the scripts still ran, so a Ctrl+K opened nothing and a typed title
 * came out twice (#88). `networkidle` fires once per document, so when it fired before
 * hydration, requests that hydration starts may still be in flight: assert on what they load
 * with an auto-waiting `expect`, as the tests do.
 */
export const ready = async (page: Page) => {
  await expect(page.locator("html[data-hydrated]")).toBeAttached();
  await page.waitForLoadState("networkidle");
};
