import { CLIENT_VERSIONS_CACHE } from "#lib/pwa/client-versions.js";
import {
  OFFLINE_LOCALES_CACHE,
  cacheLocaleChunks,
  readOfflineLocales,
} from "#lib/pwa/service-worker-cache/locales.js";
import { offlinePagePaths, precachePages } from "#lib/pwa/service-worker-cache/pages.js";

import { LOCALE_NAME_CHUNKS, PRECACHED_ASSETS, PRERENDERED_PATHS } from "./build-files.js";
import { deleteObsoleteCaches } from "./old-versions.js";
import { CACHE, LAST_LOCALE, SPRITES_CACHE, sw } from "./scope.js";

/** Caches this version's files & the player's offline locales, then takes over. */
const install = async (): Promise<void> => {
  const cache = await caches.open(CACHE);
  await cache.addAll(PRECACHED_ASSETS);
  // Carry the player's offline locales across the update. Best-effort: a failed chunk must not
  // block the install, and the page's next request retries it.
  const offlineLocales = await readOfflineLocales(await caches.open(OFFLINE_LOCALES_CACHE));
  await cacheLocaleChunks(cache, offlineLocales, LOCALE_NAME_CHUNKS);
  // Activating deletes the old cache, pages included, and the next launch or reload may be
  // offline. Fetched fresh: the old version's pages import chunks that go with its cache. The
  // last-used locale is normally an offline one already, but a page message records it first.
  const lastLocale = await LAST_LOCALE.read();
  await precachePages(
    cache,
    offlinePagePaths([...(lastLocale ? [lastLocale] : []), ...offlineLocales], PRERENDERED_PATHS),
    { base: sw.registration.scope, fetcher: (request) => fetch(request) },
  );
  // Take over as soon as installed, with no tab's consent: activation keeps every older cache
  // an open page still imports from, and each page reloads onto this version at its own safe
  // moment (#111).
  await sw.skipWaiting();
};

/** Deletes the caches nothing needs anymore, then takes control of the open pages. */
const activate = async (): Promise<void> => {
  // No fetch here: until activation finishes, every fetch event waits, and the launch with it.
  // A home page this version couldn't fetch keeps the old cache instead, as does any open
  // page's version.
  const keys = await caches.keys();
  const persistent = new Set([CACHE, SPRITES_CACHE, OFFLINE_LOCALES_CACHE, CLIENT_VERSIONS_CACHE]);
  await deleteObsoleteCaches(keys.filter((key) => !persistent.has(key)));
  await sw.clients.claim();
};

export { activate, install };
