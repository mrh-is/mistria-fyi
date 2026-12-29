import { PRODUCTION_ASSET_ORIGIN } from "#lib/asset-origin.js";
import { UNLOCALIZED_PATH_PREFIXES } from "#lib/i18n/locale-path.js";
import { IMMUTABLE_DIRECTORY, VERSION_METADATA_PATH } from "#lib/pwa/config.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { HTTP_FORBIDDEN, HTTP_FOUND, HTTP_GONE, HTTP_NOT_FOUND } from "#lib/utils/http-status.js";
import { MS_PER_DAY } from "#lib/utils/units.js";

const MAX_RUNTIME_ENTRIES = 50;
const MAX_SPRITE_ENTRIES = 400;

/** Self-hosted fonts on R2: Satoshi plus the per-locale families under versioned prefixes. */
const EXTERNAL_FONT_PREFIX = `${PRODUCTION_ASSET_ORIGIN}/fonts/`;

/** Item and villager sprites on R2 — both live under this one entity-ID-keyed root. */
const EXTERNAL_SPRITE_PREFIX = `${PRODUCTION_ASSET_ORIGIN}/sprites/`;

/** Per-locale @font-face stylesheets; large and locale-specific, so cached on demand, not on install. */
const LAZY_ASSET_PATTERN = /\/locale-fonts-[^/]+\.css$/u;

/** Persists across versions: which locales the player has asked to keep available offline. */
const OFFLINE_LOCALES_CACHE = "offline-locales-v1";
const OFFLINE_LOCALES_KEY = "/__offline-locales";
/** In {@link OFFLINE_LOCALES_CACHE} too: the locale of the player's most recent page. */
const LAST_LOCALE_KEY = "/__last-locale";

/** The locale the player last browsed in, which an offline launch at a bare path opens. */
interface LastLocaleStore {
  read: () => Promise<LocaleCode | undefined>;
  /** Best-effort: resolves once written, or once the write has failed, and never rejects. */
  remember: (locale: LocaleCode) => Promise<void>;
}

/**
 * Page → service worker: cache every name chunk for these locales, now and after each update. A
 * message sent with a `MessagePort` gets a {@link CacheLocalesReply} on it once caching settles.
 */
const CACHE_LOCALES_MESSAGE = "mfg:cache-locales";

interface CacheLocalesMessage {
  /**
   * The locale the page is showing, when the page sends it. The worker records it as the
   * last-used locale and caches its home page for an offline launch (#728).
   */
  current?: string;
  locales: string[];
  type: typeof CACHE_LOCALES_MESSAGE;
}

/**
 * Page → waiting service worker: take over now. Sent only by tabs from releases before #111, when
 * the player accepts their update prompt; current versions activate on their own once installed.
 * Still honored, so those tabs aren't stranded (see docs/app-architecture.md's public contract).
 */
const SKIP_WAITING_MESSAGE = "mfg:skip-waiting";

/** The chunk paths still missing from the worker's cache after it tried to fetch them. */
interface CacheLocalesReply {
  failed: string[];
}

/** Name-chunk paths per locale, as the build hands them to the service worker. */
type LocaleNameChunks = Readonly<Record<string, readonly string[]>>;

type LocaleCache = Pick<Cache, "add" | "match">;
type OfflineLocalesCache = Pick<Cache, "match" | "put">;

type RuntimeCache = Pick<Cache, "delete" | "keys" | "put">;

interface RuntimeRequestDependencies {
  assetPaths: ReadonlySet<string>;
  cache: RuntimeCache;
  fetcher: (request: Request) => Promise<Response>;
  lastLocale: LastLocaleStore;
  matchCache: (request: RequestInfo | URL) => Promise<Response | undefined>;
  maxEntries?: number;
  /** Builds the page, in `locale`, that an uncached navigation gets when the network fails. */
  offlinePage: (locale: LocaleCode) => Response;
  /** The pages {@link offlinePagePaths} lists for every locale, by path. */
  pagePaths: ReadonlySet<string>;
  /** Keeps the worker alive for cache writes that settle after the response is returned. */
  waitUntil: (promise: Promise<unknown>) => void;
}

