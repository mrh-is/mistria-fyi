import type { BrowserContext, Page } from "@playwright/test";

import { builtLocaleChunks } from "../../scripts/built-locale-chunks.js";
import { expect, test } from "../browser/test.js";
import { goOffline, waitForControl, waitForHydration } from "./service-worker.js";

const cachedPaths = (page: Page, paths: readonly string[]): Promise<string[]> =>
  page.evaluate(async (candidates) => {
    const cached = await Promise.all(
      candidates.map(async (path) => ((await caches.match(path)) ? path : undefined)),
    );
    return cached.filter((path): path is string => path !== undefined);
  }, paths);
const cacheOnlyVisitedLocale = async (page: Page) => {
  const { en: enChunks = [], ja: jaChunks = [] } = builtLocaleChunks();
  expect(enChunks.length).toBeGreaterThan(0);
  expect(jaChunks.length).toBeGreaterThan(0);

  await page.goto("/en");
  await waitForControl(page);

  // Every English chunk arrives without being requested by a page; no Japanese chunk does.
  await expect.poll(() => cachedPaths(page, enChunks), { timeout: 15_000 }).toEqual(enChunks);
  expect(await cachedPaths(page, jaChunks)).toEqual([]);
  return jaChunks;
};

const seedPartialJapaneseCacheAndGoOffline = async (
  jaChunks: string[],
  page: Page,
  context: BrowserContext,
) => {
  // Leave Japanese one chunk short of complete, as a download the network cut off would.
  const [, ...partialJaChunks] = jaChunks;
  await page.evaluate(async (paths) => {
    const cacheKeys = await caches.keys();
    const version = cacheKeys.find((name) => name.startsWith("cache-"));
    if (version === undefined) {
      throw new Error("The service worker has no versioned cache");
    }
    const cache = await caches.open(version);
    await cache.addAll(paths);
  }, partialJaChunks);

  await context.setOffline(true);
};

const openCachedRecipePage = async (page: Page) => {
  // A category this session never opened still renders its names offline.
  await page
    .getByRole("link", { name: /^Recipes/u })
    .first()
    .click();
  await expect(page).toHaveURL(/\/en\/recipes$/u);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
};

const searchCachedEnglishCopy = async (page: Page) => {
  // Sitewide search, on the home page, loads every category's names on first open.
  await page.goBack();
  await expect(page).toHaveURL(/\/en$/u);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("textbox", { name: "Search items" }).fill("turnip");
  await expect(page.getByRole("status").filter({ hasText: /\d+ results?/u })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
};

const verifyOfflineJapaneseSwitchIsRefused = async (page: Page) => {
  // An incomplete locale explains itself instead of navigating to a broken page.
  await page.getByRole("button", { name: "Quick settings" }).click();
  await page.getByRole("button", { name: "Choose language" }).click();
  await page.getByRole("button", { name: "日本語 Beta translation" }).click();
  await expect(
    page.getByRole("status").filter({
      hasText: "Go online to download the Japanese text, then try again.",
    }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/en$/u);
};

test("keeps the visited locale offline and leaves other locales to download on demand", async ({
  context,
  page,
}) => {
  const jaChunks = await cacheOnlyVisitedLocale(page);
  await seedPartialJapaneseCacheAndGoOffline(jaChunks, page, context);
  await openCachedRecipePage(page);
  await searchCachedEnglishCopy(page);
  await verifyOfflineJapaneseSwitchIsRefused(page);
});
const goOfflineWithSpanishSearchCached = async (page: Page, context: BrowserContext) => {
  await page.goto("/es");
  await waitForControl(page);
  await expect
    .poll(() => cachedPaths(page, ["/es/about"]), { timeout: 15_000 })
    .toEqual(["/es/about"]);

  await goOffline(context);
};

test("runs bilingual search and hydrates an unopened route offline", async ({ context, page }) => {
  await goOfflineWithSpanishSearchCached(page, context);
  await page.getByRole("button", { exact: true, name: "Buscar" }).click();
  await page.getByRole("textbox", { name: "Buscar elementos" }).fill("Request for a Turnip");
  await expect(page.getByRole("button", { name: "Marcar Encargo de nabo" })).toBeVisible();

  const response = await page.goto("/es/about");
  expect(response?.fromServiceWorker()).toBe(true);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { exact: true, name: "Datos" })).toBeVisible();
  await expect(page.getByText(/Los datos actuales de la guía se generaron/u)).toBeVisible();
});
