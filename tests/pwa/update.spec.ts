import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import type { BrowserContext, Page } from "@playwright/test";

import { hasText } from "#lib/utils/has-text.ts";

import { builtLocaleChunks } from "../../scripts/built-locale-chunks.js";
import { ASSETS_OUTPUT } from "../../scripts/lib/build-output.js";
import { PRERENDERED_ROUTES } from "../../src/lib/i18n/prerender-entries.js";
import { expect, test } from "../browser/test.js";
import {
  goOffline,
  goOnline,
  stopRestartedWorkers,
  waitForControl,
  waitForHydration,
} from "./service-worker.js";

const WORKER_PATH = `${ASSETS_OUTPUT}/service-worker.js`;
const VERSION_PATH = `${ASSETS_OUTPUT}/_app/version.json`;

test.beforeEach(async ({ context }) => {
  await stopRestartedWorkers(context);
});

const cacheNames = (page: Page): Promise<string[]> => page.evaluate(() => caches.keys());

/**
 * Simulates a deploy by rewriting the built worker's version, which names its cache. The preview
 * server records each file's size at startup and sends it as `Content-Length`, so the new version
 * must keep the byte length: this swaps the version's last letter or digit.
 *
 * Only the worker & version metadata change: the pages and their chunks are the same build, so a
 * page reloaded onto the new worker still reports the old version. {@link reportVersion} stands in
 * for a page built as the new version.
 */
const deployNewVersion = (version: string): { newVersion: string; restore: () => void } => {
  const original = readFileSync(WORKER_PATH, "utf8");
  const originalMetadata = readFileSync(VERSION_PATH, "utf8");
  const newVersion = version.replace(/\w(?=\W*$)/u, (last) => (last === "x" ? "y" : "x"));
  const updated = original.replaceAll(version, newVersion);
  if (updated === original) {
    throw new Error(`The built worker doesn't contain "${version}"`);
  }
  writeFileSync(WORKER_PATH, updated);
  writeFileSync(VERSION_PATH, originalMetadata.replaceAll(version, newVersion));
  return {
    newVersion,
    restore: () => {
      writeFileSync(WORKER_PATH, original);
      writeFileSync(VERSION_PATH, originalMetadata);
    },
  };
};

/** The versions the worker has recorded for open pages, as the pages reported them. */
const reportedVersions = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const cache = await caches.open("client-versions-v1");
    const response = await cache.match("/__client-versions");
    const record = (await response?.json()) as Record<string, string> | undefined;
    return Object.values(record ?? {});
  });

/** Has `page` report `version` to the worker, as a page built as that version would. */
const reportVersion = async (page: Page, version: string): Promise<void> => {
  await page.evaluate((reported) => {
    navigator.serviceWorker.controller?.postMessage({
      type: "mfg:client-version",
      version: reported,
    });
  }, version);
};

const versionCacheOf = (names: readonly string[]): string => {
  const name = names.find((candidate) => candidate.startsWith("cache-"));
  if (!hasText(name)) {
    throw new Error("The service worker has no versioned cache");
  }
  return name;
};

/** Marks the document, so a reload (which replaces it) shows as the mark's absence. */
const markDocument = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    document.documentElement.dataset.beforeUpdate = "true";
  });
};

const stillSameDocument = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.dataset.beforeUpdate === "true");

/** DevTools interception can make Chromium activate an identical worker and reload again. */
const retryAfterNavigation = async <Value>(operation: () => Promise<Value>): Promise<Value> => {
  const result = Promise.withResolvers<Value>();
  await expect
    .poll(
      async () => {
        try {
          result.resolve(await operation());
          return true;
        } catch (error) {
          if (error instanceof Error && error.message.includes("Execution context was destroyed")) {
            return false;
          }
          throw error;
        }
      },
      { message: "Complete the browser evaluation after navigation" },
    )
    .toBe(true);
  return result.promise;
};
const cacheEnglishBeforeUpdate = async (page: Page) => {
  await page.goto("/en");
  await waitForControl(page);
  const oldCache = versionCacheOf(await cacheNames(page));
  const englishChunks = builtLocaleChunks().en;
  expect(englishChunks.length).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page.evaluate(async (paths) => {
        const cached = await Promise.all(paths.map((path) => caches.match(path)));
        return cached.every(Boolean);
      }, englishChunks),
    )
    .toBe(true);
  return oldCache;
};