type SpriteCache = Pick<Cache, "delete" | "keys" | "match" | "put">;

interface SpriteRequestDependencies {
  cache: SpriteCache;
  fetcher: (request: Request) => Promise<Response>;
  maxEntries?: number;
  /** Keeps the worker alive for cache writes that settle after the response is returned. */
  waitUntil: (promise: Promise<unknown>) => void;
}

/**
 * Caches every name chunk for `locales` that isn't cached yet. Best-effort: each chunk is fetched
 * independently, so one failure (the network dropping mid-download) keeps the chunks that did
 * arrive, and the next request retries only what's missing. Resolves with the paths that failed.
 */
const cacheLocaleChunks = async (
  cache: LocaleCache,
  locales: readonly string[],
  chunks: LocaleNameChunks,
): Promise<string[]> => {
  const paths = [...new Set(locales.flatMap((locale) => chunks[locale] ?? []))];
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      if (await cache.match(path)) {
        return;
      }
      await cache.add(path);
    }),
  );
  return paths.filter((_value, index) => results[index]?.status === "rejected");
};

/**
 * The known locales a page asked the service worker to cache, or `undefined` for any other
 * message. Unknown locales are dropped rather than trusted.
 */
const parseCacheLocalesMessage = (
  data: unknown,
  chunks: LocaleNameChunks,
): string[] | undefined => {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const { locales, type } = data as Partial<CacheLocalesMessage>;
  if (type !== CACHE_LOCALES_MESSAGE || !Array.isArray(locales)) {
    return undefined;
  }
  return [...new Set(locales)].filter((locale) => Object.hasOwn(chunks, locale));
};

/** The known locale a cache-locales message says the page is showing, if it names one. */
const parseCurrentLocale = (data: unknown): LocaleCode | undefined => {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const { current, type } = data as Partial<CacheLocalesMessage>;
  if (type !== CACHE_LOCALES_MESSAGE) {
    return undefined;
  }
  return LOCALE_CODES.find((locale) => locale === current);
};

type PageCache = Pick<Cache, "match" | "put">;

interface PageFetch {
  base: string;
  fetcher: (request: Request) => Promise<Response>;
}

/**
 * Caches the page at `path` unless it's cached already. A redirected or failed response isn't
 * stored, since WebKit refuses to render a redirected navigation from the cache. Resolves whether
 * the page is cached afterward.
 */
const cachePage = async (
  cache: PageCache,
  path: string,
  { base, fetcher }: PageFetch,
): Promise<boolean> => {
  const request = new Request(new URL(path, base));
  if (await cache.match(request)) {
    return true;
  }
  const response = await fetcher(request);
  if (!response.ok || response.redirected) {
    return false;
  }
  await cache.put(request, response);
  return true;
};

/**
 * Caches `locale`'s home page (`/en`), the page an offline launch at `start_url` opens, unless
 * it's cached already. Resolves whether the page is cached afterward.
 *
 * The installed app's first page load happens before the worker exists, and browsing after that
 * is client-side, so no page load passes through the worker to cache it. A version's install
 * precaches the pages of the locales known by then ({@link precachePages}); this caches the home
 * of one the player switches to afterward, ahead of that locale's other pages.
 */
const cacheLocaleHome = (
  cache: PageCache,
  locale: LocaleCode,
  pageFetch: PageFetch,
): Promise<boolean> => cachePage(cache, `/${locale}`, pageFetch);

/**
 * The pages kept for offline use: `/`, the manifest's `start_url`, whose stub picks a locale in the
 * browser, and every page of each known locale in `locales` among the build's `prerendered` paths
 * (`/en`, `/en/animals`, …). Browsing is client-side, so a page the player reached by tapping never
 * passed through the worker, yet an offline reload of it must still find it (#204). A prerendered
 * page embeds its build's version, so the copy fetched into a version's cache always matches that
 * cache's chunks. A development build prerenders nothing, which leaves its homes to
 * {@link cacheLocaleHome}.
 */
