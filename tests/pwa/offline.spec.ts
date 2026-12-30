import type { BrowserContext, Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import { goOffline, waitForControl } from "./service-worker.js";

test("registers, activates, and precaches static & build assets", async ({ page }) => {
  await page.goto("/");

  const serviceWorker = await page.evaluate(async () => {
    const workerContainer = navigator.serviceWorker;
    const registration = await workerContainer.ready;
    const waitForController = async (): Promise<void> => {
      const { promise, resolve } = Promise.withResolvers<void>();
      workerContainer.addEventListener(
        "controllerchange",
        () => {
          resolve();
        },
        {
          once: true,
        },
      );
      await promise;
    };
    if (!workerContainer.controller) {
      await waitForController();
    }
    const activeWorker = registration.active;
    if (activeWorker && activeWorker.state !== "activated") {
      const waitForActivation = async (): Promise<void> => {
        const { promise, resolve } = Promise.withResolvers<void>();
        const handleStateChange = () => {
          if (activeWorker.state === "activated") {
            activeWorker.removeEventListener("statechange", handleStateChange);
            resolve();
          }
        };
        activeWorker.addEventListener("statechange", handleStateChange);
        handleStateChange();
        await promise;
      };
      await waitForActivation();
    }
    return {
      activeState: registration.active?.state,
      controlled: navigator.serviceWorker.controller !== null,
      scriptPath: new URL(registration.active?.scriptURL ?? location.href).pathname,
    };
  });

  expect(serviceWorker).toEqual({
    activeState: "activated",
    controlled: true,
    scriptPath: "/service-worker.js",
  });

  const cachedPaths = await page.evaluate(async () => {
    const cacheKeys = await caches.keys();
    const requests = await Promise.all(
      cacheKeys.map(async (cacheName) => {
        const cache = await caches.open(cacheName);
        return cache.keys();
      }),
    );
    return requests.flat().map((request) => new URL(request.url).pathname);
  });
  expect(cachedPaths).toContain("/favicon.png");
  expect(cachedPaths.some((path) => path.startsWith("/_app/immutable/"))).toBe(true);
});
const cacheAnimalRoute = async (page: Page) => {
  await page.goto("/");
  await page.evaluate(async () => navigator.serviceWorker.ready);
  await page.goto("/animals");
  await expect(page.getByRole("main")).toBeVisible();

  // There's no unprefixed default locale, so /animals redirects to /en/animals — that's the
  // URL the service worker actually caches the navigation under.
  const cachedRoutePath = new URL(page.url()).pathname;
  await expect
    .poll(() =>
      page.evaluate(
        async (routePath) => ({
          asset: (await caches.match("/favicon.png")) !== undefined,
          route: (await caches.match(routePath)) !== undefined,
        }),
        cachedRoutePath,
      ),
    )
    .toEqual({ asset: true, route: true });
};

const verifyCachedAnimalPageAndIcon = async (context: BrowserContext, page: Page) => {
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveURL(/\/animals$/u);
  await expect(page.getByRole("main")).toBeVisible();
  const faviconOk = await page.evaluate(async () => {
    const response = await fetch("/favicon.png");
    return response.ok;
  });
  expect(faviconOk).toBe(true);
};

const openOfflineFallbackAndFindRetry = async (page: Page) => {
  await page.goto("/pwa-uncached-offline-probe");
  await expect(page.getByRole("heading", { name: /offline/iu })).toBeVisible();

  // The site CSP blocks inline handlers, so retrying must work without script.
  const retry = page.getByRole("link", { name: "Try again" });
  await expect(retry).toHaveAttribute("href", "");
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("*")].some((element) =>
        element.getAttributeNames().some((name) => name.startsWith("on")),
      ),
    ),
  ).toBe(false);
  return retry;
};

test("serves cached routes and assets offline, then falls back for an uncached navigation", async ({
  context,
  page,
}) => {
  await cacheAnimalRoute(page);
  await verifyCachedAnimalPageAndIcon(context, page);
  const retry = await openOfflineFallbackAndFindRetry(page);

  await context.setOffline(false);
  await retry.click();
  await expect(page.getByRole("heading", { name: /offline/iu })).toBeHidden();
});

test("styles the offline page with the app's fonts & the player's saved theme", async ({
  context,
  page,
}) => {
  // A dark choice on a light system: the page must follow the choice, as the app does.
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await waitForControl(page);
  await page.evaluate(() => {
    localStorage.setItem("mistria-fyi:theme", "dark");
  });

  await goOffline(context);
  await page.goto("/pwa-uncached-offline-probe");
  await expect(page.getByRole("heading", { name: /offline/iu })).toBeVisible();

  const style = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    return {
      background: body.backgroundColor,
      dark: document.documentElement.classList.contains("dark"),
      font: body.fontFamily,
      themeColor: document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content,
    };
  });
  expect(style).toEqual({
    background: "rgb(34, 34, 38)",
    dark: true,
    font: expect.stringMatching(/^"?Petrona"?,/u) as unknown,
    themeColor: "#222226",
  });
  // Petrona is a precached static font, so it renders offline on first sight.
  await expect.poll(() => page.evaluate(() => document.fonts.check('16px "Petrona"'))).toBe(true);
});