const holdUpdateWithSettingsDialog = async (page: Page) => {
  await page.getByRole("button", { name: "Quick settings" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await markDocument(page);
};
const installUpdateWithoutReload = async (
  page: Page,
  context: BrowserContext,
  newVersion: string,
) => {
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await waitForTakeover(context, `cache-${newVersion}`);
  expect(await stillSameDocument(page)).toBe(true);
};

const openUnvisitedRecipesWhileOffline = async (context: BrowserContext, page: Page) => {
  await goOffline(context);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page
    .getByRole("link", { name: /^Recipes/u })
    .first()
    .click();
  await expect(page).toHaveURL(/\/en\/recipes$/u);
  await expect(page.getByRole("heading", { level: 1, name: "Recipes" })).toBeVisible();
  expect(await stillSameDocument(page)).toBe(true);
};

const traverseOfflineRecipeHistory = async (page: Page) => {
  await page.goBack();
  await expect(page).toHaveURL(/\/en$/u);
  expect(await stillSameDocument(page)).toBe(true);
  await page.goForward();
  await expect(page).toHaveURL(/\/en\/recipes$/u);
  await expect(page.getByRole("heading", { level: 1, name: "Recipes" })).toBeVisible();
  expect(await stillSameDocument(page)).toBe(true);
};

const reconnectAndWaitForRecipeReload = async (page: Page, context: BrowserContext) => {
  const reloaded = page.waitForEvent("load");
  await goOnline(context);
  await reloaded;
  await waitForControl(page);
  expect(await stillSameDocument(page)).toBe(false);
  await expect(page.getByRole("heading", { level: 1, name: "Recipes" })).toBeVisible();
};

test("keeps offline navigation to an unopened category working while an update waits", async ({
  context,
  page,
}) => {
  const oldCache = await cacheEnglishBeforeUpdate(page);
  await holdUpdateWithSettingsDialog(page);
  const { newVersion, restore } = deployNewVersion(oldCache.slice("cache-".length));
  try {
    await installUpdateWithoutReload(page, context, newVersion);
    await openUnvisitedRecipesWhileOffline(context, page);
    await traverseOfflineRecipeHistory(page);
    await reconnectAndWaitForRecipeReload(page, context);
  } finally {
    restore();
  }
});
const openIdleAndBusyTabs = async (page: Page, context: BrowserContext) => {
  await page.clock.install();
  await page.goto("/en");
  await waitForControl(page);
  const busyTab = await context.newPage();
  await busyTab.goto("/en/about");
  await waitForControl(busyTab);
  // Each open page reports its version; the worker keeps that version's cache while one runs it.
  await expect.poll(() => reportedVersions(page).then((versions) => versions.length)).toBe(2);
  return busyTab;
};

const waitForIdleTabUpdate = async ({
  page,
  context,
  newCache,
  busyTab,
  oldCache,
}: {
  busyTab: Page;
  context: BrowserContext;
  newCache: string;
  oldCache: string;
  page: Page;
}) => {
  // No focus or visibility event, and nobody accepts anything: the production poll detects the
  // deploy, the new version installs & takes over, and the idle tab reloads onto it.
  const idleReload = page.waitForEvent("load");
  await page.clock.runFor(600_001);
  await idleReload;
  await waitForTakeover(context, newCache);
  await retryAfterNavigation(() => waitForControl(page));
  // The busy tab still runs the old version, so its cache stays.
  const names = await cacheNames(busyTab);
  expect(names).toEqual(expect.arrayContaining([oldCache, newCache]));
  expect(await cacheHolds(busyTab, newCache, "/en")).toBe(true);
};

const verifyBusyTabDoesNotReload = async (busyTab: Page) => {
  // The busy tab stays put, dialog and all, past several of its safe-moment checks.
  await busyTab.waitForTimeout(2500);
  expect(await stillSameDocument(busyTab)).toBe(true);
  await expect(busyTab.getByRole("dialog")).toBeVisible();
};

const closeBusyDialogAndWaitForReload = async (busyTab: Page) => {
  // Closing the dialog is its safe moment.
  const busyReload = busyTab.waitForEvent("load");
  await busyTab.keyboard.press("Escape");
  await busyReload;
  await retryAfterNavigation(() => waitForControl(busyTab));
  expect(await retryAfterNavigation(() => stillSameDocument(busyTab))).toBe(false);
};

const verifyOldCacheCleanup = async ({
  page,
  oldCache,
  newVersion,
  busyTab,
  newCache,
}: {
  busyTab: Page;
  newCache: string;
  newVersion: string;
  oldCache: string;
  page: Page;
}) => {
  // Once no open page runs the old version, its cache goes.
  expect(await retryAfterNavigation(() => cacheNames(page))).toContain(oldCache);
  await expect
    .poll(() =>
      retryAfterNavigation(() => reportedVersions(page)).then((versions) => versions.length),
    )
    .toBe(2);
  await expect
    .poll(async () => {
      // A reload can replace a client after its report, so repeat both reports until cleanup.
      await retryAfterNavigation(() => reportVersion(page, newVersion));
      await retryAfterNavigation(() => reportVersion(busyTab, newVersion));
      return retryAfterNavigation(() => cacheNames(page));
    })
    .not.toContain(oldCache);
  expect(await retryAfterNavigation(() => cacheNames(page))).toContain(newCache);
};
const deployFromControlledPage = async (page: Page) => {
  const oldCache = versionCacheOf(await cacheNames(page));
  const { newVersion, restore } = deployNewVersion(oldCache.slice("cache-".length));
  return { newCache: `cache-${newVersion}`, newVersion, oldCache, restore };
};

const holdUpdateWithDisclosureInBusyTab = async (busyTab: Page) => {
  // The busy tab has a dialog open, which an update must never interrupt.
  await busyTab.getByRole("button", { name: "AI disclosure" }).click();
  await expect(busyTab.getByRole("dialog")).toBeVisible();
  await markDocument(busyTab);
};

test("activates a new version on its own, reloading idle tabs at once & a busy one when it's free", async ({
  context,
  page,
}) => {
  const busyTab = await openIdleAndBusyTabs(page, context);

  const { newCache, newVersion, oldCache, restore } = await deployFromControlledPage(page);

  try {
    await holdUpdateWithDisclosureInBusyTab(busyTab);
    await waitForIdleTabUpdate({ busyTab, context, newCache, oldCache, page });
    await verifyBusyTabDoesNotReload(busyTab);
    await closeBusyDialogAndWaitForReload(busyTab);
    await verifyOldCacheCleanup({ busyTab, newCache, newVersion, oldCache, page });
  } finally {
    restore();
  }
});

/** A route node chunk in `cacheName` that `page` hasn't loaded yet, as a path. */
const unloadedNodeChunk = async (page: Page, cacheName: string): Promise<string> => {
  const path = await page.evaluate(async (name) => {
    const loaded = new Set(
      performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname),
    );
    const cache = await caches.open(name);
    const requests = await cache.keys();
    const chunks = requests
      .map((request) => new URL(request.url).pathname)
      .filter((pathname) => pathname.includes("/_app/immutable/nodes/"));
    return chunks.find((pathname) => !loaded.has(pathname));
  }, cacheName);
  if (!hasText(path)) {
    throw new Error(`No unloaded route chunk in ${cacheName}`);
  }
  return path;
};
const findOldVersionLazyChunk = async (page: Page) => {
  await page.goto("/en/about");
  await waitForControl(page);
  await expect.poll(() => reportedVersions(page).then((versions) => versions.length)).toBe(1);
  const oldCache = versionCacheOf(await cacheNames(page));
  const chunk = await unloadedNodeChunk(page, oldCache);
  return { chunk, oldCache };
};

const holdUpdateWithDisclosureDialog = async (page: Page) => {
  // Busy, so it stays on the old version after the new one takes over.
  await page.getByRole("button", { name: "AI disclosure" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await markDocument(page);
};

const activateVersionWithOldPageOpen = async (page: Page, newCache: string) => {
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        return registration.active?.state === "activated" && registration.waiting === null;
      }),
    )
    .toBe(true);
  await expect.poll(() => cacheNames(page)).toContain(newCache);
};