const offlinePagePaths = (
  locales: readonly string[],
  prerendered: ReadonlySet<string>,
): string[] => {
  const pages = [...new Set(locales)]
    .filter((locale) => LOCALE_CODES.some((code) => code === locale))
    .flatMap((locale) =>
      [...prerendered].filter((path) => path === `/${locale}` || path.startsWith(`/${locale}/`)),
    );
  return ["/", ...pages];
};

/**
 * Caches each of `paths` that isn't cached yet. Best-effort, like the locale chunks: a page that
 * fails (a dropped connection mid-install) doesn't fail the install, and the old version's cache
 * stays while it holds the only copy of the last-used home ({@link obsoleteCaches}). Resolves with
 * the paths still uncached.
 */
const precachePages = async (
  cache: PageCache,
  paths: readonly string[],
  pageFetch: PageFetch,
): Promise<string[]> => {
  const cached = await Promise.allSettled(paths.map((path) => cachePage(cache, path, pageFetch)));
  return paths.filter((_value, index) => {
    const result = cached[index];
    return result.status !== "fulfilled" || !result.value;
  });
};

interface CacheVersions {
  current: string;
  older: readonly string[];
}

interface LocaleHome {
  base: string;
  lastLocale: LocaleCode | undefined;
}

/**
 * Which of the `older` versions' caches `current` can delete: all of them, except one holding the
 * only copy of `lastLocale`'s home page. That page is where an offline launch lands, and the new
 * version's own fetch of it may have failed (a dropped connection during install, or a switch made
 * offline). Copying it across isn't an option, since it imports its own version's chunks, so the
 * older cache stays, chunks and all, until `current` has the page (#18).
 */
const obsoleteCaches = async (
  storage: { open: (name: string) => Promise<Pick<Cache, "match">> },
  { current, older }: CacheVersions,
  { lastLocale, base }: LocaleHome,
): Promise<string[]> => {
  if (!lastLocale) {
    return [...older];
  }
  const home = new URL(`/${lastLocale}`, base).href;
  const holdsHome = async (name: string): Promise<boolean> => {
    const cache = await storage.open(name);
    return (await cache.match(home)) !== undefined;
  };
  if (await holdsHome(current)) {
    return [...older];
  }
  const held = await Promise.all(older.map(async (name) => holdsHome(name)));
  // `older` is in creation order, so one cache at most stays: the newest that holds the page.
  const kept = held.lastIndexOf(true);
  return older.filter((_value, index) => index !== kept);
};

/**
 * Whether a worker may delete the caches its activation kept: only once activated, and only with no
 * other version installing or waiting. Cache names are deterministic per commit, so a rollback's
 * new version can reuse a kept name; the next activation sweeps whatever this skips.
 */
const mayDeleteRetainedCaches = (
  state: ServiceWorkerState | undefined,
  registration: { installing: unknown; waiting: unknown },
): boolean =>
  state === "activated" && registration.installing === null && registration.waiting === null;

/**
 * In {@link OFFLINE_LOCALES_CACHE}: older versions' caches an activation kept for their home page.
 * Only these may be deleted later, outside an activation, since any other cache might belong to a
 * newer version that's installing.
 */
const RETAINED_CACHES_KEY = "/__retained-caches";

/** The older versions' caches the last activation kept; a corrupt record reads as none. */
const readRetainedCaches = async (cache: OfflineLocalesCache): Promise<string[]> => {
  try {
    const response = await cache.match(RETAINED_CACHES_KEY);
    const names: unknown = await response?.json();
    return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
  } catch {
    return [];
  }
};

const rememberRetainedCaches = async (
  cache: OfflineLocalesCache,
  names: readonly string[],
): Promise<void> => {
  await cache.put(RETAINED_CACHES_KEY, Response.json(names));
};

interface CacheExchange {
  request: Request;
  response: Response;
}

interface RuntimeCachePolicy {
  assetPaths: ReadonlySet<string>;
  maxEntries?: number;
  pagePaths: ReadonlySet<string>;
}

