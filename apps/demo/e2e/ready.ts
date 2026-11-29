import type { Page } from "@playwright/test";

import { expect } from "./servers.ts";

/**
 * Waits until the page has hydrated and its requests have settled, before a test types, clicks
 * or presses a key: before hydration, input is lost. The layout marks `<html data-hydrated>` once
 * it mounts. The network going quiet isn't enough: on a slow CI runner it went quiet while the
 * scripts still ran, so a Ctrl+K opened nothing and a typed title came out twice (#88).
 */
export const ready = async (page: Page) => {
  await expect(page.locator("html[data-hydrated]")).toBeAttached();
  await page.waitForLoadState("networkidle");
};