const removeNewVersionCopyOfChunk = async ({
  page,
  newCache,
  chunk,
  context,
}: {
  chunk: string;
  context: BrowserContext;
  newCache: string;
  page: Page;
}) => {
  // Make the old version's cache the only copy of the chunk, as after a real deploy: the new
  // build doesn't have it, and the server no longer serves it.
  await page.evaluate(
    async ([name, path]) => {
      const cache = await caches.open(name);
      await cache.delete(path);
    },
    [newCache, chunk],
  );
  await context.route(
    (url) => url.pathname === chunk,
    (route) => route.fulfill({ body: "Not Found", status: 404 }),
  );
};
const verifyLazyChunkLoadsFromOldCache = async (page: Page, chunk: string) => {
  const imported = await page.evaluate(async (path) => {
    try {
      await import(/* @vite-ignore */ path);
      return true;
    } catch {
      return false;
    }
  }, chunk);
  expect(imported).toBe(true);
  expect(await stillSameDocument(page)).toBe(true);
};

test("keeps serving an old page's lazy chunks from its version's cache after the update", async ({
  context,
  page,
}) => {
  const { oldCache, chunk } = await findOldVersionLazyChunk(page);
  await holdUpdateWithDisclosureDialog(page);

  const { newVersion, restore } = deployNewVersion(oldCache.slice("cache-".length));
  const newCache = `cache-${newVersion}`;
  try {
    await activateVersionWithOldPageOpen(page, newCache);
    await removeNewVersionCopyOfChunk({ chunk, context, newCache, page });
    await verifyLazyChunkLoadsFromOldCache(page, chunk);
  } finally {
    restore();
  }
});