const cacheRuntimeResponse = async (
  cache: RuntimeCache,
  { request, response }: CacheExchange,
  { assetPaths, pagePaths, maxEntries = MAX_RUNTIME_ENTRIES }: RuntimeCachePolicy,
): Promise<void> => {
  await cache.put(request, response.clone());
  const keys = await cache.keys();
  // Precached pages are what an offline launch or reload finds, so browsing can't push them out;
  // they're bounded by the build's prerendered pages, plus `/`.
  const runtimeKeys = keys.filter((key) => {
    const url = new URL(key.url);
    return (
      !assetPaths.has(url.pathname) &&
      !isExternalFontAsset(url) &&
      !isLaunchPage(url) &&
      !isPage(url, pagePaths)
    );
  });
  const excess = runtimeKeys.length - maxEntries;
  await Promise.all(runtimeKeys.slice(0, Math.max(0, excess)).map((key) => cache.delete(key)));
};

/**
 * Stores a sprite and enforces the cache's bounds. A sprite from an older `?g=` generation than
 * this one is stale art, so it goes at once rather than waiting to age out. Past that, the entry
 * bound evicts from the front of `keys()`, which is insertion order; {@link fetchSpriteRequest}
 * re-inserts on every hit, so the front is the least recently used.
 *
 * Only this sprite's own generation is evictable. A tab still running an older deploy must not
 * push out a newer deploy's art, so when newer sprites fill the cache, the older sprite just
 * stored is the one that goes.
 */
const cacheSpriteResponse = async (
  cache: SpriteCache,
  { request, response }: CacheExchange,
  maxEntries = MAX_SPRITE_ENTRIES,
): Promise<void> => {
  await cache.put(request, stampSprite(response));
  const generation = spriteGeneration(request.url);
  const keys = await cache.keys();
  const stale = keys.filter((key) => spriteGeneration(key.url) < generation);
  const evictable = keys.filter((key) => spriteGeneration(key.url) === generation);
  const excess = keys.length - stale.length - maxEntries;
  await Promise.all(
    [...stale, ...evictable.slice(0, Math.max(0, excess))].map((key) => cache.delete(key)),
  );
};

/** Runs a cache write that never affects the response, even when it fails (a full quota). */
const bestEffort = async (write: () => Promise<void>): Promise<void> => {
  try {
    await write();
  } catch {
    // The response the player gets doesn't depend on the cache.
  }
};

/** What a request gets when the network can't answer it. */
const offlineResponse = async (
  request: Request,
  dependencies: RuntimeRequestDependencies,
): Promise<Response> => {
  if (request.mode !== "navigate") {
    return (await dependencies.matchCache(request)) ?? Response.error();
  }
  // A bare path's own cached response is its locale-picking stub, which may pick a locale with
  // nothing cached; a cached locale page is the surer landing.
  return (
    (await offlineLocaleRedirect(request, dependencies)) ??
    (await dependencies.matchCache(request)) ??
    (await cachedPageWithoutQuery(request, dependencies)) ??
    dependencies.offlinePage(await offlinePageLocale(request, dependencies.lastLocale))
  );
};

/** Caches a response & records a page load's locale, after the response is on its way. */
const keepResponse = (
  request: Request,
  response: Response,
  dependencies: RuntimeRequestDependencies,
): void => {
  const { assetPaths, cache, lastLocale, maxEntries, pagePaths } = dependencies;
  // Started now, so concurrent page loads record their locales in the order they arrived. Only a
  // full page load counts, not a preload of another locale's data; the page reports the rest.
  const locale =
    request.mode === "navigate" ? localeOfPath(new URL(request.url).pathname) : undefined;
  const remembered = locale ? lastLocale.remember(locale) : undefined;
  // Copied now: the caller consumes the body once this function returns.
  const copy = response.clone();
  dependencies.waitUntil(
    (async () => {
      await bestEffort(() =>
        cacheRuntimeResponse(
          cache,
          { request, response: copy },
          { assetPaths, maxEntries, pagePaths },
        ),
      );
      await remembered;
    })(),
  );
};

/**
 * Serves a request network-first, falling back to the cache and then the offline page. Only the
 * fetch decides between the two paths: the cache write is best-effort and happens off the response
 * path, so a failed write (a full quota) never discards a good network response.
 *
 * A bare path (the manifest's `start_url` is `/`) has no page of its own: its stub picks a locale
 * in the browser. Offline, the worker redirects it to the last-used locale's cached page instead
 * (#728). It never caches a redirected navigation, which WebKit refuses to render.
 */
