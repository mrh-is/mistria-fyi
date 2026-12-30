import { setTimeout as delay } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import type { LocaleCode } from "#lib/types/locale.js";

import {
  fetchStrategy,
  isEligibleForRuntimeCaching,
  localeFontStylesheetAsset,
} from "./service-worker-cache.js";
import {
  isExternalFontAsset,
  isExternalSpriteAsset,
  isLazyAsset,
} from "./service-worker-cache/asset-kinds.js";
import {
  CACHE_LOCALES_MESSAGE,
  cacheLocaleChunks,
  lastLocaleStore,
  parseCacheLocalesMessage,
  parseCurrentLocale,
  readOfflineLocales,
  rememberOfflineLocales,
} from "./service-worker-cache/locales.js";
import { cacheLocaleHome, offlinePagePaths, precachePages } from "./service-worker-cache/pages.js";
import {
  cacheRuntimeResponse,
  fetchRuntimeRequest,
  offlinePageLocale,
} from "./service-worker-cache/runtime.js";
import {
  MAX_SPRITE_ENTRIES,
  SPRITE_CACHED_AT_HEADER,
  cacheSpriteResponse,
  fetchSpriteRequest,
} from "./service-worker-cache/sprites.js";
import {
  SKIP_WAITING_MESSAGE,
  isSkipWaitingRequest,
  mayDeleteRetainedCaches,
  obsoleteCaches,
  readRetainedCaches,
  rememberRetainedCaches,
} from "./service-worker-cache/versions.js";

const ORIGIN = "https://mistria.fyi";

class MemoryCache {
  readonly added: string[] = [];
  readonly entries = new Map<string, Response>();
  private readonly failing: ReadonlySet<string>;

  /** `add` rejects for the `failing` paths, as a dropped connection does. */
  constructor(failing: ReadonlySet<string> = new Set()) {
    this.failing = failing;
  }

  add(request: RequestInfo | URL): Promise<void> {
    const url = requestUrl(request);
    const { pathname } = new URL(url);
    this.added.push(pathname);
    if (this.failing.has(pathname)) {
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    this.entries.set(url, new Response("chunk"));
    return Promise.resolve();
  }

  delete(request: RequestInfo | URL): Promise<boolean> {
    return Promise.resolve(this.entries.delete(requestUrl(request)));
  }

  keys(): Promise<Request[]> {
    return Promise.resolve([...this.entries.keys()].map((url) => new Request(url)));
  }

  match(request: RequestInfo | URL): Promise<Response | undefined> {
    return Promise.resolve(this.entries.get(requestUrl(request))?.clone());
  }

  put(request: RequestInfo | URL, response: Response): Promise<void> {
    const url = requestUrl(request);
    this.entries.delete(url);
    this.entries.set(url, response.clone());
    return Promise.resolve();
  }
}

/** Runtime dependencies whose deferred cache writes a test can await with `settled()`. */
const dependencies = (cache: MemoryCache, fetcher: (request: Request) => Promise<Response>) => {
  const pending: Promise<unknown>[] = [];
  const lastMemoryCache = new MemoryCache();
  return {
    assetPaths: new Set(["/favicon.png"]),
    cache,
    fetcher,
    lastLocale: lastLocaleStore(() => Promise.resolve(lastMemoryCache)),
    lastMemoryCache,
    matchCache: (request: RequestInfo | URL) => cache.match(request),
    offlinePage: vi.fn<(_locale: LocaleCode) => Response>(
      (_locale) => new Response("offline page"),
    ),
    pagePaths: new Set(["/", "/en", "/en/data"]),
    settled: () => Promise.all(pending),
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
  };
};

const navigation = (path: string): Request => {
  const request = new Request(`${ORIGIN}${path}`);
  Object.defineProperty(request, "mode", { value: "navigate" });
  return request;
};

/** A response that followed a redirect to `location` (a path or URL), as `fetch` reports it. */
const redirectedResponse = (body: string, location: string): Response => {
  const response = new Response(body, { status: 200 });
  Object.defineProperty(response, "redirected", { value: true });
  Object.defineProperty(response, "url", { value: new URL(location, ORIGIN).href });
  return response;
};

/** Fails `/ja` as a dropped connection & redirects `/fr`; answers every other page. */
const unreliableFetcher = (request: Request): Promise<Response> => {
  const { pathname } = new URL(request.url);
  if (pathname === "/ja") {
    return Promise.reject(new TypeError("offline"));
  }
  if (pathname === "/fr") {
    return Promise.resolve(redirectedResponse("moved", "/en"));
  }
  return Promise.resolve(new Response(`page ${pathname}`));
};

const requestUrl = (request: RequestInfo | URL): string => {
  if (request instanceof Request) {
    return request.url;
  }
  return new URL(request.toString(), ORIGIN).href;
};

/** Sprite dependencies whose deferred cache writes a test can await with `settled()`. */
const spriteDependencies = (
  cache: MemoryCache,
  fetcher: (request: Request) => Promise<Response>,
) => {
  const pending: Promise<unknown>[] = [];
  return {
    cache,
    fetcher,
    settled: () => Promise.all(pending),
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
  };
};

/** The body text of a cached request, or `undefined` when nothing is cached for it. */
const cachedText = async (cache: MemoryCache, request: Request): Promise<string | undefined> => {
  const response = await cache.match(request);
  return response?.text();
};

const spriteUrl = (name: string, generation: null | number = 1): string => {
  const url = `https://assets.mistria.fyi/sprites/items/${name}.webp`;
  return generation === null ? url : `${url}?g=${String(generation)}`;
};

const respondWith = (response: Response) =>
  vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(response);

const failWith = (message: string) =>
  vi.fn<() => Promise<never>>().mockRejectedValue(new Error(message));

describe("service-worker runtime cache eligibility", () => {
  it("accepts same-origin non-API requests and approved external assets", () => {
    expect(isEligibleForRuntimeCaching(new URL("/animals", ORIGIN), ORIGIN)).toBe(true);
    expect(isEligibleForRuntimeCaching(new URL("/apikeys", ORIGIN), ORIGIN)).toBe(true);
    expect(isEligibleForRuntimeCaching(new URL("/api/feedback", ORIGIN), ORIGIN)).toBe(false);
    expect(isEligibleForRuntimeCaching(new URL("https://cdn.example.com/app.js"), ORIGIN)).toBe(
      false,
    );
    expect(
      isEligibleForRuntimeCaching(
        new URL("https://assets.mistria.fyi/fonts/satoshi-regular.woff2"),
        ORIGIN,
      ),
    ).toBe(true);
  });
});

describe("service-worker fetch strategy", () => {
  const assetPaths = new Set(["/_app/immutable/entry/start.js"]);
  const strategyFor = (url: string, method = "GET") =>
    fetchStrategy({ method, url }, assetPaths, { origin: ORIGIN });

  it("routes cached requests to their cache", () => {
    expect(strategyFor(`${ORIGIN}/_app/immutable/entry/start.js`)).toBe("asset");
    expect(strategyFor("https://assets.mistria.fyi/sprites/items/apple.webp")).toBe("sprite");
    expect(strategyFor(`${ORIGIN}/en/villagers`)).toBe("runtime");
  });

  // After an update takes over, a page still on the old version imports the old build's chunks,
  // which the server no longer has. Only the old version's cache does (#111).
  it("answers another version's build assets from the caches", () => {
    expect(strategyFor(`${ORIGIN}/_app/immutable/chunks/older.Ab12.js`)).toBe("asset");
    expect(
      strategyFor("https://elsewhere.test/_app/immutable/chunks/older.Ab12.js"),
    ).toBeUndefined();
    expect(
      fetchStrategy(
        { method: "GET", url: `${ORIGIN}/guide/_app/immutable/chunks/older.js` },
        assetPaths,
        {
          immutablePrefix: "/guide/_app/immutable/",
          origin: ORIGIN,
          versionPath: "/guide/_app/version.json",
        },
      ),
    ).toBe("asset");
  });

  it("runtime-caches fonts", () => {
    expect(strategyFor("https://assets.mistria.fyi/fonts/satoshi-regular.woff2")).toBe("runtime");
  });

  it("leaves requests it doesn't cache to the browser", () => {
    expect(strategyFor(`${ORIGIN}/_app/version.json`)).toBeUndefined();
    expect(strategyFor("https://static.cloudflareinsights.com/beacon.min.js")).toBeUndefined();
    expect(strategyFor("https://api.cardpointers.com/v1/offers")).toBeUndefined();
    expect(strategyFor(`${ORIGIN}/api/feedback`)).toBeUndefined();
    expect(strategyFor(`${ORIGIN}/en/villagers`, "POST")).toBeUndefined();
  });

  it("bypasses version metadata under the registration scope, even if listed as an asset", () => {
    const versionPath = "/guide/_app/version.json";

    expect(
      fetchStrategy({ method: "GET", url: `${ORIGIN}${versionPath}?v=1` }, new Set([versionPath]), {
        origin: ORIGIN,
        versionPath,
      }),
    ).toBeUndefined();
    expect(strategyFor(`${ORIGIN}/_app/version.json.backup`)).toBe("runtime");
  });
});

describe("service-worker runtime request path: network responses", () => {
  it("returns the current network HTML even when the active worker has an older cached navigation", async () => {
    const cache = new MemoryCache();
    const request = navigation("/en");
    await cache.put(request, new Response("old build"));
    const deps = dependencies(
      cache,
      vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(new Response("new build")),
    );

    const response = await fetchRuntimeRequest(request, deps);

    await expect(response.text()).resolves.toBe("new build");

    await deps.settled();

    await expect(cachedText(cache, request)).resolves.toBe("new build");
  });

  it("caches a successful network response", async () => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/animals`);

    const deps = dependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("fresh", { status: 200 })),
    );

    const response = await fetchRuntimeRequest(request, deps);
    await deps.settled();

    await expect(response.text()).resolves.toBe("fresh");

    const stored = await cache.match(request);

    await expect(stored?.text()).resolves.toBe("fresh");
  });

  it("caches the response even after the page has consumed its body", async () => {
    const cache = new MemoryCache();
    const request = navigation("/en/animals");
    const deps = dependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("fresh", { status: 200 })),
    );

    const response = await fetchRuntimeRequest(request, deps);

    await expect(response.text()).resolves.toBe("fresh");

    await deps.settled();

    await expect(cachedText(cache, request)).resolves.toBe("fresh");
  });

  it("returns the network response when the cache write fails", async () => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/animals`);
    Object.defineProperty(request, "mode", { value: "navigate" });
    vi.spyOn(cache, "put").mockRejectedValue(new DOMException("Full", "QuotaExceededError"));
    const deps = dependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("fresh", { status: 200 })),
    );