const isEnglishHome = (url: URL): boolean => url.pathname === "/en";
const reloadWithoutServiceWorkerControl = async (context: BrowserContext, page: Page) => {
  // Hydration can finish after `load`. Slowing its entry chunk keeps that order on every run, so
  // the wait for hydration below stays necessary.
  const hydrationEntry = /\/_app\/immutable\/entry\/start\./u;
  await context.route(hydrationEntry, async (route) => {
    await delay(500);
    await route.fallback();
  });

  // Model a hard reload that bypassed the worker, while its registration remains active.
  const session = await context.newCDPSession(page);
  await Promise.all([
    page.waitForEvent("load"),
    session.send("Page.reload", { ignoreCache: true }),
  ]);
  await waitForHydration(page);
  await context.unroute(hydrationEntry);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  expect(
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return registration?.active?.state;
    }),
  ).toBe("activated");
  return session;
};

const makeReloadProbeReturnNetworkPage = async (
  page: Page,
  oldCache: string,
  context: BrowserContext,
) => {
  await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    await cache.put(
      "/en",
      new Response("Cached old build", { headers: { "content-type": "text/html" } }),
    );
  }, oldCache);
  await context.route(isEnglishHome, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({
      body: html.replace("</head>", '<meta name="pwa-build-source" content="network"></head>'),
      response,
    });
  });
};
const openAndReadInitialWorkerCache = async (page: Page) => {
  await page.goto("/en");
  await waitForControl(page);
  const oldCache = versionCacheOf(await cacheNames(page));
  return oldCache;
};

const verifyUncontrolledPageReloadsFromNetwork = async (page: Page) => {
  // An idle page reloads on detection, with no prompt to accept.
  const reload = page.waitForEvent("load");
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await reload;
  expect(
    await page.evaluate(() =>
      document.head.querySelector('meta[name="pwa-build-source"]')?.getAttribute("content"),
    ),
  ).toBe("network");
  await expect(page.getByRole("main")).toBeVisible();
};

test("reloads an uncontrolled page from the network even with an old active worker", async ({
  context,
  page,
}) => {
  const oldCache = await openAndReadInitialWorkerCache(page);
  const session = await reloadWithoutServiceWorkerControl(context, page);
  await makeReloadProbeReturnNetworkPage(page, oldCache, context);
  const { restore } = deployNewVersion(oldCache.slice("cache-".length));
  try {
    await verifyUncontrolledPageReloadsFromNetwork(page);
  } finally {
    restore();
    await session.detach();
  }
});