const fetchRuntimeRequest = async (
  request: Request,
  dependencies: RuntimeRequestDependencies,
): Promise<Response> => {
  let response: Response;
  try {
    response = await dependencies.fetcher(request);
  } catch {
    return offlineResponse(request, dependencies);
  }
  // A navigation answered with a followed redirect is a network error (its redirect mode is
  // "manual"), so hand the browser the redirect itself. It navigates again, and that response,
  // which isn't redirected, is the one cached. Chromium & current WebKit return an opaque redirect
  // here instead, which passes through untouched.
  if (request.mode === "navigate" && response.redirected && response.url !== "") {
    return Response.redirect(response.url, HTTP_FOUND);
  }
  if (response.ok) {
    keepResponse(request, response, dependencies);
  }
  return response;
};

/** A bare path under every locale, the last-used one first, with its query & then without. */
const localizedUrls = (url: URL, lastLocale: LocaleCode | undefined): Set<string> => {
  const locales = new Set([...(lastLocale ? [lastLocale] : []), ...LOCALE_CODES]);
  const rest = url.pathname === "/" ? "" : url.pathname;
  return new Set(
    [...locales].flatMap((locale) => [
      new URL(`/${locale}${rest}${url.search}`, url).href,
      new URL(`/${locale}${rest}`, url).href,
    ]),
  );
};

/**
 * A redirect from an offline bare-path navigation to the same path under a locale whose page is
 * cached, trying the last-used locale first; `undefined` when there's nothing to redirect to. A
 * path's query is kept when that exact page is cached and dropped otherwise, so a `start_url`
 * that gains one (`/?source=pwa`) still finds the home page.
 */
const offlineLocaleRedirect = async (
  request: Request,
  dependencies: RuntimeRequestDependencies,
): Promise<Response | undefined> => {
  const url = new URL(request.url);
  if (localeOfPath(url.pathname) || isUnlocalizedPath(url.pathname)) {
    return undefined;
  }
  for (const target of localizedUrls(url, await dependencies.lastLocale.read())) {
    // oxlint-disable-next-line no-await-in-loop -- Targets are tried in preference order.
    if (await dependencies.matchCache(target)) {
      return Response.redirect(target, HTTP_FOUND);
    }
  }
  return undefined;
};

/**
 * The cached copy of a page in `pagePaths`, for an offline navigation to it with a query
 * (`/en/data?section=import`). A prerendered page is the same whatever the query, which the page
 * reads once it runs; the document keeps the navigation's URL, query included.
 */
const cachedPageWithoutQuery = async (
  request: Request,
  dependencies: RuntimeRequestDependencies,
): Promise<Response | undefined> => {
  const url = new URL(request.url);
  if (url.search === "" || !dependencies.pagePaths.has(url.pathname)) {
    return undefined;
  }
  url.search = "";
  return dependencies.matchCache(url.href);
};

/**
 * The locale the offline page speaks for an uncached navigation: the URL's locale prefix, else the
 * last-used locale, else English, the app's fallback for every layer (#206).
 */
const offlinePageLocale = async (
  request: Pick<Request, "url">,
  lastLocale: Pick<LastLocaleStore, "read">,
): Promise<LocaleCode> =>
  localeOfPath(new URL(request.url).pathname) ?? (await lastLocale.read()) ?? "en";

/** The locale a path is prefixed with, if any. */
const localeOfPath = (pathname: string): LocaleCode | undefined => {
  const [, segment] = pathname.split("/");
  return LOCALE_CODES.find((locale) => locale === segment);
};

/**
 * `/` or a locale's home page (`/en`), without a query: where an offline launch lands, even in a
 * development build, which prerenders nothing.
 */
const isLaunchPage = (url: URL): boolean =>
  url.search === "" &&
  (url.pathname === "/" || LOCALE_CODES.some((locale) => url.pathname === `/${locale}`));

/** One of `pagePaths`, without a query: the copy {@link precachePages} stores. */
const isPage = (url: URL, pagePaths: ReadonlySet<string>): boolean =>
  url.search === "" && pagePaths.has(url.pathname);