    const response = await fetchRuntimeRequest(request, deps);
    await deps.settled();

    await expect(response.text()).resolves.toBe("fresh");
  });

  it.each([404, 500])("does not cache a %i response", async (status) => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/animals`);

    const bad = new Response("bad", { status });
    const response = await fetchRuntimeRequest(request, dependencies(cache, respondWith(bad)));

    expect(response.status).toBe(status);
    await expect(cache.match(request)).resolves.toBeUndefined();
  });
});

describe("service-worker runtime request path: offline fallback & cache matching", () => {
  it("preserves the last healthy response after a failed refresh", async () => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/animals`);
    await cache.put(request, new Response("healthy"));

    const failure = new Response("failure", { status: 500 });
    await fetchRuntimeRequest(request, dependencies(cache, respondWith(failure)));

    const stored = await cache.match(request);

    await expect(stored?.text()).resolves.toBe("healthy");
  });

  it("returns the cached request when the network is offline", async () => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/animals`);
    await cache.put(request, new Response("cached"));

    const response = await fetchRuntimeRequest(request, dependencies(cache, failWith("offline")));

    await expect(response.text()).resolves.toBe("cached");
  });

  it("returns the offline page for an uncached navigation", async () => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/missing`);
    Object.defineProperty(request, "mode", { value: "navigate" });

    const response = await fetchRuntimeRequest(request, dependencies(cache, failWith("offline")));

    await expect(response.text()).resolves.toBe("offline page");
  });

  // Data opens a tool from `?section=import`, and an offline reload keeps the query.
  it("serves an offline page's cached copy for a navigation to it with a query", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/en/data`, new Response("data page"));
    const deps = dependencies(cache, offline());

    const page = await fetchRuntimeRequest(navigation("/en/data?section=import"), deps);

    await expect(page.text()).resolves.toBe("data page");

    // Only a navigation to a precached page: any other request needs its own response.
    const subresource = await fetchRuntimeRequest(
      new Request(`${ORIGIN}/en/data?section=import`),
      deps,
    );

    expect(subresource.type).toBe("error");

    await cache.put(`${ORIGIN}/missing`, new Response("other page"));
    const other = await fetchRuntimeRequest(navigation("/missing?q=1"), deps);

    await expect(other.text()).resolves.toBe("offline page");
  });

  it("prefers a navigation's exact cached copy, query included", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/en/data`, new Response("data page"));
    await cache.put(`${ORIGIN}/en/data?section=import`, new Response("loaded online"));

    const response = await fetchRuntimeRequest(
      navigation("/en/data?section=import"),
      dependencies(cache, offline()),
    );

    await expect(response.text()).resolves.toBe("loaded online");
  });
});

/** A fetcher that fails as `fetch` does without a network. */
const offline = () =>
  vi.fn<() => Promise<never>>().mockRejectedValue(new TypeError("Failed to fetch"));