const cacheHolds = (page: Page, cacheName: string, path: string): Promise<boolean> =>
  page.evaluate(
    async ([name, key]) => {
      const cache = await caches.open(name);
      return (await cache.match(key)) !== undefined;
    },
    [cacheName, path],
  );

/**
 * Waits for the new version to be the active one: the newest worker itself has activated, with no
 * other installing. Its cache exists from the start of its install, so that alone proves nothing;
 * going offline mid-install would fail it and leave the old version active. A worker restarting
 * mid-check just reads again.
 */
const waitForTakeover = async (context: BrowserContext, newCache: string): Promise<void> => {
  await expect
    .poll(async () => {
      try {
        return await context
          .serviceWorkers()
          .at(-1)
          ?.evaluate(async (name) => {
            const { registration, serviceWorker } = globalThis as unknown as {
              registration: ServiceWorkerRegistration;
              serviceWorker: ServiceWorker;
            };
            const names = await caches.keys();
            return (
              serviceWorker.state === "activated" &&
              registration.active === serviceWorker &&
              registration.installing === null &&
              registration.waiting === null &&
              names.includes(name)
            );
          }, newCache);
      } catch {
        return false;
      }
    })
    .toBe(true);
};

const lastLocale = (page: Page): Promise<unknown> =>
  page.evaluate(async () => {
    const record = await caches.match("/__last-locale");
    return record?.json() as Promise<unknown>;
  });

// The request is timed for the instant Chromium stops the old worker, which restarts it to answer.
// The window is narrow, so a late request misses it and the takeover simply proceeds; nothing asserts
// the restart. An undebugged browser waits about 30 s here, and `stopRestartedWorkers` stands in for
// that.
const fetchWhileInstalledWorkerTakesOver = async (
  page: Page,
  context: BrowserContext,
  newVersion: string,
) => {
  const reloaded = page.waitForEvent("load");
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed") {
          void fetch("/robots.txt?mid-takeover");
        }
      });
    });
    globalThis.dispatchEvent(new Event("focus"));
  });
  await waitForTakeover(context, `cache-${newVersion}`);
  await reloaded;
  await waitForControl(page);
};

/** With `relaunch`, the page returned is one opened after the first closed. */
const openControlledClient = async (
  firstPage: Page,
  context: BrowserContext,
  relaunch: boolean,
): Promise<Page> => {
  let page = firstPage;
  await page.goto("/en");
  await waitForControl(page);
  if (relaunch) {
    await page.close();
    page = await context.newPage();
    await page.goto("/en");
    await waitForControl(page);
  }
  return page;
};

for (const relaunch of [false, true]) {
  test(`takes over after a page request restarts the old worker mid-takeover${relaunch ? ", after a relaunch" : ""}`, async ({
    context,
    page: firstPage,
  }) => {
    const page = await openControlledClient(firstPage, context, relaunch);
    const oldCache = versionCacheOf(await cacheNames(page));
    const { newVersion, restore } = deployNewVersion(oldCache.slice("cache-".length));

    try {
      await fetchWhileInstalledWorkerTakesOver(page, context, newVersion);
    } finally {
      restore();
    }
  });
}

const cacheInitialEnglishLocale = async (page: Page) => {
  await page.goto("/");
  await waitForControl(page);
  await expect.poll(() => lastLocale(page)).toBe("en");
};

const startUpdateAndWaitForLocaleRead = async (page: Page, localeRead: Promise<boolean>) => {
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await localeRead;
};

const switchToJapaneseWhileInstalling = async (page: Page, oldCache: string) => {
  await page.getByRole("button", { name: "Quick settings" }).click();
  await page.getByRole("button", { name: "Choose language" }).click();
  await page.getByRole("button", { name: /^日本語/u }).click();
  await expect(page).toHaveURL(/\/ja$/u);
  await expect.poll(() => lastLocale(page)).toBe("ja");
  // Let the active version finish caching Japanese's pages first. Chromium stops it for the
  // takeover once idle, and a request restarting it then holds the takeover off: under
  // Playwright, the restarted worker never reads as idle.
  const japanesePages = PRERENDERED_ROUTES.map((route) => `/ja${route}`);
  await expect
    .poll(async () => {
      const cached = await Promise.all(
        japanesePages.map(async (path) => cacheHolds(page, oldCache, path)),
      );
      return cached.every(Boolean);
    })
    .toBe(true);
};

