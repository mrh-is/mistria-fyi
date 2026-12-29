// Bundled rather than precached from `static/`: Cloudflare redirects `/offline.html` to
// `/offline`, which the locale middleware redirects again to a 404, & one failed precache request
// aborts the whole install (#226). `offlinePagePlugin` renders it with the app's fonts & theme,
// and every locale's text for the worker to pick from (#206).
import OFFLINE_PAGE from "virtual:mfg/offline-page";

import { offlinePageHtml } from "#lib/pwa/offline-page.js";
import { localeFontStylesheetAsset } from "#lib/pwa/service-worker-cache.js";
import { isLazyAsset } from "#lib/pwa/service-worker-cache/asset-kinds.js";
import { fetchRuntimeRequest } from "#lib/pwa/service-worker-cache/runtime.js";
import { fetchSpriteRequest } from "#lib/pwa/service-worker-cache/sprites.js";

import { ASSETS, ASSET_PATHS, LOCALE_NAME_CHUNK_PATHS, PAGE_PATHS } from "./build-files.js";
import { CACHE, LAST_LOCALE, SPRITES_CACHE } from "./scope.js";

/**
 * Build assets are content-addressed, so a `Vary` header can't make a cached copy wrong. Vite's CORS
 * middleware adds `Vary: Origin`, which would otherwise miss for module imports: they send an
 * `Origin` header the precache requests didn't. This version's cache answers first; then every
 * other one, so a page still on an older version finds its chunks in that version's cache.
 */
const respondWithAsset = async ({ request }: FetchEvent): Promise<Response> => {
  const current = await caches.open(CACHE);
  const cached =
    (await current.match(request, { ignoreVary: true })) ??
    (await caches.match(request, { ignoreVary: true }));
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response.ok && isLazyAsset(new URL(request.url).pathname, LOCALE_NAME_CHUNK_PATHS)) {
    await current.put(request, response.clone());
  }
  return response;
};

const respondWithSprite = async (event: FetchEvent): Promise<Response> =>
  fetchSpriteRequest(event.request, {
    cache: await caches.open(SPRITES_CACHE),
    fetcher: (request) => fetch(request),
    waitUntil: (promise) => {
      event.waitUntil(promise);
    },
  });

const respondAtRuntime = async (event: FetchEvent): Promise<Response> => {
  const cache = await caches.open(CACHE);
  return fetchRuntimeRequest(event.request, {
    assetPaths: ASSET_PATHS,
    cache,
    fetcher: (request) => fetch(request),
    lastLocale: LAST_LOCALE,
    // This version's copy first: an older version's cache kept for an open page may hold the same
    // page from that version's build.
    matchCache: async (request) => (await cache.match(request)) ?? caches.match(request),
    offlinePage: (locale) =>
      new Response(
        offlinePageHtml(OFFLINE_PAGE, locale, localeFontStylesheetAsset(ASSETS, locale)),
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      ),
    pagePaths: PAGE_PATHS,
    waitUntil: (promise) => {
      event.waitUntil(promise);
    },
  });
};

const RESPONDERS = {
  asset: respondWithAsset,
  runtime: respondAtRuntime,
  sprite: respondWithSprite,
};

export { RESPONDERS };
