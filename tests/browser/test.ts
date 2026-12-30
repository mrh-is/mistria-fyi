import { existsSync, readFileSync, readdirSync } from "node:fs";

import type { BrowserContext, Request, Route } from "@playwright/test";
import { test as base, expect } from "@playwright/test";

import { SATOSHI_PATH, SATOSHI_URL } from "../../scripts/playwright-satoshi.js";
import { PRODUCTION_ASSET_ORIGIN } from "../../src/lib/asset-origin.js";
import dimensions from "./fixtures/sprite-dimensions.json" with { type: "json" };

const spriteDimensions: Readonly<Record<string, null | string>> = dimensions;
const offlineContexts = new WeakSet<BrowserContext>();
const sprites = new Map<string, Buffer>();
const fontDirectory = new URL("../../src/lib/fonts/", import.meta.url);
/** Present in CI (`scripts/playwright-satoshi.ts`) & optional locally; never committed. */
const satoshi = existsSync(SATOSHI_PATH) ? readFileSync(SATOSHI_PATH) : undefined;
const fallbackFonts = new Set([
  SATOSHI_URL,
  ...readdirSync(fontDirectory)
    .filter((name) => name.endsWith(".css"))
    .flatMap((name) =>
      [
        ...readFileSync(new URL(name, fontDirectory), "utf8").matchAll(
          /url\((?<url>https:[^)]+)\)/gu,
        ),
      ].map(([, url]) => url),
    )
    .filter((url) => new URL(url).origin === PRODUCTION_ASSET_ORIGIN),
]);
const turnstileUrl = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
for (const size of new Set(Object.values(spriteDimensions))) {
  if (size !== null) {
    sprites.set(size, readFileSync(new URL(`fixtures/${size}.webp`, import.meta.url)));
  }
}

/** The fixture size for a sprite URL; `null` is a sprite the game lacks. */
const spriteFixtureSize = (url: URL): null | string | undefined => {
  if (url.origin !== PRODUCTION_ASSET_ORIGIN) {
    return undefined;
  }
  // `<kind>/<id>`, where an ID may nest (`animal-variants/alpaca/gold`).
  const key = /^\/sprites\/(?<key>[a-z-]+\/.+)\.webp$/u.exec(url.pathname);
  return key ? spriteDimensions[key[1]] : undefined;
};

const serveFixtureSprite = async (route: Route, url: URL): Promise<boolean> => {
  const size = spriteFixtureSize(url);
  if (size !== undefined) {
    await route.fulfill({
      body: size === null ? "" : sprites.get(size),
      contentType: "image/webp",
      headers: { "access-control-allow-origin": "*" },
      status: size === null ? 404 : 200,
    });
    return true;
  }
  return false;
};

const serveFixtureFont = async (route: Route, url: URL): Promise<boolean> => {
  if (url.href === SATOSHI_URL && satoshi !== undefined) {
    await route.fulfill({
      body: satoshi,
      contentType: "font/woff2",
      headers: { "access-control-allow-origin": "*" },
    });
    return true;
  }
  // Without a local Satoshi, and for the large locale fonts, exercise system-font fallback.
  if (fallbackFonts.has(url.href)) {
    await route.abort();
    return true;
  }
  return false;
};

const serveTurnstileFixture = async (
  route: Route,
  url: URL,
  allowTurnstile: boolean,
): Promise<boolean> => {
  if (allowTurnstile && url.href === turnstileUrl) {
    await route.fulfill({
      body: readFileSync(new URL("fixtures/turnstile.js", import.meta.url)),
      contentType: "text/javascript",
    });
    return true;
  }
  return false;
};

const serveExternalFixture = async (
  route: Route,
  url: URL,
  allowTurnstile: boolean,
): Promise<boolean> => {
  if (
    url.origin === PRODUCTION_ASSET_ORIGIN &&
    ((await serveFixtureSprite(route, url)) || (await serveFixtureFont(route, url)))
  ) {
    return true;
  }
  return serveTurnstileFixture(route, url, allowTurnstile);
};

const setNetworkIsolationOffline = (context: BrowserContext, offline: boolean): void => {
  if (offline) {
    offlineContexts.add(context);
  } else {
    offlineContexts.delete(context);
  }
};

/** Installs before any page opens, including pages created by the service-worker tests. */
const isolateNetwork = async (
  context: BrowserContext,
  baseURL: string,
  allowTurnstile = true,
): Promise<() => string[]> => {
  const { origin } = new URL(baseURL);
  const external = new Map<Request, string>();
  const sockets = new Set<string>();
  const observe = (request: Request): void => {
    const url = new URL(request.url());
    if (["http:", "https:"].includes(url.protocol) && url.origin !== origin) {
      external.set(request, request.url());
    }
  };
  context.on("request", observe);
  // Cached frame requests never reach routing; the worker's actual fetch does, and remains
  // subject to the same guard. Context routing also covers popups and additional tabs.
  context.on("response", (response) => {
    if (response.fromServiceWorker()) {
      external.delete(response.request());
    }
  });
  // A fallback font is aborted on purpose. A controlled page's request for one fails without ever
  // reaching routing, once the worker's own fetch is aborted (or never sent, offline).
  context.on("requestfailed", (request) => {
    const url = request.url();
    // Offline tests deliberately abort worker fetches. A controlled frame then sees the worker's
    // error instead of the local fixture. Unknown sprite paths still fail the network guard.
    if (
      fallbackFonts.has(url) ||
      (offlineContexts.has(context) && spriteFixtureSize(new URL(url)) !== undefined)
    ) {
      external.delete(request);
    }
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) {
      await route.continue();
      return;
    }
    if (await serveExternalFixture(route, url, allowTurnstile)) {
      external.delete(request);
      return;
    }
    await route.abort();
  });
  await context.routeWebSocket(/.*/u, async (socket) => {
    sockets.add(socket.url());
    await socket.close();
  });
  return () => [...external.values(), ...sockets];
};

const test = base.extend<{ allowTurnstile: boolean; networkIsolation: undefined }>({
  allowTurnstile: [true, { option: true }],
  networkIsolation: [
    async ({ allowTurnstile, baseURL, context }, use) => {
      if (baseURL === undefined) {
        throw new Error("Browser tests require a local baseURL");
      }
      const unexpectedRequests = await isolateNetwork(context, baseURL, allowTurnstile);
      await use(undefined);
      // A page can finish its last assertion while its intercepted sprite requests are still
      // arriving at the route handler. Unknown destinations remain in the list and still fail.
      await expect
        .poll(unexpectedRequests, { message: "Unexpected internet requests; add a local fixture" })
        .toEqual([]);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
export { isolateNetwork, setNetworkIsolationOffline, test };