const finishUpdateWithJapaneseCached = async ({
  page,
  releaseHome,
  context,
  newCache,
}: {
  context: BrowserContext;
  newCache: string;
  page: Page;
  releaseHome: (value: boolean | PromiseLike<boolean>) => void;
}) => {
  // The idle page reloads onto the new version once it takes over.
  const reloaded = page.waitForEvent("load");
  releaseHome(true);
  await waitForTakeover(context, newCache);
  await reloaded;
  await waitForControl(page);
  await context.unroute(isEnglishHome);
  // The switch reached the installing version itself, not only the active one. Waited for before
  // going offline: the new version's own fetch may still be in flight.
  await expect.poll(() => cacheHolds(page, newCache, "/ja")).toBe(true);
};

const relaunchJapaneseOffline = async (context: BrowserContext, page: Page) => {
  // Force-quit and go offline: the next launch can't fetch what it's missing.
  await goOffline(context);
  await page.close();
  const relaunched = await context.newPage();
  await relaunched.goto("/");
  await expect(relaunched).toHaveURL(/\/ja$/u);
  await expect(relaunched.getByRole("main")).toBeVisible();
  await waitForHydration(relaunched);
  // The Japanese CSS includes M PLUS 1p's Greek subset for shared characters such as spaces.
  // Let the offline font requests fail before the network fixture checks for unhandled requests.
  await relaunched.evaluate(async () => {
    await document.fonts.ready;
  });
};
const holdInstalledVersionHomeRequest = async (context: BrowserContext) => {
  // The new version precaches the English home page right after reading the offline locales. Hold
  // that fetch until the switch below has happened.
  const { promise: homeHeld, resolve: releaseHome } = Promise.withResolvers<boolean>();
  const { promise: localeRead, resolve: homeRequested } = Promise.withResolvers<boolean>();
  await context.route(isEnglishHome, async (route) => {
    homeRequested(true);
    await homeHeld;
    await route.continue();
  });
  return { localeRead, releaseHome };
};

// A new version reads the last-used locale partway through its install. A language switch after
// that read, but before the install finishes, must still reach it: the next launch may be offline
// (#18).
test("relaunches offline in a language chosen while a new version was installing", async ({
  context,
  page,
}) => {
  await cacheInitialEnglishLocale(page);

  const { newCache, oldCache, restore } = await deployFromControlledPage(page);
  const { releaseHome, localeRead } = await holdInstalledVersionHomeRequest(context);

  try {
    await startUpdateAndWaitForLocaleRead(page, localeRead);
    await switchToJapaneseWhileInstalling(page, oldCache);
    await finishUpdateWithJapaneseCached({ context, newCache, page, releaseHome });
    await relaunchJapaneseOffline(context, page);
  } finally {
    restore();
  }
});
const cacheEnglishAndMarkDocument = async (page: Page) => {
  await page.goto("/");
  await waitForControl(page);
  await expect.poll(() => lastLocale(page)).toBe("en");
  const oldCache = versionCacheOf(await cacheNames(page));
  await expect.poll(() => cacheHolds(page, oldCache, "/en")).toBe(true);
  await markDocument(page);
  return oldCache;
};

const verifyFailedUpdateProbeKeepsPage = async (
  page: Page,
  context: BrowserContext,
  newCache: string,
) => {
  // Before reloading onto the new version, the idle page probes its own URL.
  const probed = page.waitForResponse(
    (response) =>
      isEnglishHome(new URL(response.url())) && response.request().resourceType() === "fetch",
  );
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await waitForTakeover(context, newCache);
  // It answers 503, so the page stays: an unprompted reload never swaps a working page for an
  // error.
  const probe = await probed;
  expect(probe.status()).toBe(503);
  expect(await stillSameDocument(page)).toBe(true);
  expect(await cacheHolds(page, newCache, "/en")).toBe(false);
};