const isCached = (page: Page, path: string): Promise<boolean> =>
  page.evaluate(async (key) => (await caches.match(key)) !== undefined, path);
const openMuseumFromHome = async (page: Page) => {
  await page
    .getByRole("link", { name: /^Museum/u })
    .first()
    .click();
  await expect(page).toHaveURL(/\/en\/museum$/u);
};

const returnHomeWhileOffline = async (page: Page) => {
  // Back to the entry the first document's client-side navigation left behind.
  await page.goBack();
  await expect(page).toHaveURL(/\/en$/u);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { name: /offline/iu })).toBeHidden();
};
const verifyQueryRouteRemainsAvailableOffline = async (page: Page) => {
  // The welcome card links the data page with a query, which a reload keeps.
  await page.goto("/en/data?section=import");
  await expect(page).toHaveURL(/\/en\/data\?section=import$/u);
  await expect(page.getByRole("heading", { level: 1, name: "Data management" })).toBeVisible();
};

// Browsing is client-side, so no page reached by tapping loads through the worker. It caches every
// page of the player's languages instead, so an offline reload finds each one (#204).
test("reloads a page reached only by tapping while offline, then goes back", async ({
  context,
  page,
}) => {
  await page.goto("/en");
  await waitForControl(page);
  await expect.poll(() => isCached(page, "/en/museum")).toBe(true);
  await openMuseumFromHome(page);

  await goOffline(context);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Museum" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /offline/iu })).toBeHidden();
  await returnHomeWhileOffline(page);
  await verifyQueryRouteRemainsAvailableOffline(page);
});

test("speaks the uncached URL's locale on the offline page", async ({ context, page }) => {
  await page.goto("/");
  await waitForControl(page);

  await goOffline(context);
  await page.goto("/ja/pwa-uncached-offline-probe");
  await expect(page.getByRole("heading", { name: "オフラインです" })).toBeVisible();
  await expect(page.getByRole("link", { name: "もう一度試す" })).toHaveAttribute("href", "");

  const documentState = await page.evaluate(() => ({
    dir: document.documentElement.dir,
    font: getComputedStyle(document.body).fontFamily,
    fontStylesheet: document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.href,
    lang: document.documentElement.lang,
    title: document.title,
  }));
  expect(documentState).toEqual({
    dir: "ltr",
    // `app.css`'s `html:lang(ja)` stack: Petrona for Latin, then the Japanese face.
    font: expect.stringMatching(/^"?Petrona"?, "?BIZ UDPMincho"?,/u) as unknown,
    // Its faces, which apply once the stylesheet is cached from an online visit in Japanese.
    fontStylesheet: expect.stringMatching(/\/locale-fonts-ja\.[^/.]+\.css$/u) as unknown,
    lang: "ja",
    title: "Mistria Field Guide · オフライン",
  });
});

const startUrl = async (page: Page): Promise<string> => {
  const response = await page.request.get("/manifest.json");
  const manifest = (await response.json()) as { start_url: string };
  return manifest.start_url;
};

/** Whether `path` is cached and the worker has recorded `locale` as the last one used. */
const readyOffline = (page: Page, path: string, locale: string): Promise<boolean> =>
  page.evaluate(
    async ([home, expected]) => {
      const record = await caches.match("/__last-locale");
      const stored: unknown = await record?.json();
      const cached = await caches.match(home);
      return cached !== undefined && stored === expected;
    },
    [path, locale],
  );

const launchOffline = async (context: BrowserContext, page: Page, url: string): Promise<void> => {
  await goOffline(context);
  await page.goto(url);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { name: /offline/iu })).toBeHidden();
};

test.describe("offline launch from start_url", () => {
  // The installed app's first online launch loads its page before the worker exists, and browsing
  // after that is client-side, so no page load ever passes through the worker (#728).
  test("opens the home page after one online launch and client-side browsing", async ({
    context,
    page,
  }) => {
    const url = await startUrl(page);
    expect(url).toBe("/");
    await page.goto(url);
    await waitForControl(page);
    await page
      .getByRole("link", { name: /^Animals/u })
      .first()
      .click();
    await expect(page).toHaveURL(/\/en\/animals$/u);
    await expect.poll(() => readyOffline(page, "/en", "en")).toBe(true);

    await launchOffline(context, page, url);
    await expect(page).toHaveURL(/\/en$/u);
  });

  test("opens the language last chosen in the picker", async ({ context, page }) => {
    const url = await startUrl(page);
    await page.goto(url);
    await waitForControl(page);
    await page.getByRole("button", { name: "Quick settings" }).click();
    await page.getByRole("button", { name: "Choose language" }).click();
    await page.getByRole("button", { name: /^Français/u }).click();
    await expect(page).toHaveURL(/\/fr$/u);
    await expect.poll(() => readyOffline(page, "/fr", "fr")).toBe(true);

    await launchOffline(context, page, url);
    await expect(page).toHaveURL(/\/fr$/u);
  });
});

test.describe("without service workers", () => {
  test.use({ serviceWorkers: "block" });

  test("keeps the online application usable", async ({ page }) => {
    await page.goto("/animals");

    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const registrationCount = await page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      return registrations.length;
    });
    expect(registrationCount).toBe(0);
  });
});