const isUnlocalizedPath = (pathname: string): boolean =>
  UNLOCALIZED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

/**
 * Persists the last-used locale in `openCache`'s cache. Writes run one at a time in call order, so
 * the stored value is always the latest one remembered. Writes are best-effort and never reject; a
 * failed one is retried by the next call. Reads drop a corrupt or unknown record.
 *
 * Nothing is kept in memory: during an update, the active and the new version's worker each hold a
 * store over the same record, and either may write it (#18). Every read & write goes to the cache.
 */
const lastLocaleStore = (openCache: () => Promise<OfflineLocalesCache>): LastLocaleStore => {
  let writes: Promise<void> = Promise.resolve();
  const write = async (locale: LocaleCode, previous: Promise<void>): Promise<void> => {
    await previous;
    try {
      const cache = await openCache();
      await cache.put(LAST_LOCALE_KEY, Response.json(locale));
    } catch {
      // Best-effort: the next call writes again.
    }
  };
  return {
    async read(): Promise<LocaleCode | undefined> {
      // After the writes this store started, so a read never misses its own latest locale.
      await writes;
      try {
        const cache = await openCache();
        const response = await cache.match(LAST_LOCALE_KEY);
        const stored: unknown = await response?.json();
        return LOCALE_CODES.find((locale) => locale === stored);
      } catch {
        // An unreadable or corrupt record reads as no record.
        return undefined;
      }
    },
    remember(locale) {
      writes = write(locale, writes);
      return writes;
    },
  };
};

/** Statuses that mean a sprite was withdrawn on purpose (a takedown), not that the network hiccuped. */
const WITHDRAWN_SPRITE_STATUSES: ReadonlySet<number> = new Set([
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_GONE,
]);

/** A cached sprite younger than this (by its worker-set stamp) isn't revalidated on a hit. */
const SPRITE_REVALIDATE_AFTER_MS = MS_PER_DAY;

/** Revalidations in flight, by sprite URL, so concurrent hits share one request & one outcome. */
const spriteRevalidations = new Map<string, Promise<void>>();

const fetchUncachedSprite = async (
  request: Request,
  { cache, fetcher, maxEntries, waitUntil }: SpriteRequestDependencies,
): Promise<Response> => {
  let response: Response;
  try {
    response = await fetcher(request);
  } catch {
    return Response.error();
  }
  if (response.ok) {
    const copy = response.clone();
    waitUntil(
      bestEffort(() => cacheSpriteResponse(cache, { request, response: copy }, maxEntries)),
    );
  }
  return response;
};

/**
 * Serves a sprite stale-while-revalidate. A cached copy returns at once, so sprites keep working
 * offline. Once its cached-at stamp is a day old (or missing), a background request revalidates it so
 * removing a sprite from the bucket reaches installed clients: a fresh response replaces the entry,
 * a 403/404/410 evicts it so the next render shows the placeholder, & anything else (offline, a 5xx)
 * leaves it alone. A younger copy makes no request. The revalidation bypasses the HTTP cache,
 * because the one-day `max-age` would otherwise answer it locally. Withdrawal is only visible when
 * the answer is CORS-readable (see docs/takedown.md); a blocked response is a rejected fetch and
 * keeps the entry. A miss fetches, caches a successful response, and returns it. Cache writes are
 * best-effort and happen off the response path.
 */
const fetchSpriteRequest = async (
  request: Request,
  dependencies: SpriteRequestDependencies,
): Promise<Response> => {
  const { cache } = dependencies;
  const cached = await cache.match(request);
  if (cached) {
    dependencies.waitUntil(
      bestEffort(() =>
        isSpriteStale(cached)
          ? revalidateSprite(request, dependencies)
          : touchSprite(request, cache),
      ),
    );
    return cached;
  }
  return fetchUncachedSprite(request, dependencies);
};

/**
 * Header recording when a sprite was cached. The worker stamps it itself because `Date` is not a
 * CORS-safelisted header, so a cross-origin sprite response doesn't expose it to script.
 */
const SPRITE_CACHED_AT_HEADER = "x-sprite-cached-at";

