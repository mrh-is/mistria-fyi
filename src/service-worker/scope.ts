import { version } from "$app/env";

import { OFFLINE_LOCALES_CACHE, lastLocaleStore } from "#lib/pwa/service-worker-cache/locales.js";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this module only runs as a service worker; TypeScript types the global as a window
const sw = globalThis as unknown as ServiceWorkerGlobalScope;

/** The cache holding `appVersion`'s build, named the same by every version's worker. */
const versionCache = (appVersion: string): string => `cache-${appVersion}`;

const CACHE = versionCache(version);

const SPRITES_CACHE = "sprites-v1";

const LAST_LOCALE = lastLocaleStore(() => caches.open(OFFLINE_LOCALES_CACHE));

export { CACHE, LAST_LOCALE, SPRITES_CACHE, sw, versionCache };
