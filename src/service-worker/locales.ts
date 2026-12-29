import {
  OFFLINE_LOCALES_CACHE,
  cacheLocaleChunks,
  parseCacheLocalesMessage,
  parseCurrentLocale,
  rememberOfflineLocales,
} from "#lib/pwa/service-worker-cache/locales.js";
import type { CacheLocalesReply } from "#lib/pwa/service-worker-cache/locales.js";
import {
  cacheLocaleHome,
  offlinePagePaths,
  precachePages,
} from "#lib/pwa/service-worker-cache/pages.js";
import type { LocaleCode } from "#lib/types/locale.js";

import { LOCALE_NAME_CHUNKS, PRERENDERED_PATHS } from "./build-files.js";
import { deleteRetainedCaches } from "./old-versions.js";
import { CACHE, LAST_LOCALE, sw } from "./scope.js";

/**
 * Best-effort: caches `locale`'s home page in this version's cache, where an offline launch at
 * `start_url` lands (#728), for a locale used since this version's install precached its pages. A
 * failure only costs that launch, and the page's next message retries.
 */
const keepLocaleHome = async (locale: LocaleCode): Promise<void> => {
  try {
    await cacheLocaleHome(await caches.open(CACHE), locale, {
      base: sw.registration.scope,
      fetcher: (request) => fetch(request),
    });
  } catch {
    // Offline or out of quota: the launch falls back to another cached locale or the offline page.
  }
};

/**
 * The page's language is the last-used one, including after a client-side switch from the picker,
 * which never loads a page through the worker. Its home page is cached for an offline launch, since
 * the page itself may have loaded before this worker took control.
 */
const handleCurrentLocale = async (current: LocaleCode): Promise<void> => {
  await Promise.all([LAST_LOCALE.remember(current), keepLocaleHome(current)]);
  // An older version's cache kept for its copy of a home page can go once this one has it.
  await deleteRetainedCaches();
};

/**
 * Caches the locales a page asks for. The reply is this version's cache speaking for itself, which a
 * page can't infer: the modules it already imported may come from a cache an update has since
 * deleted.
 */
const handleCacheLocales = async (
  locales: readonly string[],
  reply: MessagePort | undefined,
): Promise<void> => {
  // Answer even if caching throws, so a waiting page never stalls until its timeout.
  let failed = ["cache unavailable"];
  try {
    failed = await cacheLocaleChunks(await caches.open(CACHE), locales, LOCALE_NAME_CHUNKS);
  } finally {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- `MessagePort.postMessage` takes no target origin
    reply?.postMessage({ failed } satisfies CacheLocalesReply);
  }
  await rememberOfflineLocales(await caches.open(OFFLINE_LOCALES_CACHE), locales);
  // After the reply, which a language switch waits for. Best-effort, like the chunks: a page
  // that fails waits for the next message, and an offline reload of it shows the offline page.
  await precachePages(await caches.open(CACHE), offlinePagePaths(locales, PRERENDERED_PATHS), {
    base: sw.registration.scope,
    fetcher: (request) => fetch(request),
  });
};

const handleLocales = (event: ExtendableMessageEvent): void => {
  const locales = parseCacheLocalesMessage(event.data, LOCALE_NAME_CHUNKS);
  if (!locales) {
    return;
  }
  const current = parseCurrentLocale(event.data);
  if (current) {
    event.waitUntil(handleCurrentLocale(current));
  }
  event.waitUntil(handleCacheLocales(locales, event.ports.at(0)));
};

export { handleLocales };