/** A copy of `response` stamped with the current time; its body moves to the copy. */
const stampSprite = (response: Response): Response => {
  const headers = new Headers(response.headers);
  headers.set(SPRITE_CACHED_AT_HEADER, String(Date.now()));
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

/** Whether a cached sprite is due for revalidation; an unstamped (older) entry is, once. */
const isSpriteStale = (cached: Response): boolean => {
  const cachedAt = Number(cached.headers.get(SPRITE_CACHED_AT_HEADER));
  return !(Date.now() - cachedAt < SPRITE_REVALIDATE_AFTER_MS);
};

/**
 * Moves a sprite to the back of the eviction order by putting its stored copy again, which replaces
 * the entry in one step: a rejected write leaves the old copy. Skips a sprite that was evicted since.
 */
const touchSprite = async (request: Request, cache: SpriteCache): Promise<void> => {
  const current = await cache.match(request);
  if (current) {
    await cache.put(request, current);
  }
};

const refreshSprite = async (
  request: Request,
  dependencies: SpriteRequestDependencies,
): Promise<void> => {
  const { cache, maxEntries } = dependencies;
  let response: Response | undefined;
  try {
    response = await dependencies.fetcher(new Request(request, { cache: "no-cache" }));
  } catch {
    // Offline or CORS-blocked: keep serving the cached copy.
  }
  if (response?.ok === true) {
    // Only refresh an entry that is still cached; put replaces it without a delete-first gap.
    if (await cache.match(request)) {
      await cacheSpriteResponse(cache, { request, response }, maxEntries);
    }
  } else if (response && WITHDRAWN_SPRITE_STATUSES.has(response.status)) {
    await cache.delete(request);
  } else {
    await touchSprite(request, cache);
  }
};

/** Refreshes, evicts, or touches the cached copy of one sprite; concurrent calls share one run. */
const revalidateSprite = (
  request: Request,
  dependencies: SpriteRequestDependencies,
): Promise<void> => {
  const existing = spriteRevalidations.get(request.url);
  if (existing) {
    return existing;
  }
  const run = (async () => {
    try {
      await refreshSprite(request, dependencies);
    } finally {
      spriteRevalidations.delete(request.url);
    }
  })();
  spriteRevalidations.set(request.url, run);
  return run;
};

const isEligibleForRuntimeCaching = (url: URL, origin: string): boolean =>
  (url.origin === origin && !url.pathname.startsWith("/api/")) || isExternalFontAsset(url);

type FetchStrategy = "asset" | "runtime" | "sprite";

interface FetchScope {
  immutablePrefix?: string;
  origin: string;
  versionPath?: string;
}

/**
 * Which cache answers a request, or `undefined` when the worker should leave it to the browser.
 * Answering a request only to forward it gains nothing, and the worker would own every failure:
 * Safari reports each as a `respondWith` error, even for analytics beacons & extension fetches (#740).
 */
const fetchStrategy = (
  request: Pick<Request, "method" | "url">,
  assetPaths: ReadonlySet<string>,
  {
    origin,
    versionPath = `/${VERSION_METADATA_PATH}`,
    immutablePrefix = `/${IMMUTABLE_DIRECTORY}/`,
  }: FetchScope,
): FetchStrategy | undefined => {
  const url = new URL(request.url);
  const isSameOrigin = url.origin === origin;
  // Version checks must reach the network, including when an older cache holds this path.
  if (request.method !== "GET" || (isSameOrigin && url.pathname === versionPath)) {
    return undefined;
  }
  // An immutable path may be another version's build asset: a page still running that version
  // imports it after this one took over, and the server no longer has it. Content-addressed, so any
  // cache's copy is right.
  if (assetPaths.has(url.pathname) || (isSameOrigin && url.pathname.startsWith(immutablePrefix))) {
    return "asset";
  }
  if (isExternalSpriteAsset(url)) {
    return "sprite";
  }
  return isEligibleForRuntimeCaching(url, origin) ? "runtime" : undefined;
};

/** Versioned, immutable font chunks: cached alongside build assets and exempt from LRU eviction. */
const isExternalFontAsset = (url: URL): boolean => url.href.startsWith(EXTERNAL_FONT_PREFIX);

/** Entity-ID-keyed sprites on R2 (revalidated, so removable): cached in their own bounded runtime cache, never precached. */
const isExternalSpriteAsset = (url: URL): boolean => url.href.startsWith(EXTERNAL_SPRITE_PREFIX);

/**
 * Build assets that are fetched and cached on first use instead of during install: per-locale font
 * stylesheets and every locale's name chunks. A player's own locales are cached by
 * {@link cacheLocaleChunks} instead of waiting for each chunk's first request.
 */
const isLazyAsset = (pathname: string, localeChunkPaths: ReadonlySet<string>): boolean =>
  LAZY_ASSET_PATTERN.test(pathname) || localeChunkPaths.has(pathname);

/**
 * `locale`'s `@font-face` stylesheet among the build's assets, if it has one; base Latin locales
 * have none. Vite names it after its source plus a content hash: `locale-fonts-zh-Hans.<hash>.css`.
 * The dot after the locale keeps one locale's name from matching another's.
 */
const localeFontStylesheetAsset = (
  assetPaths: Iterable<string>,
  locale: LocaleCode,
): string | undefined => {
  const prefix = `locale-fonts-${locale}.`;
  return [...assetPaths].find((path) => {
    const file = path.slice(path.lastIndexOf("/") + 1);
    return file.startsWith(prefix) && file.endsWith(".css");
  });
};

/** Whether a page asked the waiting service worker to take over. */
const isSkipWaitingRequest = (data: unknown): boolean =>
  typeof data === "object" &&
  data !== null &&
  (data as { type?: unknown }).type === SKIP_WAITING_MESSAGE;

/** The locales the player has asked to keep offline, across every version so far. */
const readOfflineLocales = async (cache: OfflineLocalesCache): Promise<string[]> => {
  const response = await cache.match(OFFLINE_LOCALES_KEY);
  if (!response) {
    return [];
  }
  try {
    const locales: unknown = await response.json();
    return Array.isArray(locales)
      ? locales.filter((locale): locale is string => typeof locale === "string")
      : [];
  } catch {
    return [];
  }
};

/** Adds `locales` to the persisted offline set, so the next version's install caches them too. */
const rememberOfflineLocales = async (
  cache: OfflineLocalesCache,
  locales: readonly string[],
): Promise<void> => {
  const remembered = await readOfflineLocales(cache);
  const next = [...new Set([...remembered, ...locales])].toSorted();
  if (next.length === remembered.length) {
    return;
  }
  await cache.put(OFFLINE_LOCALES_KEY, Response.json(next));
};

/** A sprite URL's `?g=` generation; URLs without one count as generation 0. */
const spriteGeneration = (url: string): number => {
  const generation = Number(new URL(url).searchParams.get("g") ?? 0);
  return Number.isFinite(generation) ? generation : 0;
};

export {
  CACHE_LOCALES_MESSAGE,
  cacheLocaleChunks,
  cacheLocaleHome,
  cacheRuntimeResponse,
  cacheSpriteResponse,
  fetchRuntimeRequest,
  fetchSpriteRequest,
  fetchStrategy,
  isEligibleForRuntimeCaching,
  isExternalFontAsset,
  isExternalSpriteAsset,
  isLazyAsset,
  isSkipWaitingRequest,
  lastLocaleStore,
  localeFontStylesheetAsset,
  MAX_RUNTIME_ENTRIES,
  MAX_SPRITE_ENTRIES,
  mayDeleteRetainedCaches,
  obsoleteCaches,
  OFFLINE_LOCALES_CACHE,
  offlinePageLocale,
  offlinePagePaths,
  parseCacheLocalesMessage,
  parseCurrentLocale,
  precachePages,
  readOfflineLocales,
  readRetainedCaches,
  rememberOfflineLocales,
  rememberRetainedCaches,
  SKIP_WAITING_MESSAGE,
  SPRITE_CACHED_AT_HEADER,
  SPRITE_REVALIDATE_AFTER_MS,
};
export type {
  CacheLocalesMessage,
  CacheLocalesReply,
  FetchStrategy,
  LastLocaleStore,
  LocaleNameChunks,
};