describe("service-worker offline page locale", () => {
  it.each([
    ["/ja/missing", "ja"],
    ["/zh-Hant", "zh-Hant"],
    ["/ru/animals?q=cow", "ru"],
  ] as const)("speaks the locale prefix of %s", async (path, locale) => {
    const lastLocale = {
      read: vi.fn<() => Promise<"en" | "es" | "fr" | "ja" | "ko" | "ru" | "zh-Hans" | "zh-Hant">>(
        () => Promise.resolve<LocaleCode>("fr"),
      ),
    };

    await expect(offlinePageLocale(navigation(path), lastLocale)).resolves.toBe(locale);
    expect(lastLocale.read).not.toHaveBeenCalled();
  });

  it.each(["/missing", "/sitemap.xml", "/jap/missing", "/zh-hans/missing"])(
    "speaks the last-used locale outside a locale prefix, at %s",
    async (path) => {
      const lastLocale = { read: () => Promise.resolve<LocaleCode>("fr") };

      await expect(offlinePageLocale(navigation(path), lastLocale)).resolves.toBe("fr");
    },
  );

  it("speaks English with no locale prefix and no last-used locale", async () => {
    const lastLocale = { read: () => Promise.resolve(undefined) };

    await expect(offlinePageLocale(navigation("/missing"), lastLocale)).resolves.toBe("en");
  });

  it("builds the offline page in the navigation's locale", async () => {
    const deps = dependencies(new MemoryCache(), offline());
    await deps.lastLocale.remember("ko");

    await fetchRuntimeRequest(navigation("/es/missing"), deps);
    await fetchRuntimeRequest(navigation("/missing"), deps);

    expect(deps.offlinePage.mock.calls).toStrictEqual([["es"], ["ko"]]);
  });
});

describe("service-worker offline launch from start_url", () => {
  it("redirects an offline launch at / to the last-used locale's cached home", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/en`, new Response("en home"));
    await cache.put(`${ORIGIN}/ja`, new Response("ja home"));
    const deps = dependencies(cache, offline());
    await deps.lastLocale.remember("ja");

    const response = await fetchRuntimeRequest(navigation("/"), deps);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/ja`);
    expect(response.redirected).toBe(false);
  });

  it("keeps the rest of a bare path and its query in the redirect", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/en/animals?q=cow`, new Response("animals"));

    const response = await fetchRuntimeRequest(
      navigation("/animals?q=cow"),
      dependencies(cache, offline()),
    );

    expect(response.headers.get("location")).toBe(`${ORIGIN}/en/animals?q=cow`);
  });

  it("falls back to another cached locale when the last-used one isn't cached", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/fr`, new Response("fr home"));
    const deps = dependencies(cache, offline());
    await deps.lastLocale.remember("ja");

    const response = await fetchRuntimeRequest(navigation("/"), deps);

    expect(response.headers.get("location")).toBe(`${ORIGIN}/fr`);
  });

  it("prefers a cached locale page over the bare path's cached stub", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/`, new Response("stub"));
    await cache.put(`${ORIGIN}/ja`, new Response("ja home"));
    const deps = dependencies(cache, offline());
    await deps.lastLocale.remember("ja");

    const response = await fetchRuntimeRequest(navigation("/"), deps);

    expect(response.headers.get("location")).toBe(`${ORIGIN}/ja`);
  });
});

describe("service-worker offline launch from start_url: fallback & locale memory", () => {
  it("serves the bare path's cached stub when no locale's page is cached", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/`, new Response("stub"));

    const response = await fetchRuntimeRequest(navigation("/"), dependencies(cache, offline()));

    await expect(response.text()).resolves.toBe("stub");
  });

  it("serves the offline page when no locale's page is cached", async () => {
    const response = await fetchRuntimeRequest(
      navigation("/"),
      dependencies(new MemoryCache(), offline()),
    );

    await expect(response.text()).resolves.toBe("offline page");
  });

  it.each(["/en/missing", "/sitemap.xml"])(
    "doesn't redirect the locale-prefixed or unlocalized navigation %s",
    async (path) => {
      const cache = new MemoryCache();
      await cache.put(`${ORIGIN}/en/sitemap.xml`, new Response("wrong"));
      await cache.put(`${ORIGIN}/en/en/missing`, new Response("wrong"));

      const response = await fetchRuntimeRequest(navigation(path), dependencies(cache, offline()));

      await expect(response.text()).resolves.toBe("offline page");
    },
  );

  it("remembers the locale of the latest page load, not of preloaded data", async () => {
    const deps = dependencies(
      new MemoryCache(),
      vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(new Response("ok")),
    );

    await fetchRuntimeRequest(navigation("/ja"), deps);
    await fetchRuntimeRequest(navigation("/zh-Hans/animals"), deps);
    await fetchRuntimeRequest(new Request(`${ORIGIN}/fr/animals/__data.json`), deps);
    await fetchRuntimeRequest(navigation("/sitemap.xml"), deps);
    await deps.settled();

    // A fresh store reads what was persisted, as a restarted worker would.
    await expect(lastLocaleStore(() => Promise.resolve(deps.lastMemoryCache)).read()).resolves.toBe(
      "zh-Hans",
    );
  });

  it("keeps caching a redirected non-navigation response under its request", async () => {
    const cache = new MemoryCache();
    const request = new Request(`${ORIGIN}/en/animals/__data.json`);
    const deps = dependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(redirectedResponse("data", "/en/other/__data.json")),
    );

    await fetchRuntimeRequest(request, deps);
    await deps.settled();

    await expect(cachedText(cache, request)).resolves.toBe("data");
  });

  it.each(["/ja", "https://example.com/x"])(
    "answers a navigation that followed a redirect to %s with the redirect, caching nothing",
    async (location) => {
      const cache = new MemoryCache();
      const deps = dependencies(
        cache,
        vi
          .fn<(request: Request) => Promise<Response>>()
          .mockResolvedValue(redirectedResponse("landed", location)),
      );

      const response = await fetchRuntimeRequest(navigation("/"), deps);
      await deps.settled();

      expect(response.status).toBe(302);
      expect(response.redirected).toBe(false);
      expect(response.headers.get("location")).toBe(new URL(location, ORIGIN).href);
      expect(cache.entries.size).toBe(0);
      await expect(deps.lastLocale.read()).resolves.toBeUndefined();
    },
  );

  it("drops the query from the redirect when only the page without it is cached", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/ja`, new Response("ja home"));
    const deps = dependencies(cache, offline());
    await deps.lastLocale.remember("ja");

    const response = await fetchRuntimeRequest(navigation("/?source=pwa"), deps);

    expect(response.headers.get("location")).toBe(`${ORIGIN}/ja`);
  });
});

const handOffLocale = async (
  first: ReturnType<typeof lastLocaleStore>,
  second: ReturnType<typeof lastLocaleStore>,
  [initial, latest]: ["en", "ja"],
): Promise<void> => {
  await first.remember(initial);
  await second.remember(latest);
};

const workerLocaleStores = () => {
  const cache = new MemoryCache();
  const installing = lastLocaleStore(() => Promise.resolve(cache));
  const active = lastLocaleStore(() => Promise.resolve(cache));
  return { active, installing };
};

describe("service-worker last-used locale", () => {
  it("ignores a corrupt or unknown remembered locale", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/__last-locale`, new Response("{not json"));

    await expect(lastLocaleStore(() => Promise.resolve(cache)).read()).resolves.toBeUndefined();

    await cache.put(`${ORIGIN}/__last-locale`, Response.json("xx"));

    await expect(lastLocaleStore(() => Promise.resolve(cache)).read()).resolves.toBeUndefined();
  });

  it("stores the latest locale even when an earlier write settles last", async () => {
    const cache = new MemoryCache();
    const put = vi.spyOn(cache, "put");
    // The first write is slow; without ordering it would land after the second.
    put.mockImplementationOnce(async (request, response) => {
      await delay(20);
      await MemoryCache.prototype.put.call(cache, request, response);
    });
    const store = lastLocaleStore(() => Promise.resolve(cache));

    await Promise.all([store.remember("ja"), store.remember("fr")]);

    await expect(lastLocaleStore(() => Promise.resolve(cache)).read()).resolves.toBe("fr");
  });

  // An update's installing worker and the active one each hold a store over the same cache (#18).
  it("reads and rewrites what another worker's store remembered since", async () => {
    const { active, installing } = workerLocaleStores();

    await handOffLocale(installing, active, ["en", "ja"]);

    await expect(installing.read()).resolves.toBe("ja");

    await handOffLocale(active, installing, ["en", "ja"]);

    await expect(active.read()).resolves.toBe("ja");

    await active.remember("en");

    await expect(installing.read()).resolves.toBe("en");
  });

  it("retries a locale whose write failed", async () => {
    const cache = new MemoryCache();
    vi.spyOn(cache, "put").mockRejectedValueOnce(new DOMException("Full", "QuotaExceededError"));
    const store = lastLocaleStore(() => Promise.resolve(cache));

    await store.remember("ja");

    await expect(lastLocaleStore(() => Promise.resolve(cache)).read()).resolves.toBeUndefined();

    await store.remember("ja");

    await expect(lastLocaleStore(() => Promise.resolve(cache)).read()).resolves.toBe("ja");
  });

  it("reads the page's current locale from a cache-locales message", () => {
    expect(
      parseCurrentLocale({ current: "ja", locales: ["en", "ja"], type: CACHE_LOCALES_MESSAGE }),
    ).toBe("ja");
    expect(parseCurrentLocale({ locales: ["ja"], type: CACHE_LOCALES_MESSAGE })).toBeUndefined();
    expect(
      parseCurrentLocale({ current: "xx", locales: [], type: CACHE_LOCALES_MESSAGE }),
    ).toBeUndefined();
    expect(parseCurrentLocale({ current: "ja", type: SKIP_WAITING_MESSAGE })).toBeUndefined();
    expect(parseCurrentLocale(null)).toBeUndefined();
  });
});

