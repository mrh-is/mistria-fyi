import type { LocaleCode } from "#lib/types/locale.js";
import { HTTP_FOUND } from "#lib/utils/http-status.js";

import { isExternalFontAsset } from "./asset-kinds.js";
import type { CacheExchange } from "./best-effort.js";
import { bestEffort } from "./best-effort.js";
import type { LastLocaleStore } from "./locales.js";
import { isLaunchPage, isPage, isUnlocalizedPath, localeOfPath, localizedUrls } from "./pages.js";

const MAX_RUNTIME_ENTRIES = 50;

type RuntimeCache = Pick<Cache, "delete" | "keys" | "put">;

interface RuntimeRequestDependencies {
  readonly assetPaths: ReadonlySet<string>;
  readonly cache: RuntimeCache;
  readonly fetcher: (request: Request) => Promise<Response>;
  readonly lastLocale: LastLocaleStore;
  readonly matchCache: (request: RequestInfo | URL) => Promise<Response | undefined>;
  readonly maxEntries?: number;
  /** Builds the page, in `locale`, that an uncached navigation gets when the network fails. */
  readonly offlinePage: (locale: LocaleCode) => Response;
  /** The pages {@link offlinePagePaths} lists for every locale, by path. */
  readonly pagePaths: ReadonlySet<string>;
  /** Keeps the worker alive for cache writes that settle after the response is returned. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

interface RuntimeCachePolicy {
  readonly assetPaths: ReadonlySet<string>;
  readonly maxEntries?: number;
  readonly pagePaths: ReadonlySet<string>;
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

export { cacheRuntimeResponse, fetchRuntimeRequest, MAX_RUNTIME_ENTRIES, offlinePageLocale };