const relaunchEnglishFromOldCache = async (
  context: BrowserContext,
  page: Page,
  oldCache: string,
) => {
  await goOffline(context);
  await page.close();
  const relaunched = await context.newPage();
  await relaunched.goto("/");
  await expect(relaunched).toHaveURL(/\/en$/u);
  await expect(relaunched.getByRole("main")).toBeVisible();
  await expect(relaunched.getByRole("heading", { name: /offline/iu })).toBeHidden();
  expect(await cacheNames(relaunched)).toContain(oldCache);
  return relaunched;
};

const updateEnglishCacheAfterReconnecting = async ({
  context,
  relaunched,
  newCache,
  newVersion,
  oldCache,
}: {
  context: BrowserContext;
  newCache: string;
  newVersion: string;
  oldCache: string;
  relaunched: Page;
}) => {
  // Back online, the next load's message caches the home page in the new version, and the old
  // version's cache goes once no page runs that version.
  await context.unroute(isEnglishHome);
  await goOnline(context);
  await relaunched.reload();
  await waitForControl(relaunched);
  await expect.poll(() => cacheHolds(relaunched, newCache, "/en")).toBe(true);
  await expect.poll(() => reportedVersions(relaunched).then((versions) => versions.length)).toBe(1);
  await reportVersion(relaunched, newVersion);
  await expect.poll(() => cacheNames(relaunched)).not.toContain(oldCache);
};

// The new version's own fetch of the last-used home page can fail (a dropped connection or a 5xx
// mid-deploy) without failing its install. Activating must not then delete the old version's cache,
// which holds the only copy of that page.
test("relaunches offline after a new version failed to fetch the last-used home page", async ({
  context,
  page,
}) => {
  const oldCache = await cacheEnglishAndMarkDocument(page);

  const { newVersion, restore } = deployNewVersion(oldCache.slice("cache-".length));
  const newCache = `cache-${newVersion}`;
  await context.route(isEnglishHome, (route) =>
    route.fulfill({ body: "Unavailable", status: 503 }),
  );

  try {
    await verifyFailedUpdateProbeKeepsPage(page, context, newCache);
    const relaunched = await relaunchEnglishFromOldCache(context, page, oldCache);
    await updateEnglishCacheAfterReconnecting({
      context,
      newCache,
      newVersion,
      oldCache,
      relaunched,
    });
  } finally {
    restore();
  }
});
const cacheJapaneseAndFrench = async (page: Page) => {
  await page.goto("/ja");
  await waitForControl(page);
  await expect.poll(() => lastLocale(page)).toBe("ja");
  await page.goto("/fr");
  await waitForControl(page);
  await expect.poll(() => lastLocale(page)).toBe("fr");
};

const verifyUpdatePrecachedOfflineLocales = async (
  page: Page,
  context: BrowserContext,
  newCache: string,
) => {
  // The idle page reloads onto the new version once it takes over, destroying any read in flight.
  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await waitForTakeover(context, newCache);
  await reloaded;
  for (const path of ["/", "/en", "/fr", "/fr/museum", "/ja", "/ja/museum", "/ja/everything"]) {
    // One assertion per page, for its message.
    expect(await cacheHolds(page, newCache, path), path).toBe(true);
  }
  expect(await cacheHolds(page, newCache, "/ko")).toBe(false);
  expect(await cacheHolds(page, newCache, "/ko/museum")).toBe(false);
};

const relaunchFrenchOffline = async (context: BrowserContext, page: Page) => {
  await goOffline(context);
  await page.close();
  const relaunched = await context.newPage();
  await relaunched.goto("/");
  await expect(relaunched).toHaveURL(/\/fr$/u);
  await expect(relaunched.getByRole("main")).toBeVisible();
};

// The reloaded page asks for its own locale & English, so their pages may come from its message.
// Japanese, used earlier, is an offline locale no page asks for, so its pages prove the install's
// precache (#110, #204).
test("precaches `/` & each offline locale's pages when a new version installs", async ({
  context,
  page,
}) => {
  await cacheJapaneseAndFrench(page);

  const oldCache = versionCacheOf(await cacheNames(page));
  const { newVersion, restore } = deployNewVersion(oldCache.slice("cache-".length));
  const newCache = `cache-${newVersion}`;

  try {
    await verifyUpdatePrecachedOfflineLocales(page, context, newCache);
    await relaunchFrenchOffline(context, page);
  } finally {
    restore();
  }
});