describe("service-worker locale home pages", () => {
  it("fetches and caches a locale's home page", async () => {
    const cache = new MemoryCache();
    const fetched: string[] = [];
    const fetcher = (request: Request) => {
      fetched.push(new URL(request.url).pathname);
      return Promise.resolve(new Response("ja home"));
    };

    await expect(cacheLocaleHome(cache, "ja", { base: `${ORIGIN}/`, fetcher })).resolves.toBe(true);

    expect(fetched).toStrictEqual(["/ja"]);
    await expect(cachedText(cache, new Request(`${ORIGIN}/ja`))).resolves.toBe("ja home");
  });

  it("doesn't refetch a home page that's already cached", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/ja`, new Response("cached"));
    const fetcher = vi.fn<(request: Request) => Promise<Response>>();

    await expect(cacheLocaleHome(cache, "ja", { base: `${ORIGIN}/`, fetcher })).resolves.toBe(true);

    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["a failed", () => new Response("bad", { status: 500 })],
    ["a redirected", () => redirectedResponse("elsewhere", "/en")],
  ])("doesn't store %s response", async (_label, response) => {
    const cache = new MemoryCache();
    const fetcher = respondWith(response());

    await expect(cacheLocaleHome(cache, "ja", { base: `${ORIGIN}/`, fetcher })).resolves.toBe(
      false,
    );

    expect(cache.entries.size).toBe(0);
  });
});

describe("service-worker page precache", () => {
  const PRERENDERED = new Set([
    "/en",
    "/en/data",
    "/en/museum",
    "/ja",
    "/ja/data",
    "/fr",
    "/zh-Hans",
    "/zh-Hans/data",
    "/zh-Hant",
    "/zh-Hant/data",
    "/sitemap.xml",
  ]);

  it("lists `/` & every prerendered page of each offline locale, once each", () => {
    expect(offlinePagePaths(["ja", "en", "ja"], PRERENDERED)).toStrictEqual([
      "/",
      "/ja",
      "/ja/data",
      "/en",
      "/en/data",
      "/en/museum",
    ]);
  });

  it("keeps each locale to its own pages, even one whose code prefixes another's", () => {
    expect(offlinePagePaths(["zh-Hans"], PRERENDERED)).toStrictEqual([
      "/",
      "/zh-Hans",
      "/zh-Hans/data",
    ]);
  });

  it("leaves out a locale the build didn't prerender, an unknown locale, & unlocalized files", () => {
    expect(offlinePagePaths(["fr", "ko", "xx"], PRERENDERED)).toStrictEqual(["/", "/fr"]);
    expect(offlinePagePaths(["en"], new Set())).toStrictEqual(["/"]);
  });

  it("caches every page, keeping the rest when one fails", async () => {
    const cache = new MemoryCache();

    await expect(
      precachePages(cache, ["/", "/en", "/ja", "/fr"], {
        base: `${ORIGIN}/`,
        fetcher: unreliableFetcher,
      }),
    ).resolves.toStrictEqual(["/ja", "/fr"]);

    await expect(cachedText(cache, new Request(`${ORIGIN}/`))).resolves.toBe("page /");
    await expect(cachedText(cache, new Request(`${ORIGIN}/en`))).resolves.toBe("page /en");
    expect(cache.entries.size).toBe(2);
  });

  it("doesn't refetch a page that's already cached", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/en`, new Response("cached"));
    const fetcher = vi.fn<(request: Request) => Promise<Response>>((request) =>
      Promise.resolve(new Response(request.url)),
    );

    await expect(
      precachePages(cache, ["/", "/en"], { base: `${ORIGIN}/`, fetcher }),
    ).resolves.toStrictEqual([]);

    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(cachedText(cache, new Request(`${ORIGIN}/en`))).resolves.toBe("cached");
  });
});

/** Named caches holding the given paths, as `CacheStorage` opens them. */
const storage = (contents: Record<string, string[]>) => {
  const named = new Map<string, MemoryCache>();
  for (const [name, paths] of Object.entries(contents)) {
    const cache = new MemoryCache();
    for (const path of paths) {
      cache.entries.set(`${ORIGIN}${path}`, new Response(path));
    }
    named.set(name, cache);
  }
  return { open: (name: string) => Promise.resolve(named.get(name) ?? new MemoryCache()) };
};

describe("service-worker obsolete caches", () => {
  const OLDER = ["cache-old", "cache-older"];

  it("lists every older version once the current one holds the last-used home page", async () => {
    const caches = storage({
      "cache-new": ["/ja"],
      "cache-old": ["/ja", "/en"],
      "cache-older": ["/ja"],
    });

    await expect(
      obsoleteCaches(
        caches,
        { current: "cache-new", older: OLDER },
        { base: `${ORIGIN}/`, lastLocale: "ja" },
      ),
    ).resolves.toStrictEqual(OLDER);
  });

  // The new version's own fetch of the home page failed, during install or offline (#18).
  it("keeps an older version that holds the only copy of the last-used home page", async () => {
    const caches = storage({ "cache-new": ["/en"], "cache-old": ["/ja"], "cache-older": ["/en"] });

    await expect(
      obsoleteCaches(
        caches,
        { current: "cache-new", older: OLDER },
        { base: `${ORIGIN}/`, lastLocale: "ja" },
      ),
    ).resolves.toStrictEqual(["cache-older"]);
  });

  // `caches.keys()` lists caches in creation order, so the last one listed is the newest.
  it("keeps only the newest older version holding the last-used home page", async () => {
    const caches = storage({ "cache-new": [], "cache-v1": ["/ja"], "cache-v2": ["/ja"] });

    await expect(
      obsoleteCaches(
        caches,
        { current: "cache-new", older: ["cache-v1", "cache-v2"] },
        { base: `${ORIGIN}/`, lastLocale: "ja" },
      ),
    ).resolves.toStrictEqual(["cache-v1"]);
  });

  it("lists every older version when no locale has been used", async () => {
    const caches = storage({ "cache-new": [], "cache-old": ["/en"] });

    await expect(
      obsoleteCaches(
        caches,
        { current: "cache-new", older: OLDER },
        { base: `${ORIGIN}/`, lastLocale: undefined },
      ),
    ).resolves.toStrictEqual(OLDER);
  });

  it("persists the caches an activation kept, reading a corrupt record as none", async () => {
    const cache = new MemoryCache();

    await expect(readRetainedCaches(cache)).resolves.toStrictEqual([]);

    await rememberRetainedCaches(cache, ["cache-old"]);

    await expect(readRetainedCaches(cache)).resolves.toStrictEqual(["cache-old"]);

    await cache.put(`${ORIGIN}/__retained-caches`, new Response("{not json"));

    await expect(readRetainedCaches(cache)).resolves.toStrictEqual([]);
  });

  // Cache names are deterministic per commit, so a rollback's new version can reuse a kept name.
  it.each<{
    expected: boolean;
    label: string;
    others: object;
    state: ServiceWorkerState | undefined;
  }>([
    { expected: true, label: "active with no other version", others: {}, state: "activated" },
    { expected: false, label: "still activating", others: {}, state: "activating" },
    { expected: false, label: "without self.serviceWorker", others: {}, state: undefined },
    {
      expected: false,
      label: "with a version installing",
      others: { installing: {} },
      state: "activated",
    },
    {
      expected: false,
      label: "with a version waiting",
      others: { waiting: {} },
      state: "activated",
    },
  ])("deletes kept caches only when $label", ({ state, others, expected }) => {
    const registration = { installing: null, waiting: null, ...others };

    expect(mayDeleteRetainedCaches(state, registration)).toBe(expected);
  });
});

const evictFromCacheWithPrecachedPages = async () => {
  const cache = new MemoryCache();
  const seededPages = [
    ["/", "stub"],
    ["/en", "en home"],
    ["/en?q=1", "query"],
    ["/en/museum", "museum"],
    ["/en/museum?q=1", "museum query"],
    ["/page-0", "0"],
    ["/page-1", "1"],
  ];
  // MemoryCache records insertion order synchronously.
  await Promise.all(
    seededPages.map(([path, body]) => cache.put(`${ORIGIN}${path}`, new Response(body))),
  );
  await cacheRuntimeResponse(
    cache,
    { request: new Request(`${ORIGIN}/newest`), response: new Response("new") },
    { assetPaths: new Set(), maxEntries: 2, pagePaths: new Set(["/en/museum"]) },
  );
  return cache;
};

describe("service-worker eviction path", () => {
  it("evicts the oldest runtime entries through the cache update helper", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/favicon.png`, new Response("asset"));
    // `MemoryCache.put` records insertion order synchronously, so the order below is the LRU order.
    await Promise.all(
      Array.from({ length: 50 }, (_value, index) =>
        cache.put(`${ORIGIN}/page-${String(index)}`, new Response(String(index))),
      ),
    );

    await cacheRuntimeResponse(
      cache,
      { request: new Request(`${ORIGIN}/newest`), response: new Response("new") },
      { assetPaths: new Set(["/favicon.png"]), maxEntries: 50, pagePaths: new Set() },
    );

    await expect(cache.match(`${ORIGIN}/page-0`)).resolves.toBeUndefined();

    const stored = await cache.match(`${ORIGIN}/newest`);

    await expect(stored?.text()).resolves.toBe("new");
    expect(cache.entries.size).toBe(51);
  });

  it("protects the root, locale homes, & precached pages from eviction", async () => {
    const cache = await evictFromCacheWithPrecachedPages();

    await expect(cache.match(`${ORIGIN}/`)).resolves.toBeDefined();
    await expect(cache.match(`${ORIGIN}/en`)).resolves.toBeDefined();
    await expect(cache.match(`${ORIGIN}/en/museum`)).resolves.toBeDefined();
  });

  it("evicts old navigation variants & retains the most recent dynamic page", async () => {
    const cache = await evictFromCacheWithPrecachedPages();

    await expect(cache.match(`${ORIGIN}/en?q=1`)).resolves.toBeUndefined();
    await expect(cache.match(`${ORIGIN}/en/museum?q=1`)).resolves.toBeUndefined();
    await expect(cache.match(`${ORIGIN}/page-0`)).resolves.toBeUndefined();
    await expect(cache.match(`${ORIGIN}/page-1`)).resolves.toBeDefined();
  });
});

describe("service-worker font asset handling", () => {
  it("treats every versioned R2 font chunk as an approved external asset", () => {
    const chunk = new URL(
      "https://assets.mistria.fyi/fonts/shippori-mincho-5.3.0/shippori-mincho-12-400-normal.woff2",
    );

    expect(isExternalFontAsset(chunk)).toBe(true);
    expect(isEligibleForRuntimeCaching(chunk, ORIGIN)).toBe(true);
    expect(isExternalFontAsset(new URL("https://assets.mistria.fyi/images/x.png"))).toBe(false);
  });

  it("exempts font chunks from LRU eviction", async () => {
    const cache = new MemoryCache();
    const font = new Request("https://assets.mistria.fyi/fonts/lora-5.3.0/lora-cyrillic-400.woff2");
    await cacheRuntimeResponse(
      cache,
      { request: font, response: new Response("font") },
      { assetPaths: new Set(), maxEntries: 1, pagePaths: new Set() },
    );
    await cacheRuntimeResponse(
      cache,
      { request: new Request(`${ORIGIN}/animals`), response: new Response("a") },
      { assetPaths: new Set(), maxEntries: 1, pagePaths: new Set() },
    );
    await cacheRuntimeResponse(
      cache,
      { request: new Request(`${ORIGIN}/fish`), response: new Response("b") },
      { assetPaths: new Set(), maxEntries: 1, pagePaths: new Set() },
    );

    await expect(cache.match(font)).resolves.toBeDefined();
    await expect(cache.match(new Request(`${ORIGIN}/animals`))).resolves.toBeUndefined();
    await expect(cache.match(new Request(`${ORIGIN}/fish`))).resolves.toBeDefined();
  });

  it("marks per-locale font stylesheets as lazy build assets", () => {
    const noChunks = new Set<string>();

    expect(isLazyAsset("/_app/immutable/assets/locale-fonts-ja.C1a2b3.css", noChunks)).toBe(true);
    expect(isLazyAsset("/_app/immutable/assets/locale-fonts-zh-Hans.C1a2b3.css", noChunks)).toBe(
      true,
    );
    expect(isLazyAsset("/_app/immutable/assets/0.C1a2b3.css", noChunks)).toBe(false);
    expect(isLazyAsset("/fonts/petrona-latin.woff2", noChunks)).toBe(false);
  });

  it("finds a locale's font stylesheet among the build assets", () => {
    const assets = [
      "/_app/immutable/assets/0.C1a2b3.css",
      "/_app/immutable/assets/locale-fonts-zh-Hans.fmJl25lL.css",
      "/_app/immutable/assets/locale-fonts-zh-Hant.BOkA_ads.css",
      "/_app/immutable/assets/locale-fonts-ja.BNLoUt8C.css",
    ];

    expect(localeFontStylesheetAsset(assets, "ja")).toBe(assets[3]);
    expect(localeFontStylesheetAsset(assets, "zh-Hant")).toBe(assets[2]);
    expect(localeFontStylesheetAsset(assets, "zh-Hans")).toBe(assets[1]);
    expect(localeFontStylesheetAsset(assets, "en")).toBeUndefined();
    expect(localeFontStylesheetAsset(assets, "ko")).toBeUndefined();
  });
});

const concurrentSpriteHits = async () => {
  const cache = new MemoryCache();
  const sprite = new Request(spriteUrl("spr_ui_item_race"));
  await cache.put(sprite, new Response("cached sprite"));
  const deferred = Promise.withResolvers<Response>();
  const fetcher = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockReturnValueOnce(deferred.promise);
  fetcher.mockRejectedValue(new Error("offline"));
  const first = spriteDependencies(cache, fetcher);
  const second = spriteDependencies(cache, fetcher);
  return { cache, deferred, fetcher, first, second, sprite };
};

const cachedSpriteBeforeTakedown = async (hours: number) => {
  const cache = new MemoryCache();
  const sprite = new Request(spriteUrl("spr_ui_item_apple"));
  const stamp = String(Date.now() - hours * 60 * 60 * 1000);
  await cache.put(
    sprite,
    new Response("cached sprite", { headers: { [SPRITE_CACHED_AT_HEADER]: stamp } }),
  );
  const fetcher = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(new Response("gone", { status: 404 }));
  const deps = spriteDependencies(cache, fetcher);
  return { cache, deps, fetcher, sprite };
};

describe("service-worker sprite asset handling: cached & revalidated sprites", () => {
  it("treats item and villager sprites as external sprite assets", () => {
    const item = new URL("https://assets.mistria.fyi/sprites/items/spr_ui_item_apple.webp");
    const villager = new URL("https://assets.mistria.fyi/sprites/villagers/adeline.webp?g=1");

    expect(isExternalSpriteAsset(item)).toBe(true);
    expect(isExternalSpriteAsset(villager)).toBe(true);
    expect(isExternalSpriteAsset(new URL("https://assets.mistria.fyi/fonts/satoshi.woff2"))).toBe(
      false,
    );
  });

  it("serves a cached sprite at once, then refreshes it from the network", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_apple"));
    await cache.put(sprite, new Response("cached sprite"));
    const fetcher = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValue(new Response("fresh sprite", { status: 200 }));
    const deps = spriteDependencies(cache, fetcher);

    const response = await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    await expect(response.text()).resolves.toBe("cached sprite");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(cachedText(cache, sprite)).resolves.toBe("fresh sprite");
  });

  it("revalidates with the HTTP cache bypassed, so a stale max-age can't hide a takedown", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_apple"));
    await cache.put(sprite, new Response("cached sprite"));
    const fetcher = vi
      .fn<(request: Request) => Promise<Response>>()
      .mockResolvedValue(new Response("fresh sprite", { status: 200 }));
    const deps = spriteDependencies(cache, fetcher);

    await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    const revalidation = fetcher.mock.calls[0]?.[0];

    expect(revalidation.url).toBe(sprite.url);
    expect(revalidation.cache).toBe("no-cache");
  });

  it.each([403, 404, 410])(
    "evicts a cached sprite once the network answers %i, after serving it",
    async (status) => {
      const cache = new MemoryCache();
      const sprite = new Request(spriteUrl("spr_ui_item_apple"));
      await cache.put(sprite, new Response("cached sprite"));
      const deps = spriteDependencies(
        cache,
        vi
          .fn<(request: Request) => Promise<Response>>()
          .mockResolvedValue(new Response("gone", { status })),
      );

      const response = await fetchSpriteRequest(sprite, deps);
      await deps.settled();

      await expect(response.text()).resolves.toBe("cached sprite");
      await expect(cache.match(sprite)).resolves.toBeUndefined();
    },
  );

  it.each([
    { hours: 23, remainingEntries: 1, requests: 0 },
    { hours: 25, remainingEntries: 0, requests: 1 },
  ])(
    "makes $requests revalidation requests for a sprite cached $hours hours ago",
    async ({ hours, requests, remainingEntries }) => {
      const { cache, deps, fetcher, sprite } = await cachedSpriteBeforeTakedown(hours);

      const response = await fetchSpriteRequest(sprite, deps);
      await deps.settled();

      await expect(response.text()).resolves.toBe("cached sprite");
      expect(fetcher).toHaveBeenCalledTimes(requests);
      expect(cache.entries.size).toBe(remainingEntries);
    },
  );

  it("shares one revalidation between concurrent hits, so a 404 can't be undone", async () => {
    const { cache, deferred, fetcher, first, second, sprite } = await concurrentSpriteHits();

    await fetchSpriteRequest(sprite, first);
    await fetchSpriteRequest(sprite, second);
    deferred.resolve(new Response("gone", { status: 404 }));
    await first.settled();
    await second.settled();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.entries.size).toBe(0);
  });
});

const readSpriteAcrossWorkers = async (
  cache: MemoryCache,
  fetcher: Parameters<typeof spriteDependencies>[1],
  sprite: Request,
) => {
  const second = spriteDependencies(cache, fetcher);
  const response = await fetchSpriteRequest(sprite, second);
  await second.settled();
  const third = spriteDependencies(cache, fetcher);
  await fetchSpriteRequest(sprite, third);
  await third.settled();
  return response;
};

const spriteRefreshWithoutDate = () => {
  const cache = new MemoryCache();
  const sprite = new Request(spriteUrl("spr_ui_item_apple"));
  // A CORS response from R2 exposes neither Date nor any other unsafelisted header.
  const fetcher = vi
    .fn<(request: Request) => Promise<Response>>()
    .mockResolvedValue(new Response("sprite", { status: 200 }));
  const first = spriteDependencies(cache, fetcher);
  return { cache, fetcher, first, sprite };
};

describe("service-worker sprite asset handling: revalidation failures & throttling", () => {
  it("keeps the old copy when writing the replacement fails", async () => {
    const cache = new MemoryCache();
    vi.spyOn(cache, "put").mockRejectedValue(new Error("quota"));
    const sprite = new Request(spriteUrl("spr_ui_item_apple"));
    cache.entries.set(sprite.url, new Response("cached sprite"));
    const deps = spriteDependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("fresh", { status: 200 })),
    );

    await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    await expect(cachedText(cache, sprite)).resolves.toBe("cached sprite");
  });

  it("throttles revalidation by its own stamp when the response exposes no Date header", async () => {
    const { cache, fetcher, first, sprite } = spriteRefreshWithoutDate();
    await fetchSpriteRequest(sprite, first);
    await first.settled();

    expect(fetcher).toHaveBeenCalledTimes(1);

    const response = await readSpriteAcrossWorkers(cache, fetcher, sprite);

    await expect(response.text()).resolves.toBe("sprite");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.entries.get(sprite.url)?.headers.has(SPRITE_CACHED_AT_HEADER)).toBe(true);
  });

  it("keeps a cached sprite through a transient server error", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_apple"));
    await cache.put(sprite, new Response("cached sprite"));
    const deps = spriteDependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("oops", { status: 503 })),
    );

    await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    await expect(cachedText(cache, sprite)).resolves.toBe("cached sprite");
  });
});

describe("service-worker sprite asset handling: uncached responses & offline behavior", () => {
  it("fetches and caches an uncached sprite", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_apple"));
    const deps = spriteDependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("sprite", { status: 200 })),
    );

    const response = await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    await expect(response.text()).resolves.toBe("sprite");

    const stored = await cache.match(sprite);

    await expect(stored?.text()).resolves.toBe("sprite");
  });

  it("does not cache an opaque no-cors response (crossorigin is required on every sprite img/image)", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_opaque"));
    // An <img>/<image> fetched without crossorigin="anonymous" yields an opaque response here:
    // status 0, ok false. Response.error() models the same "not ok" shape fetchSpriteRequest
    // gates on; a real opaque Response can't be constructed directly in this test environment.
    const deps = spriteDependencies(
      cache,
      vi.fn<(request: Request) => Promise<Response>>().mockResolvedValue(Response.error()),
    );

    const response = await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    expect(response.ok).toBe(false);
    await expect(cache.match(sprite)).resolves.toBeUndefined();
  });

  it("does not cache a failed response", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_missing"));
    const deps = spriteDependencies(
      cache,
      vi
        .fn<(request: Request) => Promise<Response>>()
        .mockResolvedValue(new Response("not found", { status: 404 })),
    );

    const response = await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    expect(response.status).toBe(404);
    expect(cache.entries.size).toBe(0);
  });

  it("returns a previously cached sprite when offline", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_apple"));
    await cache.put(sprite, new Response("cached sprite"));

    const deps = spriteDependencies(
      cache,
      vi.fn<() => Promise<never>>().mockRejectedValue(new Error("offline")),
    );

    const response = await fetchSpriteRequest(sprite, deps);
    await deps.settled();

    await expect(response.text()).resolves.toBe("cached sprite");
    await expect(cachedText(cache, sprite)).resolves.toBe("cached sprite");
  });

  it("falls through to an error response, not the offline page, for a never-loaded sprite", async () => {
    const cache = new MemoryCache();
    const sprite = new Request(spriteUrl("spr_ui_item_never"));

    const response = await fetchSpriteRequest(
      sprite,
      spriteDependencies(cache, failWith("network failure")),
    );

    expect(response.type).toBe("error");
    expect(cache.entries.size).toBe(0);
  });
});

describe("service-worker sprite asset handling: eviction & sprite generations", () => {
  it("evicts the oldest sprite once the 400-entry cap is exceeded", async () => {
    const cache = new MemoryCache();
    await Promise.all(
      Array.from({ length: MAX_SPRITE_ENTRIES }, (_value, index) =>
        cache.put(spriteUrl(`spr_${String(index)}`), new Response(String(index))),
      ),
    );

    await cacheSpriteResponse(cache, {
      request: new Request(spriteUrl("spr_newest")),
      response: new Response("newest"),
    });

    await expect(cache.match(spriteUrl("spr_0"))).resolves.toBeUndefined();
    await expect(cache.match(spriteUrl("spr_newest"))).resolves.toBeDefined();
    expect(cache.entries.size).toBe(MAX_SPRITE_ENTRIES);
  });

  it("evicts the least recently used sprite, not the oldest-inserted one", async () => {
    const cache = new MemoryCache();
    await cache.put(spriteUrl("spr_a"), new Response("a"));
    await cache.put(spriteUrl("spr_b"), new Response("b"));
    const deps = spriteDependencies(
      cache,
      vi.fn<() => Promise<never>>().mockRejectedValue(new Error("offline")),
    );

    await fetchSpriteRequest(new Request(spriteUrl("spr_a")), deps);
    await deps.settled();
    await cacheSpriteResponse(
      cache,
      { request: new Request(spriteUrl("spr_c")), response: new Response("c") },
      2,
    );

    await expect(cache.match(spriteUrl("spr_a"))).resolves.toBeDefined();
    await expect(cache.match(spriteUrl("spr_b"))).resolves.toBeUndefined();
    await expect(cache.match(spriteUrl("spr_c"))).resolves.toBeDefined();
  });

  it("prunes sprites from an older generation when a newer one is cached", async () => {
    const cache = new MemoryCache();
    await cache.put(spriteUrl("spr_a", 1), new Response("a1"));
    await cache.put(spriteUrl("spr_b", 1), new Response("b1"));
    await cache.put(spriteUrl("spr_legacy", null), new Response("legacy"));

    await cacheSpriteResponse(cache, {
      request: new Request(spriteUrl("spr_a", 2)),
      response: new Response("a2"),
    });

    expect([...cache.entries.keys()]).toStrictEqual([spriteUrl("spr_a", 2)]);
  });

  it("never evicts a newer generation to make room for an older one", async () => {
    const cache = new MemoryCache();
    await Promise.all(
      Array.from({ length: MAX_SPRITE_ENTRIES }, (_value, index) =>
        cache.put(spriteUrl(`spr_${String(index)}`, 2), new Response(String(index))),
      ),
    );

    await cacheSpriteResponse(cache, {
      request: new Request(spriteUrl("spr_old", 1)),
      response: new Response("old"),
    });

    await expect(cache.match(spriteUrl("spr_0", 2))).resolves.toBeDefined();
    await expect(cache.match(spriteUrl("spr_old", 1))).resolves.toBeUndefined();
    expect(cache.entries.size).toBe(MAX_SPRITE_ENTRIES);
  });

  it("evicts the older generation's own least recently used sprite when over the cap", async () => {
    const cache = new MemoryCache();
    await cache.put(spriteUrl("spr_old_a", 1), new Response("a"));
    await cache.put(spriteUrl("spr_new", 2), new Response("new"));

    await cacheSpriteResponse(
      cache,
      { request: new Request(spriteUrl("spr_old_b", 1)), response: new Response("b") },
      2,
    );

    expect([...cache.entries.keys()]).toStrictEqual([
      spriteUrl("spr_new", 2),
      spriteUrl("spr_old_b", 1),
    ]);
  });

  it("keeps newer-generation sprites when an older tab caches one", async () => {
    const cache = new MemoryCache();
    await cache.put(spriteUrl("spr_a", 2), new Response("a2"));

    await cacheSpriteResponse(cache, {
      request: new Request(spriteUrl("spr_b", 1)),
      response: new Response("b1"),
    });

    await expect(cache.match(spriteUrl("spr_a", 2))).resolves.toBeDefined();
    await expect(cache.match(spriteUrl("spr_b", 1))).resolves.toBeDefined();
  });
});

describe("service-worker locale name chunks", () => {
  const CHUNKS = {
    en: ["/_app/immutable/chunks/en-a.js", "/_app/immutable/chunks/en-b.js"],
    ja: ["/_app/immutable/chunks/ja-a.js"],
  };

  it("marks only the build's locale name chunks as lazy", () => {
    const chunkPaths = new Set(Object.values(CHUNKS).flat());

    expect(isLazyAsset("/_app/immutable/chunks/ja-a.js", chunkPaths)).toBe(true);
    expect(isLazyAsset("/_app/immutable/chunks/shared.js", chunkPaths)).toBe(false);
  });

  it("accepts a cache request for known locales only", () => {
    expect(
      parseCacheLocalesMessage(
        { locales: ["ja", "en", "ja", "xx"], type: CACHE_LOCALES_MESSAGE },
        CHUNKS,
      ),
    ).toStrictEqual(["ja", "en"]);
    expect(
      parseCacheLocalesMessage({ locales: ["constructor"], type: CACHE_LOCALES_MESSAGE }, CHUNKS),
    ).toStrictEqual([]);
  });

  it("rejects messages without the cache request shape", () => {
    expect(parseCacheLocalesMessage({ locales: ["ja"], type: "other" }, CHUNKS)).toBeUndefined();
    expect(parseCacheLocalesMessage({ type: CACHE_LOCALES_MESSAGE }, CHUNKS)).toBeUndefined();
    expect(parseCacheLocalesMessage("mfg:cache-locales", CHUNKS)).toBeUndefined();
    expect(parseCacheLocalesMessage(null, CHUNKS)).toBeUndefined();
  });

  it("caches every chunk of the requested locales and nothing else", async () => {
    const cache = new MemoryCache();

    await expect(cacheLocaleChunks(cache, ["en"], CHUNKS)).resolves.toStrictEqual([]);

    expect(cache.added).toStrictEqual(CHUNKS.en);
    await expect(cache.match(`${ORIGIN}/_app/immutable/chunks/ja-a.js`)).resolves.toBeUndefined();
  });

  it("skips chunks that are already cached", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/_app/immutable/chunks/en-a.js`, new Response("chunk"));

    await cacheLocaleChunks(cache, ["en"], CHUNKS);

    expect(cache.added).toStrictEqual(["/_app/immutable/chunks/en-b.js"]);
  });

  it("keeps the chunks that arrived when one fails, and reports the failure", async () => {
    const cache = new MemoryCache(new Set(["/_app/immutable/chunks/en-a.js"]));

    await expect(cacheLocaleChunks(cache, ["en", "ja"], CHUNKS)).resolves.toStrictEqual([
      "/_app/immutable/chunks/en-a.js",
    ]);

    await expect(cache.match(`${ORIGIN}/_app/immutable/chunks/en-b.js`)).resolves.toBeDefined();
    await expect(cache.match(`${ORIGIN}/_app/immutable/chunks/ja-a.js`)).resolves.toBeDefined();
  });

  it("remembers offline locales as a growing set", async () => {
    const cache = new MemoryCache();

    await expect(readOfflineLocales(cache)).resolves.toStrictEqual([]);

    await rememberOfflineLocales(cache, ["ja", "en"]);
    await rememberOfflineLocales(cache, ["en", "fr"]);

    await expect(readOfflineLocales(cache)).resolves.toStrictEqual(["en", "fr", "ja"]);
  });

  it("treats a corrupt offline-locale record as empty", async () => {
    const cache = new MemoryCache();
    await cache.put(`${ORIGIN}/__offline-locales`, new Response("{not json"));

    await expect(readOfflineLocales(cache)).resolves.toStrictEqual([]);
  });
});

describe("service-worker update handoff", () => {
  it("recognizes only the skip-waiting message", () => {
    expect(isSkipWaitingRequest({ type: SKIP_WAITING_MESSAGE })).toBe(true);
    expect(isSkipWaitingRequest({ locales: ["en"], type: CACHE_LOCALES_MESSAGE })).toBe(false);
    expect(isSkipWaitingRequest(SKIP_WAITING_MESSAGE)).toBe(false);
    expect(isSkipWaitingRequest(null)).toBe(false);
  });
});
